-- =========================================================================
-- 계약·계산서 관리 (/contract/): 계약을 등록하고 회차(계약금·중도금·잔금 등)마다 세금계산서와 돈이 오갔는지 체크합니다.
--   · ct_access에 지정된 사람만 읽고 쓸 수 있습니다. 표는 모두 잠그고, 함수가 매번 지정 여부를 다시 확인합니다.
--   · 포털 관리자도 지정되지 않으면 내용을 볼 수 없습니다. 관리자는 '접근 권한'만 관리합니다(그 기록도 남음).
--   · 포털 로그인(SSO)에 더해 인증 앱(OTP) 번호를 확인해야 열립니다. 한 번 확인하면 그 로그인에서 8시간 동안 열립니다.
--   · ct_log(이력)는 고치거나 지울 수 없습니다.
-- Supabase SQL Editor에서 실행하세요. 여러 번 실행해도 데이터는 그대로입니다.
-- 고객사 이름, 계약 내용, 직원 메일은 이 파일에 넣지 마세요(공개 저장소).
-- =========================================================================
create table if not exists public.ct_access (
  email    text primary key,
  added_by text not null,
  added_at timestamptz not null default now()
);
create table if not exists public.ct_contracts (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('sale', 'buy')),              -- sale 매출(받을 돈), buy 매입(줄 돈)
  partner    text not null check (length(btrim(partner)) between 1 and 80),
  name       text not null check (length(btrim(name)) between 1 and 120),
  start_date date not null,                                              -- 개발 시작일
  end_date   date not null,                                              -- 종료일
  supply     bigint not null check (supply between 1 and 10000000000000),-- 공급가액(부가세 별도)
  no_vat     boolean not null default false,                             -- 부가세 없는 계약(면세·영세율)
  manager    text,                                                       -- 담당자 메일(비우면 알림은 지정된 사람 모두에게)
  memo       text not null default '' check (length(memo) <= 2000),
  ver        int not null default 1,                                     -- 두 사람이 동시에 고치는 것을 막음
  created_at timestamptz not null default now(),
  created_by text not null,
  deleted_at timestamptz,
  check (end_date >= start_date)
);
-- 계약서 날인: 누가 먼저 찍든 상관없이 따로 체크. 둘 다 있으면 계약서 완료
alter table public.ct_contracts add column if not exists our_sign_on date;
alter table public.ct_contracts add column if not exists our_sign_by text;
alter table public.ct_contracts add column if not exists their_sign_on date;
alter table public.ct_contracts add column if not exists their_sign_by text;
create table if not exists public.ct_items (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.ct_contracts(id) on delete restrict,
  seq         int not null,
  label       text not null check (length(btrim(label)) between 1 and 60),
  basis       text not null default 'date' check (basis in ('start', 'end', 'date')),  -- 발행일을 개발 시작일/종료일에 맞춤, 또는 직접
  due_date    date not null,
  supply      bigint not null check (supply between 0 and 10000000000000),
  vat         bigint not null default 0 check (vat >= 0),
  pay_days    int not null default 30 check (pay_days between 0 and 365),              -- 발행 후 며칠 안에 입금
  invoice_on  date, invoice_by text, invoice_at timestamptz,
  paid_on     date, paid_by text, paid_at timestamptz,
  memo        text not null default '' check (length(memo) <= 1000)
);
create index if not exists ct_items_contract on public.ct_items (contract_id, seq);

create table if not exists public.ct_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default clock_timestamp(),
  actor       text not null,
  actor_name  text not null,
  contract_id uuid,
  contract    text not null default '',   -- 그때의 '고객사 · 계약명'
  action      text not null,
  detail      text not null default ''
);
create index if not exists ct_log_contract on public.ct_log (contract_id, id desc);
create table if not exists public.ct_mail (
  id bigint generated always as identity primary key, day date not null, email text not null, ok boolean not null, error text, at timestamptz not null default now()
);
create unique index if not exists ct_mail_once on public.ct_mail (day, email) where ok;

-- OTP: 사람마다 비밀키 하나. secret은 화면(함수)으로 등록할 때 한 번만 나감
create table if not exists public.ct_otp (
  email text primary key, secret bytea not null, confirmed_at timestamptz, last_step bigint not null default 0,  -- last_step: 같은 번호를 다시 쓰지 못하게
  fails int not null default 0, locked_until timestamptz, created_at timestamptz not null default now()
);
-- OTP를 확인한 로그인(세션). 로그아웃하고 다시 로그인하면 새로 확인해야 함
create table if not exists public.ct_unlock (email text not null, sid text not null, until timestamptz not null, primary key (email, sid));
do $$ begin if not exists (select 1 from pg_extension where extname = 'pgcrypto') then create extension pgcrypto with schema extensions; end if; end $$;

do $$ declare t text; begin
  foreach t in array array['ct_otp','ct_unlock','ct_access','ct_contracts','ct_items','ct_log','ct_mail'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create or replace function public.ct_log_keep() returns trigger language plpgsql as $$
begin raise exception using errcode = 'P0001', message = '이력은 고치거나 지울 수 없어요.'; end $$;
drop trigger if exists ct_log_keep on public.ct_log;
create trigger ct_log_keep before update or delete on public.ct_log for each row execute function public.ct_log_keep();
drop trigger if exists ct_log_keep_all on public.ct_log;
create trigger ct_log_keep_all before truncate on public.ct_log for each statement execute function public.ct_log_keep();

-- ───── 안에서만 쓰는 함수 ─────
create or replace function public.ct_err(p text) returns void language plpgsql as $$
begin raise exception using errcode = 'P0001', message = p; end $$;
create or replace function public.ct_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Seoul')::date $$;
create or replace function public.ct_won(n bigint) returns text language sql immutable as $$ select to_char(n, 'FM999,999,999,999,990') || '원' $$;

-- 들어올 자격(활동 중인 회원이면서 지정됐거나 포털 관리자). OTP 등록·확인은 이 사람들만
create or replace function public.ct_gate() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m where m.email = public.current_email() and m.active and (m.role = 'admin' or exists (select 1 from public.ct_access a where a.email = m.email))) $$;
-- 이 로그인에서 OTP를 확인했는지
create or replace function public.ct_unlocked() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ct_unlock where email = public.current_email() and sid = coalesce(auth.jwt()->>'session_id', '') and sid <> '' and until > now()) $$;
create or replace function public.ct_need_otp() returns void language plpgsql stable security definer set search_path = public as $$
begin if not public.ct_unlocked() then perform public.ct_err('OTP 확인이 필요해요.'); end if; end $$;
-- 관리 기능: 포털 관리자 + OTP
create or replace function public.ct_need_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin if not public.is_admin() then perform public.ct_err('페이지를 찾을 수 없어요.'); end if; perform public.ct_need_otp(); end $$;
-- 인증 앱 번호(RFC 6238, SHA-1, 30초, 6자리)
create or replace function public.ct_totp(p_secret bytea, p_step bigint) returns text
language plpgsql immutable set search_path = public, extensions as $$
declare h bytea := hmac(int8send(p_step), p_secret, 'sha1'); o int := get_byte(h, 19) & 15;
begin
  return lpad(((((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1) << 16) | (get_byte(h, o + 2) << 8) | get_byte(h, o + 3)) % 1000000)::text, 6, '0');
end $$;
create or replace function public.ct_b32(p bytea) returns text language sql immutable as $$
  select string_agg(substr('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 1 + (select sum(get_bit(p, ((j / 8) * 8 + 7 - j % 8)) << (4 - (j - g * 5)))::int from generate_series(g * 5, g * 5 + 4) j), 1), '' order by g)
  from generate_series(0, length(p) * 8 / 5 - 1) g $$;

-- 지정된 사람인지(활동 중인 포털 회원 + ct_access). 아니면 이 페이지가 무엇인지도 알려 주지 않음
create or replace function public.ct_need() returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := public.current_email();
begin
  if me = '' or not exists (select 1 from public.ct_access a join public.members m on m.email = a.email and m.active where a.email = me) then
    perform public.ct_err('페이지를 찾을 수 없어요.');
  end if;
  perform public.ct_need_otp();
  return me;
end $$;
create or replace function public.ct_write(p_contract uuid, p_action text, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email();
begin
  insert into public.ct_log (actor, actor_name, contract_id, contract, action, detail)
  values (me, coalesce((select name from public.members where email = me), me), p_contract,
    coalesce((select partner || ' · ' || name from public.ct_contracts where id = p_contract), ''), p_action, coalesce(p_detail, ''));
end $$;

-- ───── 화면이 부르는 함수 ─────
create or replace function public.ct_home() returns json
language plpgsql stable security definer set search_path = public as $$
declare me text := public.current_email(); m public.members; allowed boolean;
begin
  select * into m from public.members where email = me and active;
  allowed := m.email is not null and exists (select 1 from public.ct_access where email = me);
  if not allowed and not public.is_admin() then perform public.ct_err('페이지를 찾을 수 없어요.'); end if;
  if not public.ct_unlocked() then   -- OTP를 확인하기 전에는 이름 말고 아무것도 내려 주지 않음
    return json_build_object('allowed', false, 'admin', false, 'otp', case when exists (select 1 from public.ct_otp where email = me and confirmed_at is not null) then 'code' else 'setup' end,
      'me', json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role));
  end if;
  if not allowed then   -- 지정되지 않은 포털 관리자: 권한 관리만
    return json_build_object('allowed', false, 'admin', true, 'me', json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role));
  end if;
  return json_build_object('allowed', true, 'admin', public.is_admin(), 'today', public.ct_today(),
    'me', json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role),
    'people', (select coalesce(json_agg(json_build_object('email', p.email, 'name', p.name, 'dept', p.dept) order by p.name), '[]'::json) from public.ct_access a join public.members p on p.email = a.email and p.active),
    'names', (select coalesce(json_object_agg(p.email, p.name), '{}'::json) from public.members p where p.email in
        (select manager from public.ct_contracts union select created_by from public.ct_contracts union select our_sign_by from public.ct_contracts union select their_sign_by from public.ct_contracts union select invoice_by from public.ct_items union select paid_by from public.ct_items)),
    'contracts', (select coalesce(json_agg(json_build_object('id', c.id, 'kind', c.kind, 'partner', c.partner, 'name', c.name, 'start', c.start_date, 'end', c.end_date, 'supply', c.supply,
        'vat', case when c.no_vat then 0 else c.supply / 10 end, 'no_vat', c.no_vat, 'manager', c.manager, 'memo', c.memo, 'ver', c.ver, 'created_at', c.created_at, 'created_by', c.created_by,
        'our_on', c.our_sign_on, 'our_by', c.our_sign_by, 'their_on', c.their_sign_on, 'their_by', c.their_sign_by,
        'items', (select coalesce(json_agg(json_build_object('id', i.id, 'label', i.label, 'basis', i.basis, 'due', i.due_date, 'supply', i.supply, 'vat', i.vat, 'pay_days', i.pay_days, 'memo', i.memo,
            'invoice_on', i.invoice_on, 'invoice_by', i.invoice_by, 'paid_on', i.paid_on, 'paid_by', i.paid_by) order by i.seq), '[]'::json) from public.ct_items i where i.contract_id = c.id)
      ) order by c.created_at desc), '[]'::json) from public.ct_contracts c where c.deleted_at is null));
end $$;

-- OTP 등록 시작: 아직 등록하지 않은 사람에게만 비밀키를 줌
create or replace function public.ct_otp_start() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me text := public.current_email(); o public.ct_otp;
begin
  if not public.ct_gate() then perform public.ct_err('페이지를 찾을 수 없어요.'); end if;
  insert into public.ct_otp (email, secret) values (me, gen_random_bytes(20)) on conflict do nothing;
  select * into o from public.ct_otp where email = me;
  if o.confirmed_at is not null then perform public.ct_err('이미 OTP를 등록했어요. 새로고침해 주세요.'); end if;
  return json_build_object('secret', public.ct_b32(o.secret), 'account', me);
end $$;
-- 번호 확인. 틀린 횟수가 남아야 하므로 오류를 내지 않고 {ok, message}로 답함. 5번 틀리면 10분 잠금
create or replace function public.ct_otp_verify(p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare me text := public.current_email(); my_sid text := coalesce(auth.jwt()->>'session_id', ''); o public.ct_otp; c text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g'); s bigint := floor(extract(epoch from now()) / 30); k bigint; hit bigint;
begin
  if not public.ct_gate() then perform public.ct_err('페이지를 찾을 수 없어요.'); end if;
  if my_sid = '' then perform public.ct_err('로그인 정보를 확인하지 못했어요. 포털에서 로그아웃한 뒤 다시 로그인해 주세요.'); end if;
  select * into o from public.ct_otp where email = me for update;
  if o.email is null then perform public.ct_err('먼저 OTP를 등록해 주세요. 새로고침해 주세요.'); end if;
  if o.locked_until > now() then return json_build_object('ok', false, 'message', '여러 번 틀려서 잠시 잠겼어요. ' || ceil(extract(epoch from o.locked_until - now()) / 60) || '분 뒤에 다시 해 주세요.'); end if;
  if length(c) <> 6 then return json_build_object('ok', false, 'message', '6자리 번호를 넣어 주세요.'); end if;
  for k in s - 1 .. s + 1 loop if k > o.last_step and public.ct_totp(o.secret, k) = c then hit := k; end if; end loop;
  if hit is null then
    if o.fails + 1 >= 5 then
      update public.ct_otp set fails = 0, locked_until = now() + interval '10 minutes' where email = me;
      perform public.ct_write(null, 'OTP 잠금', '번호를 5번 틀려 10분 동안 잠겼어요.');
      return json_build_object('ok', false, 'message', '5번 틀려서 10분 동안 잠갔어요.');
    end if;
    update public.ct_otp set fails = o.fails + 1 where email = me;
    return json_build_object('ok', false, 'message', case when c in (select public.ct_totp(o.secret, x) from generate_series(s - 1, s + 1) x) then '이미 쓴 번호예요. 다음 번호가 나오면 넣어 주세요.' else '번호가 맞지 않아요. 앱에 지금 보이는 번호를 넣어 주세요. (' || o.fails + 1 || '/5)' end);
  end if;
  update public.ct_otp set last_step = hit, fails = 0, locked_until = null, confirmed_at = coalesce(confirmed_at, now()) where email = me;
  if o.confirmed_at is null then perform public.ct_write(null, 'OTP 등록', ''); end if;
  delete from public.ct_unlock where until < now();
  insert into public.ct_unlock (email, sid, until) values (me, my_sid, now() + interval '8 hours') on conflict (email, sid) do update set until = excluded.until;
  return json_build_object('ok', true);
end $$;
create or replace function public.ct_otp_lock() returns void language plpgsql security definer set search_path = public as $$
begin delete from public.ct_unlock where email = public.current_email() and sid = coalesce(auth.jwt()->>'session_id', ''); end $$;

-- 등록·수정. p: {kind, partner, name, start, end, supply, no_vat, manager, memo, ver, items: [{id, label, basis, due, supply, pay_days}]}
-- 이미 체크한 회차는 금액·발행일을 바꾸거나 지울 수 없음(체크를 먼저 취소)
create or replace function public.ct_save(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare me text := public.ct_need(); o public.ct_contracts; n public.ct_contracts; rid uuid := p_id; x jsonb; i public.ct_items; k int := 0; ch text[] := '{}'; ids uuid[] := '{}';
  d date; b text; s bigint; pd int; lb text; locked boolean; rest bigint; last_id uuid; r record; oldname text; newname text;
begin
  if coalesce(p->>'kind', '') not in ('sale', 'buy') then perform public.ct_err('매출인지 매입인지 골라 주세요.'); end if;
  if btrim(coalesce(p->>'partner', '')) = '' then perform public.ct_err('거래처를 넣어 주세요.'); end if;
  if btrim(coalesce(p->>'name', '')) = '' then perform public.ct_err('계약명을 넣어 주세요.'); end if;
  if coalesce(p->>'start', '') = '' or coalesce(p->>'end', '') = '' then perform public.ct_err('개발 시작일과 종료일을 넣어 주세요.'); end if;
  if (p->>'end')::date < (p->>'start')::date then perform public.ct_err('종료일은 시작일보다 빠를 수 없어요.'); end if;
  if coalesce((p->>'supply')::bigint, 0) < 1 then perform public.ct_err('계약 금액(공급가액)을 넣어 주세요.'); end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then perform public.ct_err('발행 회차를 하나 이상 넣어 주세요.'); end if;
  if jsonb_array_length(p->'items') > 200 then perform public.ct_err('회차는 200개까지 넣을 수 있어요.'); end if;
  if coalesce(p->>'manager', '') <> '' and not exists (select 1 from public.ct_access where email = p->>'manager') then perform public.ct_err('담당자는 접근 권한이 있는 사람 중에서 골라 주세요.'); end if;

  if p_id is null then
    insert into public.ct_contracts (kind, partner, name, start_date, end_date, supply, no_vat, manager, memo, created_by)
    values (p->>'kind', btrim(p->>'partner'), btrim(p->>'name'), (p->>'start')::date, (p->>'end')::date, (p->>'supply')::bigint, coalesce((p->>'no_vat')::boolean, false), nullif(p->>'manager', ''), btrim(coalesce(p->>'memo', '')), me)
    returning * into n; rid := n.id;
  else
    select * into o from public.ct_contracts where id = p_id and deleted_at is null for update;
    if o.id is null then perform public.ct_err('계약을 찾지 못했어요.'); end if;
    if o.ver <> coalesce((p->>'ver')::int, 0) then perform public.ct_err('그 사이 다른 사람이 이 계약을 고쳤어요. 새로고침한 뒤 다시 고쳐 주세요.'); end if;
    if (o.kind <> p->>'kind' or o.no_vat <> coalesce((p->>'no_vat')::boolean, false)) and exists (select 1 from public.ct_items where contract_id = rid and (invoice_on is not null or paid_on is not null)) then
      perform public.ct_err('체크한 회차가 있어 매출·매입 구분이나 부가세 여부를 바꿀 수 없어요. 체크를 먼저 취소해 주세요.'); end if;
    update public.ct_contracts set kind = p->>'kind', partner = btrim(p->>'partner'), name = btrim(p->>'name'), start_date = (p->>'start')::date, end_date = (p->>'end')::date, supply = (p->>'supply')::bigint,
      no_vat = coalesce((p->>'no_vat')::boolean, false), manager = nullif(p->>'manager', ''), memo = btrim(coalesce(p->>'memo', '')), ver = ver + 1 where id = rid returning * into n;
    if o.kind <> n.kind then ch := ch || ('구분: ' || case n.kind when 'sale' then '매입 → 매출' else '매출 → 매입' end); end if;
    if o.partner <> n.partner then ch := ch || ('거래처: ' || o.partner || ' → ' || n.partner); end if;
    if o.name <> n.name then ch := ch || ('계약명: ' || o.name || ' → ' || n.name); end if;
    if o.start_date <> n.start_date then ch := ch || ('개발 시작일: ' || o.start_date || ' → ' || n.start_date); end if;
    if o.end_date <> n.end_date then ch := ch || ('종료일: ' || o.end_date || ' → ' || n.end_date); end if;
    if o.supply <> n.supply then ch := ch || ('공급가액: ' || public.ct_won(o.supply) || ' → ' || public.ct_won(n.supply)); end if;
    if o.no_vat <> n.no_vat then ch := ch || case when n.no_vat then '부가세 없음으로 변경'::text else '부가세 있음으로 변경' end; end if;
    if o.manager is distinct from n.manager then
      select name into oldname from public.members where email = o.manager; select name into newname from public.members where email = n.manager;
      ch := ch || ('담당자: ' || coalesce(oldname, '없음') || ' → ' || coalesce(newname, '없음')); end if;
    if o.memo <> n.memo then ch := ch || ('계약 메모: ' || case when n.memo = '' then '지움' else n.memo end); end if;
  end if;

  for x in select * from jsonb_array_elements(p->'items') loop
    k := k + 1; lb := btrim(coalesce(x->>'label', '')); b := coalesce(x->>'basis', 'date'); s := coalesce((x->>'supply')::bigint, 0); pd := coalesce((x->>'pay_days')::int, 30);
    if lb = '' then perform public.ct_err(k || '번째 회차의 이름을 넣어 주세요.'); end if;
    if b not in ('start', 'end', 'date') or (b = 'date' and coalesce(x->>'due', '') = '') then perform public.ct_err('''' || lb || '''의 발행일을 넣어 주세요.'); end if;
    if s < 1 then perform public.ct_err('''' || lb || '''의 금액을 넣어 주세요.'); end if;
    d := case b when 'start' then n.start_date when 'end' then n.end_date else (x->>'due')::date end;
    i := null;
    if coalesce(x->>'id', '') <> '' then select * into i from public.ct_items where id = (x->>'id')::uuid and contract_id = rid; if i.id is null then perform public.ct_err('회차를 찾지 못했어요. 새로고침해 주세요.'); end if; end if;
    if i.id is null then
      insert into public.ct_items (contract_id, seq, label, basis, due_date, supply, pay_days) values (rid, k, lb, b, d, s, pd) returning id into last_id; ids := ids || last_id;
      if p_id is not null then ch := ch || ('회차 추가: ' || lb || ' ' || public.ct_won(s) || ', 발행일 ' || d); end if;
    else
      ids := ids || i.id; locked := i.invoice_on is not null or i.paid_on is not null;
      if locked then
        if s <> i.supply or b <> i.basis or (b = 'date' and d <> i.due_date) then perform public.ct_err('''' || i.label || '''은(는) 이미 체크돼 있어 금액과 발행일을 바꿀 수 없어요. 체크를 먼저 취소해 주세요.'); end if;
        d := i.due_date;   -- 시작일·종료일이 바뀌어도 이미 처리한 회차는 그대로
      end if;
      update public.ct_items set seq = k, label = lb, basis = b, due_date = d, supply = s, pay_days = pd where id = i.id;
      if i.label <> lb then ch := ch || ('회차 이름: ' || i.label || ' → ' || lb); end if;
      if i.supply <> s then ch := ch || (lb || ' 금액: ' || public.ct_won(i.supply) || ' → ' || public.ct_won(s)); end if;
      if i.due_date <> d then ch := ch || (lb || ' 발행일: ' || i.due_date || ' → ' || d); end if;
      if i.pay_days <> pd then ch := ch || (lb || ' 입금 기한: 발행 후 ' || i.pay_days || '일 → ' || pd || '일'); end if;
    end if;
  end loop;
  for i in select * from public.ct_items where contract_id = rid and not (id = any (ids)) loop
    if i.invoice_on is not null or i.paid_on is not null then perform public.ct_err('''' || i.label || '''은(는) 이미 체크돼 있어 뺄 수 없어요. 체크를 먼저 취소해 주세요.'); end if;
    ch := ch || ('회차 삭제: ' || i.label || ' ' || public.ct_won(i.supply)); delete from public.ct_items where id = i.id;
  end loop;

  -- 부가세: 회차마다 10%(원 미만 버림). 회차 합이 계약 금액과 같으면 마지막 회차에서 끝전을 맞춤
  update public.ct_items set vat = case when n.no_vat then 0 else supply / 10 end where contract_id = rid and invoice_on is null and paid_on is null;
  if not n.no_vat and (select sum(supply) from public.ct_items where contract_id = rid) = n.supply then
    select n.supply / 10 - sum(vat) into rest from public.ct_items where contract_id = rid;
    if rest > 0 then update public.ct_items set vat = vat + rest where id = (select id from public.ct_items where contract_id = rid and invoice_on is null and paid_on is null order by seq desc limit 1); end if;
  end if;

  if p_id is null then
    perform public.ct_write(rid, '계약 등록', case n.kind when 'sale' then '매출' else '매입' end || ', 공급가액 ' || public.ct_won(n.supply) || ', ' || n.start_date || ' ~ ' || n.end_date || E'\n' ||
      (select string_agg(label || ' ' || public.ct_won(supply) || ', 발행일 ' || due_date, E'\n' order by seq) from public.ct_items where contract_id = rid));
  elsif cardinality(ch) > 0 then perform public.ct_write(rid, '계약 수정', array_to_string(ch, E'\n')); end if;
  return rid;
exception
  when check_violation then perform public.ct_err('글이 너무 길거나 금액이 너무 커요. 다시 확인해 주세요.'); return null;
  when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format then perform public.ct_err('날짜나 금액을 다시 확인해 주세요.'); return null;
end $$;

create or replace function public.ct_delete(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ct_need();
  if btrim(coalesce(p_reason, '')) = '' then perform public.ct_err('지우는 이유를 적어 주세요.'); end if;
  update public.ct_contracts set deleted_at = now() where id = p_id and deleted_at is null;
  if not found then perform public.ct_err('계약을 찾지 못했어요.'); end if;
  perform public.ct_write(p_id, '계약 삭제', '사유: ' || left(btrim(p_reason), 500));
end $$;

-- 체크 이름: 매출은 계산서 발행·입금, 매입은 계산서 받음·지급
create or replace function public.ct_word(p_kind text, p_what text) returns text language sql immutable as $$
  select case when p_what = 'invoice' then case when p_kind = 'sale' then '계산서 발행' else '계산서 받음' end else case when p_kind = 'sale' then '입금' else '지급' end end $$;

create or replace function public.ct_check(p_item uuid, p_what text, p_on date) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.ct_need(); i public.ct_items; c public.ct_contracts;
begin
  select * into i from public.ct_items where id = p_item for update;
  select * into c from public.ct_contracts where id = i.contract_id and deleted_at is null;
  if c.id is null or p_what not in ('invoice', 'paid') then perform public.ct_err('회차를 찾지 못했어요. 새로고침해 주세요.'); end if;
  if p_on is null then perform public.ct_err('날짜를 골라 주세요.'); end if;
  if p_on > public.ct_today() then perform public.ct_err('아직 오지 않은 날짜로는 체크할 수 없어요.'); end if;
  if p_on < date '2000-01-01' then perform public.ct_err('날짜를 다시 확인해 주세요.'); end if;
  if (p_what = 'invoice' and i.invoice_on is not null) or (p_what = 'paid' and i.paid_on is not null) then perform public.ct_err('다른 사람이 이미 체크했어요. 새로고침해 주세요.'); end if;
  if p_what = 'invoice' then update public.ct_items set invoice_on = p_on, invoice_by = me, invoice_at = now() where id = i.id;
  else update public.ct_items set paid_on = p_on, paid_by = me, paid_at = now() where id = i.id; end if;
  perform public.ct_write(c.id, public.ct_word(c.kind, p_what) || ' 체크', i.label || ' ' || public.ct_won(i.supply + i.vat) || ', 날짜 ' || p_on);
end $$;

create or replace function public.ct_uncheck(p_item uuid, p_what text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.ct_items; c public.ct_contracts; was date;
begin
  perform public.ct_need();
  select * into i from public.ct_items where id = p_item for update;
  select * into c from public.ct_contracts where id = i.contract_id and deleted_at is null;
  if c.id is null or p_what not in ('invoice', 'paid') then perform public.ct_err('회차를 찾지 못했어요. 새로고침해 주세요.'); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public.ct_err('취소하는 이유를 적어 주세요.'); end if;
  was := case p_what when 'invoice' then i.invoice_on else i.paid_on end;
  if was is null then perform public.ct_err('이미 취소돼 있어요. 새로고침해 주세요.'); end if;
  if p_what = 'invoice' then update public.ct_items set invoice_on = null, invoice_by = null, invoice_at = null where id = i.id;
  else update public.ct_items set paid_on = null, paid_by = null, paid_at = null where id = i.id; end if;
  perform public.ct_write(c.id, public.ct_word(c.kind, p_what) || ' 취소', i.label || ' (체크했던 날짜 ' || was || ')' || E'\n사유: ' || left(btrim(p_reason), 500));
end $$;

-- 계약서 날인 체크(p_on 날짜)와 취소(p_on null, 이유 필수). p_side: our 우리, their 상대방
create or replace function public.ct_sign(p_contract uuid, p_side text, p_on date, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.ct_need(); c public.ct_contracts; was date; w text := case p_side when 'our' then '우리 날인' else '상대방 날인' end;
begin
  select * into c from public.ct_contracts where id = p_contract and deleted_at is null for update;
  if c.id is null or coalesce(p_side, '') not in ('our', 'their') then perform public.ct_err('계약을 찾지 못했어요. 새로고침해 주세요.'); end if;
  was := case p_side when 'our' then c.our_sign_on else c.their_sign_on end;
  if p_on is null then
    if was is null then perform public.ct_err('이미 취소돼 있거나 날짜가 비어 있어요. 새로고침해 주세요.'); end if;
    if btrim(coalesce(p_reason, '')) = '' then perform public.ct_err('취소하는 이유를 적어 주세요.'); end if;
  else
    if was is not null then perform public.ct_err('다른 사람이 이미 체크했어요. 새로고침해 주세요.'); end if;
    if p_on > public.ct_today() then perform public.ct_err('아직 오지 않은 날짜로는 체크할 수 없어요.'); end if;
    if p_on < date '2000-01-01' then perform public.ct_err('날짜를 다시 확인해 주세요.'); end if;
  end if;
  if p_side = 'our' then update public.ct_contracts set our_sign_on = p_on, our_sign_by = case when p_on is null then null else me end where id = c.id;
  else update public.ct_contracts set their_sign_on = p_on, their_sign_by = case when p_on is null then null else me end where id = c.id; end if;
  perform public.ct_write(c.id, '계약서 ' || w || case when p_on is null then ' 취소' else ' 체크' end,
    case when p_on is null then '체크했던 날짜 ' || was || E'\n사유: ' || left(btrim(p_reason), 500) else '날짜 ' || p_on end);
end $$;

create or replace function public.ct_memo(p_item uuid, p_memo text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.ct_items; m text := btrim(coalesce(p_memo, ''));
begin
  perform public.ct_need();
  if length(m) > 1000 then perform public.ct_err('메모는 1000자까지 쓸 수 있어요.'); end if;
  select t.* into i from public.ct_items t join public.ct_contracts c on c.id = t.contract_id and c.deleted_at is null where t.id = p_item for update of t;
  if i.id is null then perform public.ct_err('회차를 찾지 못했어요. 새로고침해 주세요.'); end if;
  if i.memo = m then return; end if;
  update public.ct_items set memo = m where id = i.id;
  perform public.ct_write(i.contract_id, '메모', i.label || ': ' || case when m = '' then '지움' else m end);
end $$;

create or replace function public.ct_logs(p_contract uuid, p_before bigint default null) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ct_need();
  return (select coalesce(json_agg(json_build_object('id', l.id, 'at', l.at, 'who', l.actor_name, 'contract_id', l.contract_id, 'contract', l.contract, 'action', l.action, 'detail', l.detail) order by l.id desc), '[]'::json)
    from (select * from public.ct_log where (p_contract is null or contract_id = p_contract) and (p_before is null or id < p_before) order by id desc limit 50) l);
end $$;

-- ───── 포털 서비스 카드 ─────
-- 이 페이지를 서비스로 등록하면 볼 수 있는 사람은 늘 '접근 권한'과 같게 맞춥니다(등록 화면에서 무엇을 고르든).
create or replace function public.ct_is_url(p_url text) returns boolean language sql immutable as $$ select coalesce(p_url, '') ~* '^https?://[^/?#]+(/[^?#]*)?/contract/?([?#].*)?$' $$;
create or replace function public.ct_card() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.groups := '{}'; new.allowed_emails := (select coalesce(array_agg(email order by email), '{}') from public.ct_access); return new;
end $$;
drop trigger if exists ct_card on public.services;
create trigger ct_card before insert or update on public.services for each row when (public.ct_is_url(new.url)) execute function public.ct_card();
-- 권한이 없는 직원에게 이름만 보여 주는 '잠긴 서비스' 목록에서 이 페이지는 이름도 뺌(나머지는 schema.sql과 같음)
create or replace function public.locked_services()
returns table (id uuid, name text, groups text[], owner_name text)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.groups, coalesce(m.name, s.owner_email)
  from public.services s
  left join public.members m on m.email = s.owner_email
  where public.is_member() and s.is_public and not public.can_view(s.groups, s.allowed_emails)
    and s.url !~* '^https?://[^/?#]+(/[^?#]*)?/contract/?([?#].*)?$'
  order by s.sort, s.created_at
$$;

-- ───── 접근 권한(포털 관리자만) ─────
create or replace function public.ct_admin_access() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ct_need_admin();
  return (select coalesce(json_agg(json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role, 'on', a.email is not null, 'otp', exists (select 1 from public.ct_otp o where o.email = m.email and o.confirmed_at is not null)) order by (a.email is null), m.name), '[]'::json)
    from public.members m left join public.ct_access a on a.email = m.email where m.active);
end $$;
create or replace function public.ct_admin_set(p_email text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m public.members; changed boolean;
begin
  perform public.ct_need_admin();
  select * into m from public.members where email = p_email and active;
  if m.email is null then perform public.ct_err('포털 회원을 찾지 못했어요.'); end if;
  if p_on then insert into public.ct_access (email, added_by) values (m.email, public.current_email()) on conflict do nothing;
  else delete from public.ct_access where email = m.email; end if;
  changed := found;
  if not p_on and m.role <> 'admin' then delete from public.ct_otp where email = m.email; delete from public.ct_unlock where email = m.email; end if;
  if not changed then return; end if;
  update public.services set allowed_emails = '{}' where public.ct_is_url(url);   -- ct_card가 새 목록으로 채움
  perform public.ct_write(null, case when p_on then '접근 권한 추가' else '접근 권한 삭제' end, m.name || ' (' || m.dept || ')');
end $$;

update public.services set groups = '{}' where public.ct_is_url(url);   -- 먼저 등록해 둔 카드가 있으면 맞춤

-- 휴대폰을 바꾸거나 잃어버린 사람의 OTP를 지움. 다음에 들어올 때 새로 등록함
create or replace function public.ct_admin_otp_reset(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.members;
begin
  perform public.ct_need_admin();
  select * into m from public.members where email = p_email;
  delete from public.ct_unlock where email = p_email; delete from public.ct_otp where email = p_email;
  if not found then perform public.ct_err('등록된 OTP가 없어요.'); end if;
  perform public.ct_write(null, 'OTP 초기화', coalesce(m.name, p_email));
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'ct\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('ct_home','ct_save','ct_delete','ct_check','ct_uncheck','ct_sign','ct_memo','ct_logs','ct_admin_access','ct_admin_set','ct_admin_otp_reset','ct_otp_start','ct_otp_verify','ct_otp_lock','ct_is_url') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
