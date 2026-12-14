-- =========================================================================
-- 미니게임 (/games/): 여러 게임을 담는 틀 + '슬리더링크'(혼자) + 'N초 맞추기'(팀)
--
-- 포털에 로그인한 직원만 할 수 있고, 순위는 직원 모두가 봅니다.
-- 시간은 서버가 잽니다(시작한 시각 ~ 정답을 낸 시각). 화면의 시계는 보여 주기만 합니다.
-- 정답도 서버가 확인합니다. 문제의 정답은 저장하지 않고 정답의 지문(sha256)만 저장합니다.
--
-- Supabase → SQL Editor에 붙여넣고 Run. 여러 번 실행해도 괜찮습니다(기록을 지우지 않음).
-- 문제는 따로 받은 '미니게임 문제 입력' SQL로 넣습니다(공개 저장소에 올리지 않음).
--
-- 새 게임을 붙일 때(README '미니게임에 새 게임 붙이기')
--   1) game_defs에 한 줄 넣기  2) 문제가 있는 게임이면 game_puzzles에 문제 넣기
--   3) 화면 쪽 games/catalog.js와 games/<게임>/game.js 추가
-- =========================================================================

-- 게임 목록. lower_is_better: 시간처럼 작을수록 좋은 기록이면 true
create table if not exists public.game_defs (
  id              text primary key check (id ~ '^[a-z][a-z0-9-]{1,29}$'),
  name            text not null check (length(name) between 1 and 40),
  levels          text[] not null,
  lower_is_better boolean not null default true,
  active          boolean not null default true
);
insert into public.game_defs (id, name, levels, lower_is_better)
values ('slitherlink', '슬리더링크', array['easy', 'normal', 'hard'], true)
on conflict (id) do update set name = excluded.name, levels = excluded.levels, lower_is_better = excluded.lower_is_better;

-- 문제. data는 화면에 보여 줄 내용(슬리더링크: {"w":5,"h":5,"clues":"3.2.."}), answer_hash는 정답의 지문
create table if not exists public.game_puzzles (
  id          bigint generated always as identity primary key,
  game        text not null references public.game_defs(id) on delete cascade,
  level       text not null check (level ~ '^[a-z0-9-]{1,20}$'),
  data        jsonb not null,
  answer_hash text not null check (answer_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now()
);
create unique index if not exists game_puzzles_uniq on public.game_puzzles (game, level, md5(data::text));

-- 한 판. 정답을 내면 finished_at과 score(걸린 밀리초)가 채워지고, 이것이 순위 기록입니다.
create table if not exists public.game_runs (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  game        text not null references public.game_defs(id) on delete cascade,
  level       text not null,
  puzzle_id   bigint references public.game_puzzles(id) on delete set null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  score       integer,
  tries       integer not null default 0
);
create index if not exists game_runs_board on public.game_runs (game, level, score) where finished_at is not null;
create index if not exists game_runs_mine on public.game_runs (email, started_at desc);

-- 표는 직접 읽거나 쓰지 못하고, 아래 함수로만 씁니다.
alter table public.game_defs    enable row level security;
alter table public.game_puzzles enable row level security;
alter table public.game_runs    enable row level security;
revoke all on public.game_defs, public.game_puzzles, public.game_runs from anon, authenticated;

-- ───── 도우미 ─────
create or replace function public.game_need_member() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception using errcode = 'P0001', message = '포털 회원만 미니게임을 할 수 있어요.'; end if;
end $$;

create or replace function public.game_payload(r public.game_runs) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('run', r.id, 'game', r.game, 'level', r.level,
    'puzzle', (select p.data from public.game_puzzles p where p.id = r.puzzle_id),
    'elapsed_ms', floor(extract(epoch from (clock_timestamp() - r.started_at)) * 1000)::bigint);
$$;

-- ───── 함수 ─────
-- 내 정보(화면 위 메뉴용)
create or replace function public.game_me() returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members;
begin
  perform public.game_need_member();
  select * into m from public.members where email = public.current_email();
  return json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role,
    'games', (select coalesce(json_agg(d.id order by d.id), '[]'::json) from public.game_defs d where d.active));   -- 목록에 보일 게임
end $$;

-- 새 판 시작: 아직 안 푼 문제 중에서 무작위로 고르고, 서버 시계로 시작 시각을 적습니다.
create or replace function public.game_start(p_game text, p_level text) returns json
language plpgsql security definer set search_path = public as $$
declare g public.game_defs; pz public.game_puzzles; r public.game_runs; me text := public.current_email();
begin
  perform public.game_need_member();
  select * into g from public.game_defs where id = p_game and active;
  if g.id is null or not (p_level = any (g.levels)) then raise exception using errcode = 'P0001', message = '없는 게임이나 난이도예요.'; end if;
  if exists (select 1 from public.game_runs where email = me and started_at > clock_timestamp() - interval '1 second') then
    raise exception using errcode = 'P0001', message = '잠시 뒤에 다시 시작해 주세요.';
  end if;
  if (select count(*) from public.game_runs where email = me and started_at > now() - interval '1 day') >= 500 then
    raise exception using errcode = 'P0001', message = '오늘은 더 시작할 수 없어요. 내일 다시 도전해 주세요.';
  end if;
  select p.* into pz from public.game_puzzles p
   where p.game = p_game and p.level = p_level
   order by exists (select 1 from public.game_runs x where x.puzzle_id = p.id and x.email = me and x.finished_at is not null), random()
   limit 1;
  if pz.id is null then raise exception using errcode = 'P0001', message = '아직 문제가 없어요. 관리자에게 문제 입력을 요청해 주세요.'; end if;
  delete from public.game_runs where email = me and finished_at is null and started_at < now() - interval '7 days';   -- 끝내지 않은 오래된 판 정리
  insert into public.game_runs (email, game, level, puzzle_id, started_at) values (me, p_game, p_level, pz.id, clock_timestamp()) returning * into r;
  return public.game_payload(r);
end $$;

-- 이어서 하기(새로고침해도 시계는 처음 시작한 때부터 계속 갑니다)
create or replace function public.game_resume(p_run uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare r public.game_runs;
begin
  perform public.game_need_member();
  select * into r from public.game_runs where id = p_run and email = public.current_email() and finished_at is null and started_at > now() - interval '24 hours';
  if r.id is null then return null; end if;
  return public.game_payload(r);
end $$;

-- 정답 내기: 지문이 맞으면 서버 시계로 걸린 시간을 기록하고 순위를 돌려줍니다.
-- 정답이 하나뿐인 퍼즐(시간이 기록)은 모두 이 함수를 그대로 씁니다. 점수를 겨루는 게임은
-- 점수를 서버에서 확인할 방법이 게임마다 달라, 그 게임용 함수를 따로 만듭니다.
create or replace function public.game_finish(p_run uuid, p_answer text) returns json
language plpgsql security definer set search_path = public as $$
declare r public.game_runs; pz public.game_puzzles; g public.game_defs; ms int; prev int; best int; rk int; total int;
begin
  perform public.game_need_member();
  select * into r from public.game_runs where id = p_run and email = public.current_email() for update;
  if r.id is null then raise exception using errcode = 'P0001', message = '이 판을 찾지 못했어요. 새 문제로 시작해 주세요.'; end if;
  if r.finished_at is null then
    if r.started_at < now() - interval '24 hours' then raise exception using errcode = 'P0001', message = '시작한 지 너무 오래되어 기록할 수 없어요. 새 문제로 시작해 주세요.'; end if;
    if r.tries >= 30 then raise exception using errcode = 'P0001', message = '정답 확인 횟수를 넘었어요. 새 문제로 시작해 주세요.'; end if;
    update public.game_runs set tries = tries + 1 where id = r.id;
    select * into pz from public.game_puzzles where id = r.puzzle_id;
    if pz.id is null or p_answer is null or length(p_answer) > 4000
       or encode(sha256(convert_to(p_answer, 'UTF8')), 'hex') <> pz.answer_hash then
      return json_build_object('ok', false);
    end if;
    ms := floor(extract(epoch from (clock_timestamp() - r.started_at)) * 1000);
    if ms < 2000 then raise exception using errcode = 'P0001', message = '기록이 너무 빨라 확인할 수 없어요.'; end if;
    select min(score) into prev from public.game_runs where email = r.email and game = r.game and level = r.level and finished_at is not null;
    update public.game_runs set finished_at = clock_timestamp(), score = ms where id = r.id;
  else
    ms := r.score;   -- 이미 낸 판(화면이 두 번 보냄)
    select min(score) into prev from public.game_runs where email = r.email and game = r.game and level = r.level and finished_at is not null and id <> r.id;
  end if;
  best := least(coalesce(prev, ms), ms);
  select * into g from public.game_defs where id = r.game;
  select count(*) + 1 into rk from (
    select x.email, min(x.score) s from public.game_runs x join public.members m on m.email = x.email and m.active
     where x.game = r.game and x.level = r.level and x.finished_at is not null and x.email <> r.email group by x.email) o
   where o.s < best;
  select count(distinct x.email) into total from public.game_runs x join public.members m on m.email = x.email and m.active
   where x.game = r.game and x.level = r.level and x.finished_at is not null;
  return json_build_object('ok', true, 'ms', ms, 'best', best, 'new_best', prev is null or ms < prev, 'rank', rk, 'players', total);
end $$;

-- 순위표: 직원마다 가장 좋은 기록 하나. 위에서 p_limit명 + 내 줄(순위 밖이어도)
-- best_ms는 기록 값입니다(시간 게임은 밀리초, 점수 게임은 점수). 같은 기록이면 먼저 세운 사람이 위
create or replace function public.game_board(p_game text, p_level text, p_limit int default 20)
returns table (rank int, name text, dept text, best_ms int, achieved_at timestamptz, solved int, me boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.game_need_member();
  return query
  with fin as (
    -- k: 정렬 기준. 시간처럼 작을수록 좋은 게임은 그대로, 점수처럼 클수록 좋은 게임은 부호를 바꿈
    select x.email, x.score, x.finished_at,
           case when coalesce(g.lower_is_better, true) then x.score else -x.score end as k
      from public.game_runs x
      join public.members m on m.email = x.email and m.active
      left join public.game_defs g on g.id = x.game
     where x.game = p_game and x.level = p_level and x.finished_at is not null
  ), best as (
    select distinct on (f.email) f.email, f.score, f.k, f.finished_at from fin f order by f.email, f.k, f.finished_at
  ), ranked as (
    select b.email, b.score, b.finished_at, (select count(*) from fin c where c.email = b.email) as n,
           row_number() over (order by b.k, b.finished_at) as rk
      from best b
  )
  select k.rk::int, m.name, m.dept, k.score, k.finished_at, k.n::int, k.email = public.current_email()
    from ranked k join public.members m on m.email = k.email
   where k.rk <= greatest(1, least(coalesce(p_limit, 20), 100)) or k.email = public.current_email()
   order by k.rk;
end $$;

-- =========================================================================
-- 팀 게임: 직원들이 팀(방)을 만들어 같은 순간에 함께 하는 게임
--   팀 하나 = 방 하나. 팀장이 시작하면 그때 팀 화면을 보고 있는 사람 모두가 한 판에 참가합니다.
--   한 판(match)은 라운드 여러 개로 이루어집니다. 1등이 동률이면 동률인 사람끼리 바로 다음 라운드(결승)를 합니다.
--   첫 팀 게임 'N초 맞추기'(timing): 서버가 3.0~10.0초 중 목표를 정하고, 가장 가깝게 누른 사람이 1등.
--   누른 시간은 각자 기기에서 잽니다(인터넷 지연이 기록에 섞이지 않게). 서버는 서버 시계와 크게 다르면 받지 않습니다.
-- =========================================================================
insert into public.game_defs (id, name, levels, lower_is_better)
values ('timing', 'N초 맞추기', array['team'], true)
on conflict (id) do update set name = excluded.name, levels = excluded.levels, lower_is_better = excluded.lower_is_better;

-- 팀(방). 코드는 헷갈리는 글자(I, O, 0, 1)를 뺀 네 글자
create table if not exists public.game_teams (
  id         uuid primary key default gen_random_uuid(),
  game       text not null references public.game_defs(id) on delete cascade,
  code       text not null check (code ~ '^[A-Z0-9]{4}$'),
  name       text not null check (length(name) between 1 and 30),
  host       text not null,
  created_at timestamptz not null default now(),
  closed_at  timestamptz
);
create unique index if not exists game_teams_code_open on public.game_teams (code) where closed_at is null;

-- 팀 멤버. seen_at: 팀 화면을 보고 있으면 몇 초마다 갱신(20초 안이면 '접속 중')
create table if not exists public.game_team_members (
  team_id   uuid not null references public.game_teams(id) on delete cascade,
  email     text not null,
  joined_at timestamptz not null default now(),
  seen_at   timestamptz not null default now(),
  left_at   timestamptz,
  primary key (team_id, email)
);
create index if not exists game_team_members_me on public.game_team_members (email) where left_at is null;

-- 한 판. winners: 우승자(보통 한 명). players: 처음 참가한 사람 수(2명 이상인 판만 우승 순위에 들어감)
create table if not exists public.game_matches (
  id          bigint generated always as identity primary key,
  team_id     uuid not null references public.game_teams(id) on delete cascade,
  game        text not null references public.game_defs(id) on delete cascade,
  players     int not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  winners     text[]
);
create index if not exists game_matches_team on public.game_matches (team_id, id desc);
create index if not exists game_matches_won on public.game_matches (game) where finished_at is not null;

-- 라운드. data는 게임마다 다름(N초 맞추기: {"target_ms": 6400})
create table if not exists public.game_rounds (
  id          bigint generated always as identity primary key,
  match_id    bigint not null references public.game_matches(id) on delete cascade,
  no          int not null,
  data        jsonb not null,
  start_at    timestamptz not null,
  deadline    timestamptz not null,
  finished_at timestamptz,
  unique (match_id, no)
);

-- 라운드 참가자와 기록. value: 누른 순간(밀리초), score: 목표와의 차이(1/100초, 작을수록 좋음), 안 누르면 비어 있음
create table if not exists public.game_round_entries (
  round_id     bigint not null references public.game_rounds(id) on delete cascade,
  email        text not null,
  value        int,
  score        int,
  rank         int,
  submitted_at timestamptz,
  primary key (round_id, email)
);

alter table public.game_teams         enable row level security;
alter table public.game_team_members  enable row level security;
alter table public.game_matches       enable row level security;
alter table public.game_rounds        enable row level security;
alter table public.game_round_entries enable row level security;
revoke all on public.game_teams, public.game_team_members, public.game_matches, public.game_rounds, public.game_round_entries from anon, authenticated;

-- ───── 팀 도우미(직접 부르지 못함) ─────
create or replace function public.team_ms(t timestamptz) returns bigint
language sql immutable as $$ select floor(extract(epoch from t) * 1000)::bigint $$;

-- 내가 멤버인 팀 찾기(아니면 안내)
create or replace function public.team_mine(p_code text) returns public.game_teams
language plpgsql stable security definer set search_path = public as $$
declare t public.game_teams;
begin
  select * into t from public.game_teams where code = upper(trim(coalesce(p_code, ''))) and closed_at is null;
  if t.id is null then raise exception using errcode = 'P0001', message = '팀을 찾지 못했어요. 닫혔거나 코드가 달라요.'; end if;
  if not exists (select 1 from public.game_team_members where team_id = t.id and email = public.current_email() and left_at is null) then
    raise exception using errcode = 'P0001', message = '이 팀의 멤버가 아니에요. 팀에 다시 들어가 주세요.';
  end if;
  return t;
end $$;

-- 팀에서 빠지기: 팀장이 나가면 접속 중인 사람 중 먼저 들어온 사람이 팀장, 아무도 없으면 팀을 닫음
create or replace function public.team_drop(p_team uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.game_teams; nh text;
begin
  select * into t from public.game_teams where id = p_team for update;
  update public.game_team_members set left_at = clock_timestamp() where team_id = p_team and email = p_email and left_at is null;
  select email into nh from public.game_team_members where team_id = p_team and left_at is null
   order by (seen_at > clock_timestamp() - interval '20 seconds') desc, joined_at limit 1;
  if nh is null then
    update public.game_teams set closed_at = clock_timestamp() where id = p_team;
  elsif t.host = p_email then
    update public.game_teams set host = nh where id = p_team;
  end if;
end $$;

-- 한 시간 넘게 아무도 보지 않은 팀은 닫음
create or replace function public.team_close_stale(p_game text) returns void
language sql security definer set search_path = public as $$
  update public.game_teams t set closed_at = clock_timestamp()
   where t.game = p_game and t.closed_at is null and t.created_at < clock_timestamp() - interval '10 minutes'
     and not exists (select 1 from public.game_team_members m where m.team_id = t.id and m.left_at is null and m.seen_at > clock_timestamp() - interval '60 minutes');
$$;

-- ───── 팀 함수 ─────
-- 열린 팀 목록(최근 10분 안에 누가 보고 있던 팀 + 내 팀)
create or replace function public.team_list(p_game text) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); res json;
begin
  perform public.game_need_member();
  perform public.team_close_stale(p_game);
  select coalesce(json_agg(x order by x.mine desc, x.online desc, x.created desc), '[]'::json) into res from (
    select t.code, t.name, hm.name as host_name, public.team_ms(t.created_at) as created,
           (select count(*) from public.game_team_members m where m.team_id = t.id and m.left_at is null and m.seen_at > clock_timestamp() - interval '20 seconds')::int as online,
           (select count(*) from public.game_team_members m where m.team_id = t.id and m.left_at is null)::int as members,
           exists (select 1 from public.game_team_members m where m.team_id = t.id and m.email = me and m.left_at is null) as mine,
           exists (select 1 from public.game_matches g where g.team_id = t.id and g.finished_at is null) as playing
      from public.game_teams t left join public.members hm on hm.email = t.host
     where t.game = p_game and t.closed_at is null
       and exists (select 1 from public.game_team_members m where m.team_id = t.id and m.left_at is null
                    and (m.seen_at > clock_timestamp() - interval '10 minutes' or m.email = me))
     order by mine desc, online desc, created desc limit 30) x;
  return res;
end $$;

-- 팀 만들기(같은 게임의 다른 팀에서는 빠짐)
create or replace function public.team_create(p_game text, p_name text default null) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); nm text; c text; tid uuid; x record;
  abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  perform public.game_need_member();
  if not exists (select 1 from public.game_defs d where d.id = p_game and d.active and 'team' = any (d.levels)) then
    raise exception using errcode = 'P0001', message = '팀으로 하는 게임이 아니에요.';
  end if;
  if exists (select 1 from public.game_teams where host = me and created_at > clock_timestamp() - interval '3 seconds') then
    raise exception using errcode = 'P0001', message = '잠시 뒤에 다시 만들어 주세요.';
  end if;
  nm := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 30);
  if nm = '' then select left(m.name || '님의 팀', 30) into nm from public.members m where m.email = me; end if;
  perform public.team_close_stale(p_game);
  for x in select m.team_id from public.game_team_members m join public.game_teams t on t.id = m.team_id
            where m.email = me and m.left_at is null and t.game = p_game and t.closed_at is null loop
    perform public.team_drop(x.team_id, me);
  end loop;
  for i in 1 .. 30 loop
    c := '';
    for j in 1 .. 4 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    begin
      insert into public.game_teams (game, code, name, host) values (p_game, c, nm, me) returning id into tid;
      exit;
    exception when unique_violation then tid := null;
    end;
  end loop;
  if tid is null then raise exception using errcode = 'P0001', message = '팀 코드를 만들지 못했어요. 다시 눌러 주세요.'; end if;
  insert into public.game_team_members (team_id, email) values (tid, me);
  return json_build_object('code', c);
end $$;

-- 코드로 팀에 들어가기(이미 멤버면 그대로)
create or replace function public.team_join(p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); t public.game_teams; x record;
begin
  perform public.game_need_member();
  select * into t from public.game_teams where code = upper(trim(coalesce(p_code, ''))) and closed_at is null;
  if t.id is null then raise exception using errcode = 'P0001', message = '팀을 찾지 못했어요. 코드를 확인해 주세요.'; end if;
  if exists (select 1 from public.game_team_members where team_id = t.id and email = me and left_at is null) then
    update public.game_team_members set seen_at = clock_timestamp() where team_id = t.id and email = me;
    return json_build_object('code', t.code);
  end if;
  if (select count(*) from public.game_team_members where team_id = t.id and left_at is null) >= 50 then
    raise exception using errcode = 'P0001', message = '팀이 가득 찼어요(최대 50명).';
  end if;
  for x in select m.team_id from public.game_team_members m join public.game_teams g on g.id = m.team_id
            where m.email = me and m.left_at is null and g.game = t.game and g.closed_at is null and g.id <> t.id loop
    perform public.team_drop(x.team_id, me);
  end loop;
  insert into public.game_team_members (team_id, email) values (t.id, me)
  on conflict (team_id, email) do update set left_at = null, joined_at = clock_timestamp(), seen_at = clock_timestamp();
  return json_build_object('code', t.code);
end $$;

-- 팀에서 나가기
create or replace function public.team_leave(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.game_teams;
begin
  perform public.game_need_member();
  t := public.team_mine(p_code);
  perform public.team_drop(t.id, public.current_email());
end $$;

-- ───── N초 맞추기 ─────
-- 새 라운드: 목표 3.0~10.0초(0.1초 단위), p_lead_ms 뒤에 동시에 시작
create or replace function public.timing_new_round(p_match bigint, p_no int, p_emails text[], p_lead_ms int) returns void
language plpgsql security definer set search_path = public as $$
declare target int := (30 + floor(random() * 71))::int * 100; st timestamptz; rid bigint;
begin
  st := clock_timestamp() + make_interval(secs => p_lead_ms / 1000.0);
  insert into public.game_rounds (match_id, no, data, start_at, deadline)
  values (p_match, p_no, jsonb_build_object('target_ms', target), st, st + make_interval(secs => (target + 5000) / 1000.0))
  returning id into rid;
  insert into public.game_round_entries (round_id, email) select rid, e from unnest(p_emails) e;
end $$;

-- 라운드 마감과 다음 단계: 모두 눌렀거나 마감이 지나면 순위를 매기고,
-- 1등이 한 명이면 우승, 동률이면 동률인 사람끼리(지금 접속 중인 사람만) 7초 뒤 결승 라운드
create or replace function public.timing_advance(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare mt public.game_matches; r public.game_rounds; best int; tied text[]; nxt text[];
begin
  select * into mt from public.game_matches where id = p_match for update;
  if mt.id is null or mt.finished_at is not null then return; end if;
  select * into r from public.game_rounds where match_id = p_match order by no desc limit 1 for update;
  if r.id is null or r.finished_at is not null then return; end if;
  if clock_timestamp() <= r.deadline + interval '1.5 seconds'
     and exists (select 1 from public.game_round_entries where round_id = r.id and submitted_at is null) then return; end if;
  update public.game_round_entries e set rank = k.rk
    from (select email, rank() over (order by score)::int as rk from public.game_round_entries where round_id = r.id and score is not null) k
   where e.round_id = r.id and e.email = k.email;
  update public.game_rounds set finished_at = clock_timestamp() where id = r.id;
  select min(score) into best from public.game_round_entries where round_id = r.id;
  if best is null then   -- 아무도 안 누름: 모두 다시
    tied := array(select email from public.game_round_entries where round_id = r.id order by email);
  else
    tied := array(select email from public.game_round_entries where round_id = r.id and score = best order by email);
  end if;
  if best is not null and cardinality(tied) = 1 then
    update public.game_matches set finished_at = clock_timestamp(), winners = tied where id = p_match; return;
  end if;
  nxt := array(select e from unnest(tied) e where exists (select 1 from public.game_team_members m
           where m.team_id = mt.team_id and m.email = e and m.left_at is null and m.seen_at > clock_timestamp() - interval '20 seconds'));
  if r.no >= 10 or cardinality(nxt) = 0 then   -- 10라운드까지 가거나 결승할 사람이 없으면 끝(동률이면 공동 우승)
    update public.game_matches set finished_at = clock_timestamp(), winners = case when best is null then null else tied end where id = p_match; return;
  end if;
  if best is not null and cardinality(nxt) = 1 then   -- 동률 상대가 나감
    update public.game_matches set finished_at = clock_timestamp(), winners = nxt where id = p_match; return;
  end if;
  perform public.timing_new_round(p_match, r.no + 1, nxt, 7000);
end $$;

-- 판 하나를 화면용으로. 남의 누른 시간은 라운드가 끝난 뒤에만 보임
create or replace function public.timing_match_json(p_match bigint, p_me text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', g.id, 'players', g.players, 'finished', g.finished_at is not null,
    'winners', (select coalesce(json_agg(m.name order by m.name), '[]'::json) from unnest(coalesce(g.winners, '{}')) w join public.members m on m.email = w),
    'winner_me', p_me = any (coalesce(g.winners, '{}')),
    'rounds', (select coalesce(json_agg(json_build_object(
        'no', r.no, 'target_ms', (r.data ->> 'target_ms')::int,
        'start_at', public.team_ms(r.start_at), 'deadline', public.team_ms(r.deadline), 'finished', r.finished_at is not null,
        'entries', (select coalesce(json_agg(json_build_object(
            'name', m.name, 'dept', m.dept, 'me', e.email = p_me, 'pressed', e.submitted_at is not null,
            'value', case when r.finished_at is not null or e.email = p_me then e.value end,
            'score', case when r.finished_at is not null or e.email = p_me then e.score end,
            'rank', e.rank) order by e.rank nulls last, m.name), '[]'::json)
          from public.game_round_entries e left join public.members m on m.email = e.email where e.round_id = r.id)
      ) order by r.no), '[]'::json) from public.game_rounds r where r.match_id = g.id))
  from public.game_matches g where g.id = p_match
$$;

-- 팀 화면 상태(몇 초마다 부름): 접속 표시 갱신, 팀장이 자리를 비우면 넘기기, 라운드 마감 처리
create or replace function public.team_state(p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); t public.game_teams; mid bigint; nh text;
begin
  perform public.game_need_member();
  t := public.team_mine(p_code);
  -- 접속 표시: 5초에 한 번만 기록(여러 명이 자주 불러도 DB 쓰기가 많지 않게)
  update public.game_team_members set seen_at = clock_timestamp() where team_id = t.id and email = me and seen_at < clock_timestamp() - interval '5 seconds';
  -- 팀장이 20초 넘게 안 보이면 접속 중인 사람 중 먼저 들어온 사람에게
  if not exists (select 1 from public.game_team_members where team_id = t.id and email = t.host and left_at is null and seen_at > clock_timestamp() - interval '20 seconds') then
    select email into nh from public.game_team_members where team_id = t.id and left_at is null and seen_at > clock_timestamp() - interval '20 seconds' order by joined_at limit 1;
    if nh is not null and nh <> t.host then update public.game_teams set host = nh where id = t.id and host = t.host; t.host := nh; end if;
  end if;
  select id into mid from public.game_matches where team_id = t.id order by id desc limit 1;
  if t.game = 'timing' and mid is not null and exists (
       select 1 from public.game_matches g join public.game_rounds r on r.match_id = g.id
        where g.id = mid and g.finished_at is null and r.finished_at is null
          and (clock_timestamp() > r.deadline + interval '1.5 seconds'
               or not exists (select 1 from public.game_round_entries e where e.round_id = r.id and e.submitted_at is null))) then
    perform public.timing_advance(mid);
  end if;
  return json_build_object(
    'server_now', public.team_ms(clock_timestamp()),
    'team', json_build_object('code', t.code, 'name', t.name, 'game', t.game, 'host_me', t.host = me,
              'host_name', (select name from public.members where email = t.host)),
    'members', (select coalesce(json_agg(json_build_object('name', m.name, 'dept', m.dept, 'me', x.email = me, 'host', x.email = t.host,
                  'online', x.seen_at > clock_timestamp() - interval '20 seconds') order by (x.email = t.host) desc, x.joined_at), '[]'::json)
                  from public.game_team_members x join public.members m on m.email = x.email where x.team_id = t.id and x.left_at is null),
    'match', case when mid is null then null else public.timing_match_json(mid, me) end);
end $$;

-- 시작(팀장만): 지금 팀 화면을 보고 있는 사람 모두가 참가, 4초 뒤 동시에 시작
create or replace function public.timing_start(p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); t public.game_teams; who text[]; mid bigint;
begin
  perform public.game_need_member();
  t := public.team_mine(p_code);
  perform 1 from public.game_teams where id = t.id for update;
  select * into t from public.game_teams where id = t.id;
  if t.game <> 'timing' then raise exception using errcode = 'P0001', message = 'N초 맞추기 팀이 아니에요.'; end if;
  if t.host <> me then raise exception using errcode = 'P0001', message = '팀장만 시작할 수 있어요.'; end if;
  if exists (select 1 from public.game_matches where team_id = t.id and finished_at is null) then
    raise exception using errcode = 'P0001', message = '이미 진행 중인 판이 있어요.';
  end if;
  if exists (select 1 from public.game_matches where team_id = t.id and started_at > clock_timestamp() - interval '3 seconds') then
    raise exception using errcode = 'P0001', message = '잠시 뒤에 다시 시작해 주세요.';
  end if;
  update public.game_team_members set seen_at = clock_timestamp() where team_id = t.id and email = me;
  who := array(select email from public.game_team_members where team_id = t.id and left_at is null
                 and seen_at > clock_timestamp() - interval '20 seconds' order by joined_at);
  insert into public.game_matches (team_id, game, players) values (t.id, t.game, cardinality(who)) returning id into mid;
  perform public.timing_new_round(mid, 1, who, 4000);
  return json_build_object('ok', true, 'players', cardinality(who));
end $$;

-- 누르기: p_ms = 시작 신호부터 누른 순간까지(기기에서 잰 밀리초)
create or replace function public.timing_press(p_code text, p_ms int) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); t public.game_teams; mt public.game_matches; r public.game_rounds;
  e public.game_round_entries; target int; el int; sc int;
begin
  perform public.game_need_member();
  t := public.team_mine(p_code);
  select * into mt from public.game_matches where team_id = t.id and finished_at is null order by id desc limit 1 for update;
  if mt.id is null then raise exception using errcode = 'P0001', message = '진행 중인 판이 없어요.'; end if;
  select * into r from public.game_rounds where match_id = mt.id order by no desc limit 1 for update;
  if r.id is null or r.finished_at is not null then raise exception using errcode = 'P0001', message = '이 라운드는 이미 끝났어요.'; end if;
  select * into e from public.game_round_entries where round_id = r.id and email = me;
  if e.round_id is null then raise exception using errcode = 'P0001', message = '이번 라운드 참가자가 아니에요.'; end if;
  if e.submitted_at is not null then return json_build_object('ok', true, 'value', e.value, 'score', e.score); end if;
  target := (r.data ->> 'target_ms')::int;
  el := floor(extract(epoch from (clock_timestamp() - r.start_at)) * 1000)::int;
  if el < 0 then raise exception using errcode = 'P0001', message = '아직 시작 전이에요.'; end if;
  if clock_timestamp() > r.deadline + interval '1.5 seconds' then raise exception using errcode = 'P0001', message = '시간이 지나서 기록되지 않았어요.'; end if;
  if p_ms is null or p_ms < 0 or p_ms > target + 5000 then raise exception using errcode = 'P0001', message = '기록을 확인할 수 없어요.'; end if;
  -- 기기에서 잰 시간이 서버 시계와 너무 다르면 받지 않음(앞으로 0.7초, 뒤로 2.5초까지 허용)
  if p_ms > el + 700 or p_ms < el - 2500 then
    raise exception using errcode = 'P0001', message = '기기 시계가 맞지 않아 기록하지 못했어요. 새로고침한 뒤 다음 판에 참가해 주세요.';
  end if;
  sc := abs(round(p_ms / 10.0)::int - target / 10);
  update public.game_round_entries set value = p_ms, score = sc, submitted_at = clock_timestamp() where round_id = r.id and email = me;
  perform public.timing_advance(mt.id);
  return json_build_object('ok', true, 'value', p_ms, 'score', sc);
end $$;

-- 우승 순위: 사람마다 우승한 횟수(2명 이상 참가한 판만). 같은 횟수면 먼저 달성한 사람이 위
create or replace function public.team_wins(p_game text, p_limit int default 10)
returns table (rank int, name text, dept text, wins int, last_win timestamptz, me boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.game_need_member();
  return query
  with w as (
    select unnest(g.winners) as email, g.finished_at from public.game_matches g
     where g.game = p_game and g.finished_at is not null and g.players >= 2 and g.winners is not null
  ), c as (
    select w.email, count(*)::int as n, max(w.finished_at) as last from w
      join public.members m on m.email = w.email and m.active group by w.email
  ), k as (
    select c.*, row_number() over (order by c.n desc, c.last) as rk from c
  )
  select k.rk::int, m.name, m.dept, k.n, k.last, k.email = public.current_email()
    from k join public.members m on m.email = k.email
   where k.rk <= greatest(1, least(coalesce(p_limit, 10), 100)) or k.email = public.current_email()
   order by k.rk;
end $$;

-- 실행 권한: 로그인한 사람만, 안에서 회원인지 다시 확인
revoke all on function public.game_need_member(), public.game_payload(public.game_runs) from public, anon, authenticated;
revoke all on function public.game_me(), public.game_start(text, text), public.game_resume(uuid), public.game_finish(uuid, text), public.game_board(text, text, int) from public, anon;
grant execute on function public.game_me(), public.game_start(text, text), public.game_resume(uuid), public.game_finish(uuid, text), public.game_board(text, text, int) to authenticated;
revoke all on function public.team_ms(timestamptz), public.team_mine(text), public.team_drop(uuid, text), public.team_close_stale(text),
  public.timing_new_round(bigint, int, text[], int), public.timing_advance(bigint), public.timing_match_json(bigint, text) from public, anon, authenticated;
revoke all on function public.team_list(text), public.team_create(text, text), public.team_join(text), public.team_leave(text), public.team_state(text),
  public.timing_start(text), public.timing_press(text, int), public.team_wins(text, int) from public, anon;
grant execute on function public.team_list(text), public.team_create(text, text), public.team_join(text), public.team_leave(text), public.team_state(text),
  public.timing_start(text), public.timing_press(text, int), public.team_wins(text, int) to authenticated;
