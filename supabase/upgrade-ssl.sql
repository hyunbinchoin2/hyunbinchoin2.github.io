-- =========================================================================
-- SSL 인증서 관리 (/ssl/): 저축은행·자사 도메인의 인증서 만료일을 매일 확인하고 연장을 챙깁니다.
--   · 포털 관리자만 봅니다. 화면은 아래 함수로만 읽고 쓰고, 함수가 관리자인지 직접 확인합니다.
--   · 사람이 넣는 것은 고객사와 도메인뿐이고, 인증서 정보는 서버 함수 ssl-check가 매일 읽어 채웁니다.
--   · 개인키·인증서 파일은 어디에도 저장하지 않습니다.
-- Supabase SQL Editor에서 실행하세요. 여러 번 실행해도 기존 데이터는 그대로입니다.
-- 고객사·도메인 목록은 이 파일에 넣지 마세요(공개 저장소). 화면에서 등록합니다.
-- =========================================================================

-- 고객사(저축은행, 엔투소프트)
create table if not exists public.ssl_customers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 60),
  kind       text not null default 'client' check (kind in ('client', 'own')),   -- client 고객사, own 자사
  created_at timestamptz not null default now()
);
create unique index if not exists ssl_customers_name on public.ssl_customers (lower(btrim(name)));

-- 도메인 한 줄 = 확인 대상 하나(포트 443 고정)
create table if not exists public.ssl_domains (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.ssl_customers(id) on delete restrict,
  host         text not null check (length(host) <= 253 and host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  memo         text not null default '' check (length(memo) <= 2000),
  -- 자동 확인이 마지막으로 읽은 인증서
  expires_at   timestamptz,
  issued_at    timestamptz,
  issuer       text,
  subject      text,
  sans         text[],
  serial       text,
  fingerprint  text,
  cert_kind    text,      -- single 단일, wildcard 와일드카드, multi 멀티도메인
  trust        text,      -- ok, expired, name, chain, untrusted, self
  checked_at   timestamptz,
  check_ok     boolean,   -- 접속해서 인증서를 읽었는지
  check_error  text,
  fail_streak  int not null default 0,   -- 매일 확인에서 연속으로 접속에 실패한 날 수
  -- 연장 진행: '' 없음, progress 진행 중, install 설치 대기 (새 인증서가 읽히면 자동으로 '')
  renew_stage      text not null default '' check (renew_stage in ('', 'progress', 'install')),
  renew_note       text not null default '' check (length(renew_note) <= 2000),
  renew_updated_at timestamptz,
  renew_by         text,
  created_at   timestamptz not null default now(),
  created_by   text
);
create unique index if not exists ssl_domains_host on public.ssl_domains (host);
create index if not exists ssl_domains_customer on public.ssl_domains (customer_id);

-- 확인 기록(매일 + 지금 확인). 400일 지난 것은 자동 확인이 지웁니다.
create table if not exists public.ssl_checks (
  id         bigint generated always as identity primary key,
  domain_id  uuid not null references public.ssl_domains(id) on delete cascade,
  checked_at timestamptz not null default now(),
  ok         boolean not null,
  trust      text,
  expires_at timestamptz,
  issuer     text,
  serial     text,
  error      text,
  via        text not null default 'cron'   -- cron 매일, manual 지금 확인
);
create index if not exists ssl_checks_domain on public.ssl_checks (domain_id, checked_at desc);

-- 연장 이력: 자동 확인이 새 인증서(일련번호가 바뀌고 만료일이 늦어짐)를 읽으면 한 줄
create table if not exists public.ssl_renewals (
  id          bigint generated always as identity primary key,
  domain_id   uuid not null references public.ssl_domains(id) on delete cascade,
  detected_at timestamptz not null default now(),
  old_expires timestamptz,
  new_expires timestamptz,
  old_serial  text,
  new_serial  text,
  handled_by  text,        -- 연장을 진행 중으로 둔 사람(있으면)
  note        text not null default '' check (length(note) <= 2000)
);
create index if not exists ssl_renewals_domain on public.ssl_renewals (domain_id, detected_at desc);
create index if not exists ssl_renewals_old_serial on public.ssl_renewals (old_serial);

-- 보낸 알림 메일(같은 날 같은 종류는 한 번만)
create table if not exists public.ssl_mail_log (
  id         bigint generated always as identity primary key,
  day        date not null,
  kind       text not null check (kind in ('daily', 'weekly', 'test')),
  sent_at    timestamptz not null default now(),
  ok         boolean not null,
  recipients int not null default 0,
  detail     text
);
create unique index if not exists ssl_mail_log_once on public.ssl_mail_log (day, kind) where kind in ('daily', 'weekly') and ok;

-- 변경 기록(사람이 등록·수정·삭제한 것)
create table if not exists public.ssl_audit (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  actor  text not null,
  action text not null,
  target text not null,
  detail jsonb
);
create index if not exists ssl_audit_at on public.ssl_audit (at desc);

-- ───── 자동으로 채우는 값과 변경 기록 ─────
create or replace function public.ssl_domains_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.host := lower(btrim(new.host));
    if public.current_email() <> '' then new.created_by := public.current_email(); end if;
    return new;
  end if;
  new.host := lower(btrim(new.host));
  -- 도메인을 바꾸면 이전 도메인의 인증서 정보는 비웁니다(다음 확인에서 새로 읽음)
  if new.host is distinct from old.host then
    new.expires_at := null; new.issued_at := null; new.issuer := null; new.subject := null; new.sans := null;
    new.serial := null; new.fingerprint := null; new.cert_kind := null; new.trust := null;
    new.checked_at := null; new.check_ok := null; new.check_error := null; new.fail_streak := 0;
  end if;
  if new.renew_stage is distinct from old.renew_stage or new.renew_note is distinct from old.renew_note then
    new.renew_updated_at := now();
    if public.current_email() <> '' then new.renew_by := public.current_email(); end if;
  end if;
  return new;
end $$;
drop trigger if exists ssl_domains_touch on public.ssl_domains;
create trigger ssl_domains_touch before insert or update on public.ssl_domains
  for each row execute function public.ssl_domains_touch();

create or replace function public.ssl_audit_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := public.current_email(); act text; tgt text; det jsonb;
begin
  if who = '' then return coalesce(new, old); end if;   -- 자동 확인(서버 함수)이 바꾼 것은 남기지 않음
  act := case tg_op when 'INSERT' then '등록' when 'UPDATE' then '수정' else '삭제' end;
  if tg_table_name = 'ssl_domains' then
    tgt := '도메인 ' || coalesce(new.host, old.host);
    if tg_op = 'UPDATE' then
      det := jsonb_strip_nulls(jsonb_build_object(
        'host', case when new.host is distinct from old.host then jsonb_build_array(old.host, new.host) end,
        'customer', case when new.customer_id is distinct from old.customer_id then jsonb_build_array(
            (select name from public.ssl_customers where id = old.customer_id), (select name from public.ssl_customers where id = new.customer_id)) end,
        'memo', case when new.memo is distinct from old.memo then to_jsonb(true) end,
        'renew_stage', case when new.renew_stage is distinct from old.renew_stage then jsonb_build_array(old.renew_stage, new.renew_stage) end,
        'renew_note', case when new.renew_note is distinct from old.renew_note then to_jsonb(true) end));
      if det = '{}'::jsonb then return new; end if;
    end if;
  else
    tgt := '고객사 ' || coalesce(new.name, old.name);
    if tg_op = 'UPDATE' then
      det := jsonb_strip_nulls(jsonb_build_object(
        'name', case when new.name is distinct from old.name then jsonb_build_array(old.name, new.name) end,
        'kind', case when new.kind is distinct from old.kind then jsonb_build_array(old.kind, new.kind) end));
      if det = '{}'::jsonb then return new; end if;
    end if;
  end if;
  insert into public.ssl_audit (actor, action, target, detail) values (who, act, tgt, det);
  return coalesce(new, old);
end $$;
drop trigger if exists ssl_domains_audit on public.ssl_domains;
create trigger ssl_domains_audit after insert or update or delete on public.ssl_domains
  for each row execute function public.ssl_audit_log();
drop trigger if exists ssl_customers_audit on public.ssl_customers;
create trigger ssl_customers_audit after insert or update or delete on public.ssl_customers
  for each row execute function public.ssl_audit_log();

-- ───── 권한: 화면은 아래 함수로만 읽고 씁니다(표에 직접 접근 불가). 함수 안에서 포털 관리자인지 확인 ─────
alter table public.ssl_customers enable row level security;
alter table public.ssl_domains   enable row level security;
alter table public.ssl_checks    enable row level security;
alter table public.ssl_renewals  enable row level security;
alter table public.ssl_mail_log  enable row level security;
alter table public.ssl_audit     enable row level security;
revoke all on public.ssl_customers, public.ssl_domains, public.ssl_checks, public.ssl_renewals, public.ssl_mail_log, public.ssl_audit from anon, authenticated;
drop policy if exists ssl_customers_admin on public.ssl_customers;
drop policy if exists ssl_domains_admin on public.ssl_domains;
drop policy if exists ssl_checks_admin on public.ssl_checks;
drop policy if exists ssl_renewals_admin on public.ssl_renewals;
drop policy if exists ssl_mail_log_admin on public.ssl_mail_log;
drop policy if exists ssl_audit_admin on public.ssl_audit;

create or replace function public.ssl_need_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception using errcode = 'P0001', message = '포털 회원만 들어올 수 있어요.'; end if;
  if not public.is_admin() then raise exception using errcode = 'P0001', message = 'SSL 인증서 관리는 포털 관리자만 볼 수 있어요.'; end if;
end $$;

-- 화면이 처음 부르는 함수: 관리자가 아니면 안내
create or replace function public.ssl_me() returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members;
begin
  select * into m from public.members where email = public.current_email() and active;
  if m.email is null then raise exception using errcode = 'P0001', message = '포털 회원만 들어올 수 있어요.'; end if;
  if m.role <> 'admin' then raise exception using errcode = 'P0001', message = 'SSL 인증서 관리는 포털 관리자만 볼 수 있어요.'; end if;
  return json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role);
end $$;

-- 화면 전체 데이터: 고객사, 도메인(마지막 인증서 정보 포함), 연장 이력, 최근 변경 기록
create or replace function public.ssl_data() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  return json_build_object(
    'server_now', now(),
    'customers', (select coalesce(json_agg(json_build_object('id', c.id, 'name', c.name, 'kind', c.kind,
                    'domains', (select count(*) from public.ssl_domains d where d.customer_id = c.id)) order by c.kind desc, c.name), '[]'::json)
                  from public.ssl_customers c),
    'domains', (select coalesce(json_agg(json_build_object(
                    'id', d.id, 'host', d.host, 'memo', d.memo, 'customer_id', d.customer_id, 'customer', c.name, 'customer_kind', c.kind,
                    'expires_at', d.expires_at, 'issued_at', d.issued_at, 'issuer', d.issuer, 'subject', d.subject, 'sans', d.sans,
                    'serial', d.serial, 'fingerprint', d.fingerprint, 'cert_kind', d.cert_kind, 'trust', d.trust,
                    'checked_at', d.checked_at, 'check_ok', d.check_ok, 'check_error', d.check_error, 'fail_streak', d.fail_streak,
                    'renew_stage', d.renew_stage, 'renew_note', d.renew_note, 'renew_updated_at', d.renew_updated_at,
                    'renew_by', (select m.name from public.members m where m.email = d.renew_by),
                    'created_at', d.created_at) order by d.expires_at nulls first, d.host), '[]'::json)
                from public.ssl_domains d join public.ssl_customers c on c.id = d.customer_id),
    'renewals', (select coalesce(json_agg(json_build_object('id', r.id, 'domain_id', r.domain_id, 'detected_at', r.detected_at,
                    'old_expires', r.old_expires, 'new_expires', r.new_expires, 'old_serial', r.old_serial, 'new_serial', r.new_serial,
                    'handled_by', (select m.name from public.members m where m.email = r.handled_by), 'note', r.note) order by r.detected_at desc), '[]'::json)
                 from (select * from public.ssl_renewals order by detected_at desc limit 300) r),
    'audit', (select coalesce(json_agg(json_build_object('at', a.at, 'actor', coalesce((select m.name from public.members m where m.email = a.actor), a.actor),
                    'action', a.action, 'target', a.target) order by a.at desc), '[]'::json)
              from (select * from public.ssl_audit order by at desc limit 50) a),
    'mail', (select coalesce(json_agg(json_build_object('day', l.day, 'kind', l.kind, 'sent_at', l.sent_at, 'ok', l.ok, 'recipients', l.recipients, 'detail', l.detail) order by l.sent_at desc), '[]'::json)
             from (select * from public.ssl_mail_log order by sent_at desc limit 10) l));
end $$;

-- 도메인 하나의 최근 확인 기록 30개
create or replace function public.ssl_checks_of(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  return (select coalesce(json_agg(json_build_object('checked_at', k.checked_at, 'ok', k.ok, 'trust', k.trust, 'expires_at', k.expires_at,
            'issuer', k.issuer, 'serial', k.serial, 'error', k.error, 'via', k.via) order by k.checked_at desc), '[]'::json)
          from (select * from public.ssl_checks where domain_id = p_id order by checked_at desc limit 30) k);
end $$;

-- 고객사 저장(p_id가 없으면 새로)
create or replace function public.ssl_customer_save(p_id uuid, p_name text, p_kind text) returns uuid
language plpgsql security definer set search_path = public as $$
declare nm text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')); k text := coalesce(nullif(p_kind, ''), 'client'); rid uuid;
begin
  perform public.ssl_need_admin();
  if nm = '' or length(nm) > 60 then raise exception using errcode = 'P0001', message = '고객사 이름을 1~60자로 넣어 주세요.'; end if;
  if k not in ('client', 'own') then raise exception using errcode = 'P0001', message = '구분이 올바르지 않아요.'; end if;
  if exists (select 1 from public.ssl_customers where lower(btrim(name)) = lower(nm) and id is distinct from p_id) then
    raise exception using errcode = 'P0001', message = '같은 이름의 고객사가 이미 있어요.';
  end if;
  if p_id is null then
    insert into public.ssl_customers (name, kind) values (nm, k) returning id into rid;
  else
    update public.ssl_customers set name = nm, kind = k where id = p_id returning id into rid;
    if rid is null then raise exception using errcode = 'P0001', message = '고객사를 찾지 못했어요.'; end if;
  end if;
  return rid;
end $$;

create or replace function public.ssl_customer_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  if exists (select 1 from public.ssl_domains where customer_id = p_id) then
    raise exception using errcode = 'P0001', message = '도메인이 남아 있는 고객사는 지울 수 없어요. 도메인을 먼저 옮기거나 지워 주세요.';
  end if;
  delete from public.ssl_customers where id = p_id;
end $$;

-- 도메인 저장: https://, 경로, 포트를 떼고 소문자로
create or replace function public.ssl_domain_save(p_id uuid, p_customer uuid, p_host text, p_memo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare h text; rid uuid;
begin
  perform public.ssl_need_admin();
  h := lower(btrim(coalesce(p_host, '')));
  h := regexp_replace(h, '^[a-z][a-z0-9+.-]*://', '');
  h := regexp_replace(h, '[/?#].*$', '');
  h := regexp_replace(h, ':\d+$', '');
  h := regexp_replace(h, '\.$', '');
  if h = '' or length(h) > 253 or h !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' then
    raise exception using errcode = 'P0001', message = '도메인 형식이 아니에요. 예: www.example.co.kr';
  end if;
  if not exists (select 1 from public.ssl_customers where id = p_customer) then
    raise exception using errcode = 'P0001', message = '고객사를 골라 주세요.';
  end if;
  if exists (select 1 from public.ssl_domains where host = h and id is distinct from p_id) then
    raise exception using errcode = 'P0001', message = '이미 등록된 도메인이에요.';
  end if;
  if length(coalesce(p_memo, '')) > 2000 then raise exception using errcode = 'P0001', message = '메모는 2000자까지 쓸 수 있어요.'; end if;
  if p_id is null then
    insert into public.ssl_domains (customer_id, host, memo) values (p_customer, h, coalesce(p_memo, '')) returning id into rid;
  else
    update public.ssl_domains set customer_id = p_customer, host = h, memo = coalesce(p_memo, '') where id = p_id returning id into rid;
    if rid is null then raise exception using errcode = 'P0001', message = '도메인을 찾지 못했어요.'; end if;
  end if;
  return rid;
end $$;

create or replace function public.ssl_domain_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  delete from public.ssl_domains where id = p_id;
end $$;

-- 연장 단계: '' 없음, progress 진행 중, install 설치 대기
create or replace function public.ssl_renew_set(p_id uuid, p_stage text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  if coalesce(p_stage, '') not in ('', 'progress', 'install') then raise exception using errcode = 'P0001', message = '연장 단계가 올바르지 않아요.'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception using errcode = 'P0001', message = '메모는 2000자까지 쓸 수 있어요.'; end if;
  update public.ssl_domains set renew_stage = coalesce(p_stage, ''), renew_note = coalesce(p_note, '') where id = p_id;
  if not found then raise exception using errcode = 'P0001', message = '도메인을 찾지 못했어요.'; end if;
end $$;

create or replace function public.ssl_renewal_note(p_id bigint, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.ssl_need_admin();
  if length(coalesce(p_note, '')) > 2000 then raise exception using errcode = 'P0001', message = '메모는 2000자까지 쓸 수 있어요.'; end if;
  update public.ssl_renewals set note = coalesce(p_note, '') where id = p_id;
end $$;

-- 포털 첫 화면 알림용: 관리자에게만 숫자를 돌려줌(아니면 null)
create or replace function public.ssl_attention() returns json
language sql stable security definer set search_path = public as $$
  select case when not public.is_admin() then null else json_build_object(
    'expired', count(*) filter (where d.expires_at is not null and d.expires_at <= now()),
    'soon',    count(*) filter (where d.expires_at > now() and d.expires_at <= now() + interval '7 days'),
    'problem', count(*) filter (where d.fail_streak >= 2 or d.trust in ('name', 'chain', 'untrusted', 'self')),
    'total',   count(*)) end
  from public.ssl_domains d
$$;

revoke all on function public.ssl_domains_touch(), public.ssl_audit_log(), public.ssl_need_admin() from public, anon, authenticated;
revoke all on function public.ssl_me(), public.ssl_attention(), public.ssl_data(), public.ssl_checks_of(uuid), public.ssl_customer_save(uuid, text, text),
  public.ssl_customer_delete(uuid), public.ssl_domain_save(uuid, uuid, text, text), public.ssl_domain_delete(uuid),
  public.ssl_renew_set(uuid, text, text), public.ssl_renewal_note(bigint, text) from public, anon;
grant execute on function public.ssl_me(), public.ssl_attention(), public.ssl_data(), public.ssl_checks_of(uuid), public.ssl_customer_save(uuid, text, text),
  public.ssl_customer_delete(uuid), public.ssl_domain_save(uuid, uuid, text, text), public.ssl_domain_delete(uuid),
  public.ssl_renew_set(uuid, text, text), public.ssl_renewal_note(bigint, text) to authenticated;
