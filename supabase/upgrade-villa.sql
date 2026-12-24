-- =========================================================================
-- 엔투별장예약 (/villa/): 직원이 별장을 예약하고, 포털 관리자가 예약·일수·소개·안내 메일을 관리합니다.
--   · 화면은 아래 함수로만 읽고 씁니다(표에 직접 접근 불가). 함수가 포털 회원·관리자인지 직접 확인합니다.
--   · 같은 날 두 팀이 예약할 수 없습니다: villa_nights의 기본 키(별장 + 날짜)가 막습니다. 예약 막기도 같은 표를 씁니다.
--   · 안내 메일은 villa_mail에 쌓이고, 서버 함수 villa-mail이 보냅니다.
-- Supabase SQL Editor에서 실행하세요. 여러 번 실행해도 기존 데이터와 고친 문구는 그대로입니다.
-- 별장 주소, 현관 비밀번호, 사진은 이 파일에 넣지 마세요(공개 저장소). 관리자 화면에서 넣습니다.
-- =========================================================================

-- ───── 표 ─────
create table if not exists public.villas (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 60),
  tagline     text not null default '' check (length(tagline) <= 200),       -- 이름 아래 한 줄
  description text not null default '' check (length(description) <= 10000), -- 소개
  facilities  text not null default '' check (length(facilities) <= 5000),   -- 시설(한 줄에 하나)
  stay_info   text not null default '' check (length(stay_info) <= 10000),   -- 이용 안내(입·퇴실 시간, 인원 등)
  address     text not null default '' check (length(address) <= 300),
  directions  text not null default '' check (length(directions) <= 10000),  -- 찾아가는 길
  access_info text not null default '' check (length(access_info) <= 5000),  -- 출입 정보: 예약이 확정된 사람에게만
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);

-- 사진: 브라우저가 줄인 JPEG를 그대로 보관합니다(로그인한 직원에게만 보임)
create table if not exists public.villa_photos (
  id         uuid primary key default gen_random_uuid(),
  villa_id   uuid not null references public.villas(id) on delete cascade,
  image      text not null check (length(image) <= 1500000 and image ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'),
  thumb      text not null check (length(thumb) <= 200000 and thumb ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'),
  caption    text not null default '' check (length(caption) <= 100),
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists villa_photos_villa on public.villa_photos (villa_id, sort);

create table if not exists public.villa_bookings (
  id            uuid primary key default gen_random_uuid(),
  villa_id      uuid not null references public.villas(id) on delete restrict,
  email         text,                       -- 직원이면 회사 메일, 외부 손님이면 비워 둘 수 있음
  is_guest      boolean not null default false,   -- 외부 손님(관리자 대신 예약)
  name          text not null check (length(btrim(name)) between 1 and 60),   -- 예약할 때의 이름·부서를 남겨 둠(퇴사해도 기록 유지)
  dept          text not null default '',
  check_in      date not null,
  check_out     date not null,
  guests        int not null default 1 check (guests between 1 and 99),
  memo          text not null default '' check (length(memo) <= 500),
  admin_memo    text not null default '' check (length(admin_memo) <= 1000),  -- 관리자만 봄
  charge        boolean not null default true,    -- 예약 가능 일수에서 차감하는지
  status        text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at    timestamptz not null default now(),
  created_by    text not null,
  cancelled_at  timestamptz,
  cancelled_by  text,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  check (check_out > check_in and check_out - check_in <= 366)
);
create index if not exists villa_bookings_dates on public.villa_bookings (check_in desc);
create index if not exists villa_bookings_email on public.villa_bookings (email, check_in desc);

-- 예약 막기(청소, 수리, 회사 행사): 첫 밤 ~ 마지막 밤
create table if not exists public.villa_blocks (
  id         uuid primary key default gen_random_uuid(),
  villa_id   uuid not null references public.villas(id) on delete cascade,
  from_date  date not null,
  to_date    date not null,
  reason     text not null default '' check (length(reason) <= 100),
  created_at timestamptz not null default now(),
  created_by text not null,
  check (to_date >= from_date and to_date - from_date <= 366)
);

-- 차 있는 밤: 별장 하나의 하룻밤은 한 줄뿐이라 겹칠 수 없음
create table if not exists public.villa_nights (
  villa_id   uuid not null references public.villas(id) on delete cascade,
  night      date not null,
  booking_id uuid references public.villa_bookings(id) on delete cascade,
  block_id   uuid references public.villa_blocks(id) on delete cascade,
  primary key (villa_id, night),
  check ((booking_id is null) <> (block_id is null))
);
create index if not exists villa_nights_booking on public.villa_nights (booking_id);
create index if not exists villa_nights_block on public.villa_nights (block_id);

-- 해마다 기본 일수(박). 그 해 값이 없으면 가장 가까운 이전 해의 값
create table if not exists public.villa_year_default (
  year   int primary key check (year between 2020 and 2100),
  nights int not null check (nights between 0 and 366)
);
insert into public.villa_year_default (year, nights) values (2026, 5) on conflict do nothing;

-- 직원별 추가·차감(그 해만)
create table if not exists public.villa_quota (
  email      text not null,
  year       int not null check (year between 2020 and 2100),
  delta      int not null check (delta between -366 and 366),
  note       text not null default '' check (length(note) <= 200),
  updated_at timestamptz not null default now(),
  updated_by text not null,
  primary key (email, year)
);

-- 평일/휴일로 나눔: nights·delta는 평일, nights_h·delta_h는 휴일(금·토요일 밤, 공휴일 전날 밤)
-- 나누기 전에 정해 둔 기본 일수는 합이 그대로이게 처음 한 번만 나눕니다(5박 → 평일 3박, 휴일 2박).
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'villa_year_default' and column_name = 'nights_h') then
    alter table public.villa_year_default add column nights_h int not null default 0 check (nights_h between 0 and 366);
    update public.villa_year_default set nights_h = nights / 2, nights = nights - nights / 2 where true;
  end if;
end $$;
alter table public.villa_quota add column if not exists delta_h int not null default 0 check (delta_h between -366 and 366);

-- 공휴일: 달력 표시와 휴일 일수 계산에 씀. 임시공휴일은 관리자 화면(설정)에서 추가
create table if not exists public.villa_holidays (
  day  date primary key,
  name text not null check (length(btrim(name)) between 1 and 30)
);
insert into public.villa_holidays (day, name) select v.d::date, v.n from (values
  ('2026-01-01', '신정'), ('2026-02-16', '설 연휴'), ('2026-02-17', '설날'), ('2026-02-18', '설 연휴'),
  ('2026-03-01', '삼일절'), ('2026-03-02', '대체공휴일(삼일절)'), ('2026-05-01', '노동절'), ('2026-05-05', '어린이날'),
  ('2026-05-24', '부처님오신날'), ('2026-05-25', '대체공휴일(부처님오신날)'), ('2026-06-03', '지방선거일'), ('2026-06-06', '현충일'),
  ('2026-07-17', '제헌절'), ('2026-08-15', '광복절'), ('2026-08-17', '대체공휴일(광복절)'), ('2026-09-24', '추석 연휴'),
  ('2026-09-25', '추석'), ('2026-09-26', '추석 연휴'), ('2026-10-03', '개천절'), ('2026-10-05', '대체공휴일(개천절)'),
  ('2026-10-09', '한글날'), ('2026-12-25', '성탄절'), ('2027-01-01', '신정'), ('2027-02-06', '설 연휴'),
  ('2027-02-07', '설날'), ('2027-02-08', '설 연휴'), ('2027-02-09', '대체공휴일(설날)'), ('2027-03-01', '삼일절'),
  ('2027-05-01', '노동절'), ('2027-05-03', '대체공휴일(노동절)'), ('2027-05-05', '어린이날'), ('2027-05-13', '부처님오신날'),
  ('2027-06-06', '현충일'), ('2027-07-17', '제헌절'), ('2027-07-19', '대체공휴일(제헌절)'), ('2027-08-15', '광복절'),
  ('2027-08-16', '대체공휴일(광복절)'), ('2027-09-14', '추석 연휴'), ('2027-09-15', '추석'), ('2027-09-16', '추석 연휴'),
  ('2027-10-03', '개천절'), ('2027-10-04', '대체공휴일(개천절)'), ('2027-10-09', '한글날'), ('2027-10-11', '대체공휴일(한글날)'),
  ('2027-12-25', '성탄절'), ('2027-12-27', '대체공휴일(성탄절)'), ('2028-01-01', '신정'), ('2028-01-26', '설 연휴'),
  ('2028-01-27', '설날'), ('2028-01-28', '설 연휴'), ('2028-03-01', '삼일절'), ('2028-04-12', '국회의원 선거일'),
  ('2028-05-01', '노동절'), ('2028-05-02', '부처님오신날'), ('2028-05-05', '어린이날'), ('2028-06-06', '현충일'),
  ('2028-07-17', '제헌절'), ('2028-08-15', '광복절'), ('2028-10-02', '추석 연휴'), ('2028-10-03', '추석·개천절'),
  ('2028-10-04', '추석 연휴'), ('2028-10-05', '대체공휴일(추석)'), ('2028-10-09', '한글날'), ('2028-12-25', '성탄절'),
  ('2029-01-01', '신정'), ('2029-02-12', '설 연휴'), ('2029-02-13', '설날'), ('2029-02-14', '설 연휴'),
  ('2029-03-01', '삼일절'), ('2029-05-01', '노동절'), ('2029-05-05', '어린이날'), ('2029-05-07', '대체공휴일(어린이날)'),
  ('2029-05-20', '부처님오신날'), ('2029-05-21', '대체공휴일(부처님오신날)'), ('2029-06-06', '현충일'), ('2029-07-17', '제헌절'),
  ('2029-08-15', '광복절'), ('2029-09-21', '추석 연휴'), ('2029-09-22', '추석'), ('2029-09-23', '추석 연휴'),
  ('2029-09-24', '대체공휴일(추석)'), ('2029-10-03', '개천절'), ('2029-10-09', '한글날'), ('2029-12-25', '성탄절')
) v(d, n) where not exists (select 1 from public.villa_holidays);

-- 휴일 밤: 다음 날이 쉬는 날(토·일·공휴일)인 밤. 금·토요일 밤과 공휴일 전날 밤
create or replace function public.villa_is_h(p_night date) returns boolean
language sql stable security definer set search_path = public as $$
  select extract(dow from p_night) in (5, 6) or exists (select 1 from public.villa_holidays where day = p_night + 1) $$;

-- 예약할 때의 구분을 밤마다 남겨 둠(나중에 임시공휴일이 생겨도 이미 한 예약의 차감은 바뀌지 않음)
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'villa_nights' and column_name = 'is_h') then
    alter table public.villa_nights add column is_h boolean not null default false;
    update public.villa_nights set is_h = public.villa_is_h(night) where true;
  end if;
end $$;

-- 후기: 다녀온 예약 하나에 하나. 사진은 선택
create table if not exists public.villa_reviews (
  id         uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.villa_bookings(id) on delete cascade,
  villa_id   uuid not null references public.villas(id) on delete cascade,
  email      text not null,
  body       text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists villa_reviews_villa on public.villa_reviews (villa_id, created_at desc);
create table if not exists public.villa_review_photos (
  id        uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.villa_reviews(id) on delete cascade,
  image     text not null check (length(image) <= 900000 and image ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'),
  thumb     text not null check (length(thumb) <= 120000 and thumb ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'),
  sort      int not null default 0
);
create index if not exists villa_review_photos_review on public.villa_review_photos (review_id, sort);

create table if not exists public.villa_settings (
  id               int primary key default 1 check (id = 1),
  open_months      int not null default 3 check (open_months between 1 and 24),     -- 매월 1일에 다음 몇 달까지 열지
  cancel_days      int not null default 3 check (cancel_days between 0 and 60),     -- 입실 며칠 전까지 직접 취소
  cancel_notice    text not null default '취소 가능 기간이 지났어요. 취소가 필요하면 관리자에게 요청해 주세요.' check (length(cancel_notice) <= 300),
  contact          text not null default '' check (length(contact) <= 200),         -- 문의할 곳
  access_days      int not null default 3 check (access_days between 0 and 999),    -- 입실 며칠 전부터 출입 정보를 보여 줄지(999: 확정 즉시)
  remind_days      int not null default 1 check (remind_days between 1 and 14),     -- 입실 며칠 전에 안내 메일
  notify_admin     boolean not null default true                                    -- 직원이 예약·취소하면 관리자에게도 메일
);
insert into public.villa_settings (id) values (1) on conflict do nothing;

-- 안내 메일 문구
create table if not exists public.villa_templates (
  kind    text primary key check (kind in ('confirm', 'cancel', 'remind', 'access')),
  enabled boolean not null default true,
  subject text not null check (length(btrim(subject)) between 1 and 200),
  body    text not null check (length(btrim(body)) between 1 and 5000)
);
insert into public.villa_templates (kind, subject, body) values
('confirm', '[별장 예약] {입실일} 예약이 확정됐어요',
$t${이름}님, {별장} 예약이 확정됐어요.

입실: {입실일}
퇴실: {퇴실일} ({박수}박)
인원: {인원}명

[이용 안내]
{이용안내}

일정을 바꾸거나 취소하려면 입실 {취소기한}일 전까지 예약 페이지의 '내 예약'에서 취소해 주세요. 그 뒤에는 관리자에게 요청해 주세요.$t$),
('cancel', '[별장 예약] {입실일} 예약이 취소됐어요',
$t${이름}님, 아래 예약이 취소됐어요.

별장: {별장}
입실: {입실일}
퇴실: {퇴실일} ({박수}박)
취소 사유: {취소사유}

사용한 일수는 다시 돌려 드렸어요.$t$),
('remind', '[별장 예약] {입실일} 입실 안내',
$t${이름}님, 곧 {별장}에 가시는 날이에요.

입실: {입실일}
퇴실: {퇴실일} ({박수}박)

[출입 정보]
{출입정보}

[이용 안내]
{이용안내}

[찾아가는 길]
{주소}
{찾아가는길}

편안한 시간 보내세요.$t$),
('access', '[별장 예약] {별장} 출입 정보 안내',
$t${이름}님, {입실일}에 이용하실 {별장}의 출입 정보예요. 다른 사람에게 전달하지 말아 주세요.

{출입정보}

{주소}$t$)
on conflict (kind) do nothing;

-- 보낼 메일과 보낸 기록
create table if not exists public.villa_mail (
  id         bigint generated always as identity primary key,
  booking_id uuid references public.villa_bookings(id) on delete cascade,
  kind       text not null check (kind in ('confirm', 'cancel', 'remind', 'access', 'admin_new', 'admin_cancel', 'test')),
  to_email   text,          -- 비우면 포털 관리자 전원
  status     text not null default 'wait' check (status in ('wait', 'sending', 'sent', 'failed', 'skipped')),
  tries      int not null default 0,
  error      text,
  subject    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists villa_mail_wait on public.villa_mail (created_at) where status in ('wait', 'sending');
create index if not exists villa_mail_booking on public.villa_mail (booking_id);

-- ───── 권한 ─────
do $$ declare t text; begin
  foreach t in array array['villas','villa_photos','villa_bookings','villa_blocks','villa_nights','villa_year_default','villa_quota','villa_settings','villa_templates','villa_mail','villa_holidays','villa_reviews','villa_review_photos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ───── 안에서만 쓰는 함수 ─────
create or replace function public.villa_err(p text) returns void language plpgsql as $$
begin raise exception using errcode = 'P0001', message = p; end $$;

create or replace function public.villa_today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Seoul')::date $$;

-- 지금 예약할 수 있는 마지막 밤: 이번 달 + open_months번째 달의 말일
create or replace function public.villa_open_until() returns date
language sql stable security definer set search_path = public as $$
  select (date_trunc('month', public.villa_today()::timestamp) + make_interval(months => (select open_months from public.villa_settings where id = 1) + 1) - interval '1 day')::date $$;

create or replace function public.villa_need_member() returns public.members
language plpgsql stable security definer set search_path = public as $$
declare m public.members;
begin
  select * into m from public.members where email = public.current_email() and active;
  if m.email is null then perform public.villa_err('포털 회원만 들어올 수 있어요.'); end if;
  return m;
end $$;

create or replace function public.villa_need_admin() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then perform public.villa_err('포털 관리자만 할 수 있어요.'); end if;
  return public.current_email();
end $$;

drop function if exists public.villa_base(int);
drop function if exists public.villa_total(text, int);
drop function if exists public.villa_used(text, int, uuid);
drop function if exists public.villa_admin_base(int, int);
drop function if exists public.villa_admin_quota(text[], int, int, text);

create or replace function public.villa_base(p_year int, p_h boolean) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select case when p_h then nights_h else nights end from public.villa_year_default where year <= p_year order by year desc limit 1), 0) $$;

create or replace function public.villa_total(p_email text, p_year int, p_h boolean) returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, public.villa_base(p_year, p_h) + coalesce((select case when p_h then delta_h else delta end from public.villa_quota where email = p_email and year = p_year), 0)) $$;

-- 그 해에 쓴 밤 수(해를 넘기는 예약은 밤마다 그 해로 셈)
create or replace function public.villa_used(p_email text, p_year int, p_h boolean, p_except uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.villa_nights n join public.villa_bookings b on b.id = n.booking_id
   where b.email = p_email and not b.is_guest and b.charge and b.status = 'confirmed' and b.id is distinct from p_except
     and n.is_h = p_h and n.night between make_date(p_year, 1, 1) and make_date(p_year, 12, 31) $$;

create or replace function public.villa_quota_json(p_email text, p_year int) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('year', p_year, 'wd', jsonb_build_object('total', w, 'used', wu), 'hd', jsonb_build_object('total', h, 'used', hu), 'total', w + h, 'used', wu + hu)
    from (select public.villa_total(p_email, p_year, false) w, public.villa_total(p_email, p_year, true) h, public.villa_used(p_email, p_year, false) wu, public.villa_used(p_email, p_year, true) hu) x $$;

create or replace function public.villa_h_count(p_in date, p_out date) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') d where public.villa_is_h(d::date) $$;

create or replace function public.villa_check_quota(p_email text, p_in date, p_out date, p_except uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare x record; remain int;
begin
  for x in select extract(year from d)::int as y, public.villa_is_h(d::date) as h, count(*)::int as need
             from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') d group by 1, 2 order by 1, 2 loop
    remain := public.villa_total(p_email, x.y, x.h) - public.villa_used(p_email, x.y, x.h, p_except);
    if x.need > remain then
      perform public.villa_err(x.y || '년에 남은 일수가 ' || case when x.h then '휴일 ' else '평일 ' end || greatest(0, remain) || '박이라 ' || case when x.h then '휴일 ' else '평일 ' end || x.need || '박을 예약할 수 없어요.');
    end if;
  end loop;
end $$;

create or replace function public.villa_take(p_villa uuid, p_in date, p_out date, p_booking uuid, p_block uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.villa_nights (villa_id, night, booking_id, block_id, is_h)
    select p_villa, d::date, p_booking, p_block, public.villa_is_h(d::date) from generate_series(p_in::timestamp, (p_out - 1)::timestamp, interval '1 day') d;
exception when unique_violation then
  perform public.villa_err('고른 날짜에 이미 예약됐거나 막아 둔 날이 있어요. 날짜를 다시 골라 주세요.');
end $$;

create or replace function public.villa_queue(p_booking uuid, p_kind text, p_to text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_kind in ('admin_new', 'admin_cancel') then
    if not (select notify_admin from public.villa_settings where id = 1) then return; end if;
  else
    if coalesce(p_to, '') = '' then return; end if;
    if p_kind <> 'access' and not (select enabled from public.villa_templates where kind = p_kind) then return; end if;
  end if;
  insert into public.villa_mail (booking_id, kind, to_email) values (p_booking, p_kind, p_to);
end $$;

-- 출입 정보를 볼 수 있는 때인지(확정 + 기간 안 + 퇴실일까지)
create or replace function public.villa_access_ok(b public.villa_bookings) returns boolean
language sql stable security definer set search_path = public as $$
  select b.status = 'confirmed' and public.villa_today() <= b.check_out
     and (s.access_days >= 999 or b.check_in - public.villa_today() <= s.access_days) from public.villa_settings s where s.id = 1 $$;

-- 예약의 휴일 밤 수: 확정은 예약할 때 남긴 구분, 취소는 지금 기준
create or replace function public.villa_h_of(b public.villa_bookings) returns int
language sql stable security definer set search_path = public as $$
  select case when b.status = 'confirmed' then (select count(*)::int from public.villa_nights where booking_id = b.id and is_h) else public.villa_h_count(b.check_in, b.check_out) end $$;
create or replace function public.villa_review_thumbs(p_review uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', id, 'thumb', thumb) order by sort), '[]'::json) from public.villa_review_photos where review_id = p_review $$;

-- ───── 직원 ─────
create or replace function public.villa_home() returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members := public.villa_need_member(); y int := extract(year from public.villa_today())::int;
begin
  return json_build_object(
    'me', json_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'role', m.role),
    'today', public.villa_today(), 'open_until', public.villa_open_until(),
    'next_open', (date_trunc('month', public.villa_today()::timestamp) + interval '1 month')::date,
    'settings', (select json_build_object('cancel_days', cancel_days, 'cancel_notice', cancel_notice, 'contact', contact, 'access_days', access_days, 'open_months', open_months) from public.villa_settings where id = 1),
    'quota', (select json_agg(public.villa_quota_json(m.email, g) order by g)
              from generate_series(y, greatest(y, extract(year from public.villa_open_until())::int)) g),
    'holidays', (select coalesce(json_object_agg(to_char(day, 'YYYY-MM-DD'), name order by day), '{}'::json) from public.villa_holidays),
    'villas', (select coalesce(json_agg(json_build_object('id', v.id, 'name', v.name, 'tagline', v.tagline, 'description', v.description, 'facilities', v.facilities,
                  'stay_info', v.stay_info, 'address', v.address, 'directions', v.directions,
                  'photos', (select coalesce(json_agg(json_build_object('id', p.id, 'thumb', p.thumb, 'caption', p.caption) order by p.sort, p.created_at), '[]'::json) from public.villa_photos p where p.villa_id = v.id)
                ) order by v.sort, v.created_at), '[]'::json) from public.villas v where v.active));
end $$;

create or replace function public.villa_photo(p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.villa_need_member();
  return coalesce((select image from public.villa_photos where id = p_id), (select image from public.villa_review_photos where id = p_id));
end $$;

-- 달력: 차 있는 밤만. 누가 예약했는지는 알려 주지 않음
create or replace function public.villa_busy(p_villa uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members := public.villa_need_member();
begin
  return (select coalesce(json_agg(json_build_object('d', n.night, 'k', case when n.block_id is not null then 'block' when b.email = m.email and not b.is_guest then 'mine' else 'busy' end) order by n.night), '[]'::json)
    from public.villa_nights n left join public.villa_bookings b on b.id = n.booking_id
   where n.villa_id = p_villa and n.night between public.villa_today() - 1 and public.villa_open_until() + 1);
end $$;

create or replace function public.villa_book(p_villa uuid, p_in date, p_out date, p_guests int, p_memo text) returns uuid
language plpgsql security definer set search_path = public as $$
declare m public.members := public.villa_need_member(); rid uuid;
begin
  if not exists (select 1 from public.villas where id = p_villa and active) then perform public.villa_err('지금은 예약할 수 없는 별장이에요.'); end if;
  if p_in is null or p_out is null or p_out <= p_in then perform public.villa_err('입실일과 퇴실일을 골라 주세요.'); end if;
  if p_in < public.villa_today() then perform public.villa_err('지난 날짜는 예약할 수 없어요.'); end if;
  if p_out - 1 > public.villa_open_until() then perform public.villa_err('아직 예약이 열리지 않은 날짜예요. ' || to_char(public.villa_open_until(), 'FMMM"월" FMDD"일"') || '까지 예약할 수 있어요.'); end if;
  if coalesce(p_guests, 0) not between 1 and 99 then perform public.villa_err('인원을 1명 이상 넣어 주세요.'); end if;
  if length(coalesce(p_memo, '')) > 500 then perform public.villa_err('메모는 500자까지 쓸 수 있어요.'); end if;
  perform pg_advisory_xact_lock(hashtext('villa:' || m.email));   -- 두 창에서 동시에 눌러도 일수를 넘지 않게
  perform public.villa_check_quota(m.email, p_in, p_out, null);
  insert into public.villa_bookings (villa_id, email, name, dept, check_in, check_out, guests, memo, created_by)
    values (p_villa, m.email, m.name, m.dept, p_in, p_out, p_guests, btrim(coalesce(p_memo, '')), m.email) returning id into rid;
  perform public.villa_take(p_villa, p_in, p_out, rid, null);
  perform public.villa_queue(rid, 'confirm', m.email);
  perform public.villa_queue(rid, 'admin_new', null);
  return rid;
end $$;

create or replace function public.villa_my() returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members := public.villa_need_member();
begin
  return (select coalesce(json_agg(json_build_object('id', b.id, 'villa', v.name, 'address', v.address, 'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.check_out - b.check_in, 'nights_h', public.villa_h_of(b),
      'can_review', b.status = 'confirmed' and b.check_out <= public.villa_today(),
      'review', (select json_build_object('id', r.id, 'body', r.body, 'photos', public.villa_review_thumbs(r.id)) from public.villa_reviews r where r.booking_id = b.id),
      'guests', b.guests, 'memo', b.memo, 'status', b.status, 'charge', b.charge, 'by_admin', b.created_by <> m.email, 'cancel_reason', b.cancel_reason, 'cancelled_by_me', b.cancelled_by = m.email,
      'can_cancel', b.status = 'confirmed' and b.check_in > public.villa_today() and b.check_in - public.villa_today() >= s.cancel_days,
      'access_from', case when s.access_days < 999 then b.check_in - s.access_days end,
      'access_info', case when public.villa_access_ok(b) then v.access_info end) order by b.check_in desc, b.created_at desc), '[]'::json)
    from public.villa_bookings b join public.villas v on v.id = b.villa_id cross join public.villa_settings s
   where b.email = m.email and not b.is_guest);
end $$;

create or replace function public.villa_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.members := public.villa_need_member(); b public.villa_bookings; s public.villa_settings;
begin
  select * into b from public.villa_bookings where id = p_id and email = m.email and not is_guest for update;
  if b.id is null then perform public.villa_err('예약을 찾지 못했어요.'); end if;
  if b.status = 'cancelled' then perform public.villa_err('이미 취소된 예약이에요.'); end if;
  select * into s from public.villa_settings where id = 1;
  if b.check_in <= public.villa_today() or b.check_in - public.villa_today() < s.cancel_days then perform public.villa_err(s.cancel_notice); end if;
  delete from public.villa_nights where booking_id = b.id;
  update public.villa_bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = m.email, cancel_reason = '본인 취소' where id = b.id;
  update public.villa_mail set status = 'skipped', updated_at = now() where booking_id = b.id and status = 'wait' and kind in ('confirm', 'remind', 'access');
  perform public.villa_queue(b.id, 'cancel', b.email);
  perform public.villa_queue(b.id, 'admin_cancel', null);
end $$;

-- 후기: 10개씩. 모든 직원이 봄
create or replace function public.villa_reviews_of(p_villa uuid, p_skip int) returns json
language plpgsql stable security definer set search_path = public as $$
declare m public.members := public.villa_need_member();
begin
  return json_build_object('total', (select count(*) from public.villa_reviews where villa_id = p_villa),
    'rows', (select coalesce(json_agg(json_build_object('id', r.id, 'body', r.body, 'name', b.name, 'dept', b.dept, 'check_in', b.check_in, 'nights', b.check_out - b.check_in, 'mine', r.email = m.email,
        'booking_id', case when r.email = m.email then r.booking_id end, 'photos', public.villa_review_thumbs(r.id)) order by r.created_at desc, r.id), '[]'::json)
      from (select * from public.villa_reviews where villa_id = p_villa order by created_at desc, id offset greatest(0, coalesce(p_skip, 0)) limit 10) r join public.villa_bookings b on b.id = r.booking_id));
end $$;

-- 쓰기·고치기. p_keep: 남겨 둘 기존 사진, p_new: 새 사진 [{image, thumb}]
create or replace function public.villa_review_save(p_booking uuid, p_body text, p_keep uuid[], p_new jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare m public.members := public.villa_need_member(); b public.villa_bookings; rid uuid; n int; x jsonb;
begin
  select * into b from public.villa_bookings where id = p_booking and email = m.email and not is_guest for update;
  if b.id is null then perform public.villa_err('예약을 찾지 못했어요.'); end if;
  if b.status <> 'confirmed' or b.check_out > public.villa_today() then perform public.villa_err('별장을 다녀온 뒤 퇴실일부터 후기를 쓸 수 있어요.'); end if;
  if btrim(coalesce(p_body, '')) = '' then perform public.villa_err('후기 내용을 적어 주세요.'); end if;
  if length(p_body) > 2000 then perform public.villa_err('후기는 2000자까지 쓸 수 있어요.'); end if;
  insert into public.villa_reviews (booking_id, villa_id, email, body) values (b.id, b.villa_id, m.email, btrim(p_body))
    on conflict (booking_id) do update set body = excluded.body, villa_id = excluded.villa_id, updated_at = now() returning id into rid;
  delete from public.villa_review_photos where review_id = rid and not (id = any (coalesce(p_keep, '{}'::uuid[])));
  select count(*) into n from public.villa_review_photos where review_id = rid;
  if n + jsonb_array_length(coalesce(p_new, '[]'::jsonb)) > 5 then perform public.villa_err('사진은 5장까지 올릴 수 있어요.'); end if;
  for x in select * from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) loop
    insert into public.villa_review_photos (review_id, image, thumb, sort) values (rid, x->>'image', x->>'thumb', (select coalesce(max(sort), 0) + 1 from public.villa_review_photos where review_id = rid));
  end loop;
  return rid;
exception when check_violation or not_null_violation then perform public.villa_err('사진을 저장하지 못했어요. 다른 사진으로 해 보세요.'); return null;
end $$;

-- 지우기: 쓴 사람이나 관리자
create or replace function public.villa_review_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.members := public.villa_need_member();
begin
  delete from public.villa_reviews where id = p_id and (email = m.email or public.is_admin());
  if not found then perform public.villa_err('후기를 찾지 못했어요.'); end if;
end $$;

-- ───── 관리자 ─────
create or replace function public.villa_booking_json(b public.villa_bookings) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', b.id, 'villa_id', b.villa_id, 'villa', (select name from public.villas where id = b.villa_id), 'email', b.email, 'is_guest', b.is_guest, 'name', b.name, 'dept', b.dept,
    'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.check_out - b.check_in, 'nights_h', public.villa_h_of(b), 'guests', b.guests, 'memo', b.memo, 'admin_memo', b.admin_memo, 'charge', b.charge, 'status', b.status,
    'created_at', b.created_at, 'created_by', coalesce((select name from public.members where email = b.created_by), b.created_by), 'by_admin', b.is_guest or b.created_by is distinct from b.email,
    'cancelled_at', b.cancelled_at, 'cancelled_by', coalesce((select name from public.members where email = b.cancelled_by), b.cancelled_by), 'cancel_reason', b.cancel_reason,
    'mails', (select coalesce(json_agg(json_build_object('kind', q.kind, 'status', q.status, 'at', q.updated_at, 'error', q.error) order by q.id), '[]'::json) from public.villa_mail q where q.booking_id = b.id and q.kind not like 'admin%')) $$;

-- 관리 화면을 열 때: 오늘 현황, 다가오는 예약, 별장(출입 정보 포함), 설정, 문구, 실패한 메일
create or replace function public.villa_admin_home() returns json
language plpgsql stable security definer set search_path = public as $$
declare t date := public.villa_today();
begin
  perform public.villa_need_admin();
  return json_build_object('today', t, 'open_until', public.villa_open_until(),
    'upcoming', (select coalesce(json_agg(public.villa_booking_json(b) order by b.check_in), '[]'::json) from public.villa_bookings b where b.status = 'confirmed' and b.check_out >= t),
    'villas', (select coalesce(json_agg(json_build_object('id', v.id, 'name', v.name, 'tagline', v.tagline, 'description', v.description, 'facilities', v.facilities, 'stay_info', v.stay_info,
        'address', v.address, 'directions', v.directions, 'access_info', v.access_info, 'active', v.active, 'bookings', (select count(*) from public.villa_bookings b where b.villa_id = v.id),
        'photos', (select coalesce(json_agg(json_build_object('id', p.id, 'thumb', p.thumb, 'caption', p.caption) order by p.sort, p.created_at), '[]'::json) from public.villa_photos p where p.villa_id = v.id)
      ) order by v.sort, v.created_at), '[]'::json) from public.villas v),
    'members', (select coalesce(json_agg(json_build_object('email', email, 'name', name, 'dept', dept) order by name), '[]'::json) from public.members where active),
    'settings', (select row_to_json(s) from public.villa_settings s where id = 1),
    'templates', (select json_agg(row_to_json(x) order by array_position(array['confirm','remind','access','cancel'], x.kind)) from public.villa_templates x),
    'mail', (select coalesce(json_agg(json_build_object('id', q.id, 'kind', q.kind, 'to', coalesce(q.to_email, '관리자'), 'status', q.status, 'error', q.error, 'subject', q.subject, 'at', q.updated_at) order by q.id desc), '[]'::json)
             from (select * from public.villa_mail order by id desc limit 30) q),
    'mail_failed', (select count(*) from public.villa_mail where status = 'failed'));
end $$;

create or replace function public.villa_admin_month(p_villa uuid, p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  return json_build_object(
    'bookings', (select coalesce(json_agg(public.villa_booking_json(b) order by b.check_in), '[]'::json) from public.villa_bookings b
                  where b.villa_id = p_villa and b.status = 'confirmed' and b.check_in <= p_to and b.check_out >= p_from),
    'blocks', (select coalesce(json_agg(json_build_object('id', k.id, 'from', k.from_date, 'to', k.to_date, 'reason', k.reason) order by k.from_date), '[]'::json) from public.villa_blocks k
                  where k.villa_id = p_villa and k.from_date <= p_to and k.to_date >= p_from));
end $$;

-- 예약 내역 찾기: 입실일 기간, 이름·부서·메일, 상태
create or replace function public.villa_admin_list(p_from date, p_to date, p_q text, p_status text) returns json
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(btrim(coalesce(p_q, '')));
begin
  perform public.villa_need_admin();
  return (select coalesce(json_agg(public.villa_booking_json(b) order by b.check_in desc, b.created_at desc), '[]'::json) from (
    select * from public.villa_bookings x
     where (p_from is null or x.check_in >= p_from) and (p_to is null or x.check_in <= p_to)
       and (coalesce(p_status, '') = '' or x.status = p_status)
       and (q = '' or position(q in lower(x.name || ' ' || x.dept || ' ' || coalesce(x.email, ''))) > 0)
     order by x.check_in desc, x.created_at desc limit 2000) b);
end $$;

-- 대신 예약(새로)과 예약 고치기. 열린 기간, 지난 날짜 제한 없음
create or replace function public.villa_admin_save(p_id uuid, p_villa uuid, p_email text, p_name text, p_in date, p_out date, p_guests int, p_memo text, p_admin_memo text, p_charge boolean, p_mail boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text := public.villa_need_admin(); m public.members; b public.villa_bookings; em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); nm text; dp text := ''; guest boolean; rid uuid; ch boolean;
begin
  if p_in is null or p_out is null or p_out <= p_in then perform public.villa_err('퇴실일은 입실일보다 뒤여야 해요.'); end if;
  if p_out - p_in > 366 then perform public.villa_err('한 번에 366박까지 넣을 수 있어요.'); end if;
  if coalesce(p_guests, 0) not between 1 and 99 then perform public.villa_err('인원을 1~99명으로 넣어 주세요.'); end if;
  if length(coalesce(p_memo, '')) > 500 or length(coalesce(p_admin_memo, '')) > 1000 then perform public.villa_err('메모가 너무 길어요.'); end if;
  if not exists (select 1 from public.villas where id = p_villa) then perform public.villa_err('별장을 골라 주세요.'); end if;
  if p_id is not null then
    select * into b from public.villa_bookings where id = p_id for update;
    if b.id is null then perform public.villa_err('예약을 찾지 못했어요.'); end if;
    if b.status <> 'confirmed' then perform public.villa_err('취소된 예약은 고칠 수 없어요.'); end if;
    em := b.email; nm := b.name; dp := b.dept; guest := b.is_guest;   -- 예약한 사람은 바꾸지 않음
  else
    select * into m from public.members where email = em and active;
    guest := m.email is null;
    nm := case when guest then btrim(coalesce(p_name, '')) else m.name end;
    dp := case when guest then '' else m.dept end;
    if nm = '' or length(nm) > 60 then perform public.villa_err('예약할 사람을 고르거나 손님 이름을 넣어 주세요.'); end if;
    if guest and em is not null and em !~ '^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$' then perform public.villa_err('손님 메일 주소 형식이 맞지 않아요.'); end if;
  end if;
  ch := coalesce(p_charge, true) and not guest;
  if ch then
    perform pg_advisory_xact_lock(hashtext('villa:' || em));
    perform public.villa_check_quota(em, p_in, p_out, p_id);
  end if;
  if p_id is null then
    insert into public.villa_bookings (villa_id, email, is_guest, name, dept, check_in, check_out, guests, memo, admin_memo, charge, created_by)
      values (p_villa, em, guest, nm, dp, p_in, p_out, p_guests, btrim(coalesce(p_memo, '')), btrim(coalesce(p_admin_memo, '')), ch, who) returning id into rid;
  else
    rid := p_id;
    delete from public.villa_nights where booking_id = rid;
    update public.villa_bookings set villa_id = p_villa, check_in = p_in, check_out = p_out, guests = p_guests, memo = btrim(coalesce(p_memo, '')), admin_memo = btrim(coalesce(p_admin_memo, '')), charge = ch where id = rid;
    -- 입실일이 바뀌면 새 날짜 기준으로 입실 전 안내를 다시 보냄
    if b.check_in <> p_in then update public.villa_mail set status = 'skipped', updated_at = now() where booking_id = rid and kind = 'remind' and status <> 'skipped'; end if;
  end if;
  perform public.villa_take(p_villa, p_in, p_out, rid, null);
  if coalesce(p_mail, false) then perform public.villa_queue(rid, 'confirm', em); end if;
  return rid;
end $$;

create or replace function public.villa_admin_cancel(p_id uuid, p_reason text, p_mail boolean) returns void
language plpgsql security definer set search_path = public as $$
declare who text := public.villa_need_admin(); b public.villa_bookings;
begin
  select * into b from public.villa_bookings where id = p_id for update;
  if b.id is null then perform public.villa_err('예약을 찾지 못했어요.'); end if;
  if b.status = 'cancelled' then perform public.villa_err('이미 취소된 예약이에요.'); end if;
  if length(coalesce(p_reason, '')) > 500 then perform public.villa_err('사유는 500자까지 쓸 수 있어요.'); end if;
  delete from public.villa_nights where booking_id = b.id;
  update public.villa_bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = who, cancel_reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), '관리자 취소') where id = b.id;
  update public.villa_mail set status = 'skipped', updated_at = now() where booking_id = b.id and status = 'wait';
  if coalesce(p_mail, true) then perform public.villa_queue(b.id, 'cancel', b.email); end if;
end $$;

-- 출입 정보 메일을 지금 보내기
create or replace function public.villa_admin_access(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.villa_bookings;
begin
  perform public.villa_need_admin();
  select * into b from public.villa_bookings where id = p_id;
  if b.id is null or b.status <> 'confirmed' then perform public.villa_err('확정된 예약에만 보낼 수 있어요.'); end if;
  if b.email is null then perform public.villa_err('메일 주소가 없는 예약이에요.'); end if;
  if btrim((select access_info from public.villas where id = b.villa_id)) = '' then perform public.villa_err('별장 소개에서 출입 정보를 먼저 넣어 주세요.'); end if;
  perform public.villa_queue(b.id, 'access', b.email);
end $$;

create or replace function public.villa_admin_block(p_villa uuid, p_from date, p_to date, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text := public.villa_need_admin(); rid uuid;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then perform public.villa_err('막을 기간을 다시 확인해 주세요.'); end if;
  if length(coalesce(p_reason, '')) > 100 then perform public.villa_err('사유는 100자까지 쓸 수 있어요.'); end if;
  insert into public.villa_blocks (villa_id, from_date, to_date, reason, created_by) values (p_villa, p_from, p_to, btrim(coalesce(p_reason, '')), who) returning id into rid;
  perform public.villa_take(p_villa, p_from, p_to + 1, null, rid);
  return rid;
end $$;
create or replace function public.villa_admin_unblock(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin perform public.villa_need_admin(); delete from public.villa_blocks where id = p_id; end $$;

create or replace function public.villa_admin_people(p_year int) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  return json_build_object('year', p_year, 'base', public.villa_base(p_year, false), 'base_h', public.villa_base(p_year, true),
    'people', (select coalesce(json_agg(jsonb_build_object('email', m.email, 'name', m.name, 'dept', m.dept, 'delta', coalesce(q.delta, 0), 'delta_h', coalesce(q.delta_h, 0), 'note', coalesce(q.note, ''))
        || public.villa_quota_json(m.email, p_year) order by m.dept, m.name), '[]'::json)
      from public.members m left join public.villa_quota q on q.email = m.email and q.year = p_year where m.active));
end $$;
create or replace function public.villa_admin_base(p_year int, p_nights int, p_nights_h int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  if p_year is null or p_year not between 2020 and 2100 or p_nights is null or p_nights not between 0 and 366 or p_nights_h is null or p_nights_h not between 0 and 366 then perform public.villa_err('기본 일수는 0~366으로 넣어 주세요.'); end if;
  insert into public.villa_year_default (year, nights, nights_h) values (p_year, p_nights, p_nights_h) on conflict (year) do update set nights = excluded.nights, nights_h = excluded.nights_h;
end $$;
-- 여러 명에게 한꺼번에: 기본 일수에서 더하거나 뺄 값. 비운(null) 값은 그대로 둠
create or replace function public.villa_admin_quota(p_emails text[], p_year int, p_delta int, p_delta_h int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare who text := public.villa_need_admin(); n int;
begin
  if p_year is null or p_year not between 2020 and 2100 or coalesce(p_delta, 0) not between -366 and 366 or coalesce(p_delta_h, 0) not between -366 and 366 or length(coalesce(p_note, '')) > 200 then perform public.villa_err('일수를 다시 확인해 주세요.'); end if;
  insert into public.villa_quota as q (email, year, delta, delta_h, note, updated_by)
    select m.email, p_year, coalesce(p_delta, 0), coalesce(p_delta_h, 0), btrim(coalesce(p_note, '')), who from public.members m where m.email = any (p_emails)
    on conflict (email, year) do update set delta = coalesce(p_delta, q.delta), delta_h = coalesce(p_delta_h, q.delta_h), note = coalesce(btrim(p_note), q.note), updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count; return n;
end $$;
-- 공휴일 추가·이름 고치기, 이름을 비우면 삭제
create or replace function public.villa_admin_holiday(p_day date, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  if p_day is null then perform public.villa_err('날짜를 골라 주세요.'); end if;
  if length(coalesce(p_name, '')) > 30 then perform public.villa_err('이름은 30자까지 쓸 수 있어요.'); end if;
  if btrim(coalesce(p_name, '')) = '' then delete from public.villa_holidays where day = p_day;
  else insert into public.villa_holidays (day, name) values (p_day, btrim(p_name)) on conflict (day) do update set name = excluded.name; end if;
end $$;

create or replace function public.villa_admin_villa(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  perform public.villa_need_admin();
  if btrim(coalesce(p->>'name', '')) = '' or length(p->>'name') > 60 then perform public.villa_err('별장 이름을 1~60자로 넣어 주세요.'); end if;
  if p_id is null then
    insert into public.villas (name, sort) values (btrim(p->>'name'), (select coalesce(max(sort), 0) + 1 from public.villas)) returning id into rid;
  else rid := p_id; end if;
  update public.villas set name = btrim(p->>'name'), tagline = btrim(coalesce(p->>'tagline', tagline)), description = coalesce(p->>'description', description), facilities = coalesce(p->>'facilities', facilities),
    stay_info = coalesce(p->>'stay_info', stay_info), address = btrim(coalesce(p->>'address', address)), directions = coalesce(p->>'directions', directions),
    access_info = coalesce(p->>'access_info', access_info), active = coalesce((p->>'active')::boolean, active) where id = rid;
  if not found then perform public.villa_err('별장을 찾지 못했어요.'); end if;
  return rid;
exception when check_violation then perform public.villa_err('글이 너무 길어요. 줄여서 다시 저장해 주세요.'); return null;
end $$;
create or replace function public.villa_admin_villa_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  if exists (select 1 from public.villa_bookings where villa_id = p_id) then perform public.villa_err('예약 기록이 있는 별장은 지울 수 없어요. 대신 예약 받기를 꺼 주세요.'); end if;
  delete from public.villas where id = p_id;
end $$;

create or replace function public.villa_admin_photo_add(p_villa uuid, p_image text, p_thumb text) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  perform public.villa_need_admin();
  if (select count(*) from public.villa_photos where villa_id = p_villa) >= 30 then perform public.villa_err('사진은 별장마다 30장까지 올릴 수 있어요.'); end if;
  insert into public.villa_photos (villa_id, image, thumb, sort) values (p_villa, p_image, p_thumb, (select coalesce(max(sort), 0) + 1 from public.villa_photos where villa_id = p_villa)) returning id into rid;
  return rid;
exception when check_violation then perform public.villa_err('사진을 저장하지 못했어요. 다른 사진으로 해 보세요.'); return null;
end $$;
create or replace function public.villa_admin_photo_caption(p_id uuid, p_caption text) returns void
language plpgsql security definer set search_path = public as $$
begin perform public.villa_need_admin(); update public.villa_photos set caption = left(btrim(coalesce(p_caption, '')), 100) where id = p_id; end $$;
create or replace function public.villa_admin_photo_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin perform public.villa_need_admin(); delete from public.villa_photos where id = p_id; end $$;
create or replace function public.villa_admin_photo_sort(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin perform public.villa_need_admin(); update public.villa_photos set sort = array_position(p_ids, id) where id = any (p_ids); end $$;

create or replace function public.villa_admin_settings(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  update public.villa_settings set open_months = coalesce((p->>'open_months')::int, open_months), cancel_days = coalesce((p->>'cancel_days')::int, cancel_days),
    cancel_notice = coalesce(nullif(btrim(p->>'cancel_notice'), ''), cancel_notice), contact = btrim(coalesce(p->>'contact', contact)), access_days = coalesce((p->>'access_days')::int, access_days),
    remind_days = coalesce((p->>'remind_days')::int, remind_days), notify_admin = coalesce((p->>'notify_admin')::boolean, notify_admin) where id = 1;
exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform public.villa_err('숫자나 글 길이를 다시 확인해 주세요.');
end $$;
create or replace function public.villa_admin_template(p_kind text, p_enabled boolean, p_subject text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.villa_need_admin();
  if btrim(coalesce(p_subject, '')) = '' or btrim(coalesce(p_body, '')) = '' then perform public.villa_err('제목과 내용을 모두 넣어 주세요.'); end if;
  update public.villa_templates set enabled = coalesce(p_enabled, true), subject = btrim(regexp_replace(p_subject, '[[:cntrl:]]', ' ', 'g')), body = p_body where kind = p_kind;
exception when check_violation then perform public.villa_err('제목은 200자, 내용은 5000자까지 쓸 수 있어요.');
end $$;
create or replace function public.villa_admin_mail_retry() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public.villa_need_admin();
  update public.villa_mail set status = 'wait', tries = 0, error = null, updated_at = now() where status = 'failed';
  get diagnostics n = row_count; return n;
end $$;

-- ───── 함수 실행 권한: villa_로 시작하는 함수는 모두 막고, 화면이 쓰는 것만 로그인한 사람에게 ─────
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'villa\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('villa_home','villa_photo','villa_busy','villa_book','villa_my','villa_cancel','villa_reviews_of','villa_review_save','villa_review_delete') or f.proname like 'villa\_admin\_%' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- 처음 설치할 때만: 빈 별장 하나를 '예약 받기 꺼짐'으로 만들어 둠(관리자 화면에서 채운 뒤 켬)
insert into public.villas (name, active, sort) select '엔투별장', false, 1 where not exists (select 1 from public.villas);

notify pgrst, 'reload schema';
