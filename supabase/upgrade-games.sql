-- =========================================================================
-- 미니게임 (/games/): 여러 게임을 담는 틀 + 첫 게임 '슬리더링크'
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

-- 실행 권한: 로그인한 사람만, 안에서 회원인지 다시 확인
revoke all on function public.game_need_member(), public.game_payload(public.game_runs) from public, anon, authenticated;
revoke all on function public.game_me(), public.game_start(text, text), public.game_resume(uuid), public.game_finish(uuid, text), public.game_board(text, text, int) from public, anon;
grant execute on function public.game_me(), public.game_start(text, text), public.game_resume(uuid), public.game_finish(uuid, text), public.game_board(text, text, int) to authenticated;
