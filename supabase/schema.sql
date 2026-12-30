-- =========================================================================
-- 엔투소프트 통합 포털 DB 설정 (Supabase)
-- Supabase 대시보드 > SQL Editor에 이 파일 전체를 붙여 넣고 Run 하세요.
-- 여러 번 실행해도 됩니다. 초기 데이터는 이미 있으면 건너뜁니다.
-- =========================================================================

-- 1. 테이블 ------------------------------------------------------------------

-- 관리자가 발급한 계정. 메일 주소가 아이디입니다.
create table if not exists public.members (
  email      text primary key check (email = lower(email) and email like '%_@_%'),
  name       text not null check (char_length(name) between 1 and 30),
  dept       text not null,
  role       text not null check (role in ('admin', 'maker', 'member')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- 포털에 올라가는 서비스
create table if not exists public.services (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 1 and 60),
  description    text not null default '' check (char_length(description) <= 200),
  url            text not null unique check (url ~* '^https?://'),
  icon           text not null default '' check (char_length(icon) <= 300000),
  category       text not null default '업무',
  groups         text[] not null default '{all}',   -- 볼 수 있는 부서. 'all'이면 전체 직원
  allowed_emails text[] not null default '{}',      -- 권한 요청을 승인받아 개별로 허용된 직원
  owner_email    text not null,
  is_public      boolean not null default true,     -- false면 포털에서 숨김
  sort           int not null default 0,
  created_at     timestamptz not null default now()
);

-- 권한 요청
create table if not exists public.access_requests (
  id         uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete cascade,
  email      text not null,
  created_at timestamptz not null default now(),
  unique (service_id, email)
);

-- 즐겨찾기
create table if not exists public.favorites (
  email      text not null,
  service_id uuid not null references public.services(id) on delete cascade,
  primary key (email, service_id)
);

-- 2. 권한 확인용 함수 --------------------------------------------------------

create or replace function public.current_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.members where email = public.current_email() and active
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'maker'), false)
$$;

-- 지금 로그인한 직원이 이 권한 설정의 서비스를 볼 수 있는가
create or replace function public.can_view(p_groups text[], p_allowed text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.members m
    where m.email = public.current_email() and m.active
      and (m.role = 'admin' or 'all' = any(p_groups) or m.dept = any(p_groups) or m.email = any(p_allowed))
  )
$$;

-- 권한이 없어 잠긴 서비스 (주소는 내려주지 않고 이름과 대상 부서만)
create or replace function public.locked_services()
returns table (id uuid, name text, groups text[], owner_name text)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.groups, coalesce(m.name, s.owner_email)
  from public.services s
  left join public.members m on m.email = s.owner_email
  where public.is_member() and s.is_public and not public.can_view(s.groups, s.allowed_emails)
    and s.url !~* '^https?://[^/?#]+(/[^?#]*)?/contract/?([?#].*)?$'   -- 계약·계산서 관리는 이름도 숨김(upgrade-contract.sql)
  order by s.sort, s.created_at
$$;

-- 3. 행 단위 보안 (RLS) -------------------------------------------------------

alter table public.members         enable row level security;
alter table public.services        enable row level security;
alter table public.access_requests enable row level security;
alter table public.favorites       enable row level security;

-- members: 발급된 직원은 직원 목록을 볼 수 있고, 관리자만 발급·수정·삭제합니다.
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
  using (public.is_member());
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated
  with check (public.is_admin());
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete to authenticated
  using (public.is_admin());

-- services: 권한 있는 공개 서비스만 보입니다. 관리자는 전부, 담당자는 자기 서비스도 봅니다.
drop policy if exists services_select on public.services;
create policy services_select on public.services for select to authenticated
  using (
    public.is_admin()
    or (public.is_manager() and owner_email = public.current_email())
    or (is_public and public.can_view(groups, allowed_emails))
  );
drop policy if exists services_insert on public.services;
create policy services_insert on public.services for insert to authenticated
  with check (public.is_admin() or (public.is_manager() and owner_email = public.current_email()));
drop policy if exists services_update on public.services;
create policy services_update on public.services for update to authenticated
  using (public.is_admin() or (public.is_manager() and owner_email = public.current_email()))
  with check (public.is_admin() or (public.is_manager() and owner_email = public.current_email()));
drop policy if exists services_delete on public.services;
create policy services_delete on public.services for delete to authenticated
  using (public.is_admin() or (public.is_manager() and owner_email = public.current_email()));

-- access_requests: 본인 요청, 그리고 그 서비스의 담당자와 관리자가 봅니다.
drop policy if exists requests_select on public.access_requests;
create policy requests_select on public.access_requests for select to authenticated
  using (
    email = public.current_email()
    or public.is_admin()
    or exists (select 1 from public.services s where s.id = service_id and s.owner_email = public.current_email() and public.is_manager())
  );
drop policy if exists requests_insert on public.access_requests;
create policy requests_insert on public.access_requests for insert to authenticated
  with check (public.is_member() and email = public.current_email());
drop policy if exists requests_delete on public.access_requests;
create policy requests_delete on public.access_requests for delete to authenticated
  using (
    email = public.current_email()
    or public.is_admin()
    or exists (select 1 from public.services s where s.id = service_id and s.owner_email = public.current_email() and public.is_manager())
  );

-- favorites: 본인 것만
drop policy if exists favorites_all on public.favorites;
create policy favorites_all on public.favorites for all to authenticated
  using (public.is_member() and email = public.current_email())
  with check (public.is_member() and email = public.current_email());

-- 4. 안전장치 -----------------------------------------------------------------

-- 관리자가 발급하지 않은 메일로는 가입(첫 인증)이 되지 않습니다.
create or replace function public.only_issued_accounts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.members m where m.email = lower(new.email) and m.active) then
    raise exception '발급되지 않은 계정입니다: %', new.email;
  end if;
  return new;
end
$$;
drop trigger if exists only_issued_accounts on auth.users;
create trigger only_issued_accounts before insert on auth.users
  for each row execute function public.only_issued_accounts();

-- 관리자는 항상 한 명 이상 남아 있어야 합니다.
create or replace function public.keep_one_admin() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.members where role = 'admin' and active) then
    raise exception '관리자가 최소 한 명은 있어야 합니다';
  end if;
  return null;
end
$$;
drop trigger if exists keep_one_admin on public.members;
create trigger keep_one_admin after update or delete on public.members
  for each statement execute function public.keep_one_admin();

-- 5. 초기 데이터 ---------------------------------------------------------------

insert into public.members (email, name, dept, role)
values ('hbchoi@n2soft.co.kr', '포털 관리자', '경영지원', 'admin')
on conflict (email) do nothing;

insert into public.services (name, url, icon, category, groups, owner_email, sort)
values
  ('EOS',  'https://eos.n2soft.co.kr',  'i:layers', '업무', '{all}', 'hbchoi@n2soft.co.kr', 1),
  ('뉴스', 'https://news.n2soft.co.kr', 'i:news',   '업무', '{all}', 'hbchoi@n2soft.co.kr', 2)
on conflict (url) do nothing;

-- 6. 부서 ---------------------------------------------------------------------

-- 부서 목록. 관리 콘솔 > 부서에서 추가·이름 변경·삭제합니다.
create table if not exists public.departments (
  name       text primary key check (char_length(btrim(name)) between 1 and 30),
  sort       int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.departments enable row level security;

drop policy if exists departments_select on public.departments;
create policy departments_select on public.departments for select to authenticated
  using (public.is_member());
drop policy if exists departments_insert on public.departments;
create policy departments_insert on public.departments for insert to authenticated
  with check (public.is_admin());
drop policy if exists departments_update on public.departments;
create policy departments_update on public.departments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists departments_delete on public.departments;
create policy departments_delete on public.departments for delete to authenticated
  using (public.is_admin());

-- 부서 이름 바꾸기: 직원의 부서와 서비스 접근 권한도 함께 바꿉니다.
create or replace function public.rename_department(p_old text, p_new text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 부서를 바꿀 수 있습니다';
  end if;
  p_new := btrim(coalesce(p_new, ''));
  if p_new = '' or char_length(p_new) > 30 then
    raise exception '부서 이름은 1~30자로 입력하세요';
  end if;
  if p_new = 'all' then
    raise exception '쓸 수 없는 부서 이름입니다';
  end if;
  if p_old = p_new then
    return;
  end if;
  if not exists (select 1 from public.departments where name = p_old) then
    raise exception '없는 부서입니다: %', p_old;
  end if;
  if exists (select 1 from public.departments where name = p_new) then
    raise exception '이미 있는 부서입니다: %', p_new;
  end if;
  update public.departments set name = p_new where name = p_old;
  update public.members set dept = p_new where dept = p_old;
  update public.services set groups = array_replace(groups, p_old, p_new) where p_old = any(groups);
end
$$;

-- 부서 지우기: 소속 직원이 있으면 막고, 서비스 접근 권한에서는 빼 줍니다.
create or replace function public.delete_department(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception '관리자만 부서를 지울 수 있습니다';
  end if;
  if exists (select 1 from public.members where dept = p_name) then
    raise exception '소속 직원이 있는 부서는 지울 수 없습니다. 먼저 직원의 부서를 옮기세요';
  end if;
  update public.services set groups = array_remove(groups, p_name) where p_name = any(groups);
  delete from public.departments where name = p_name;
end
$$;

-- 처음 부서 목록 (이미 있으면 건너뜀) + 이미 발급한 계정에 쓰인 부서
insert into public.departments (name, sort) values
  ('경영지원', 1), ('개발', 2), ('영업', 3), ('기획', 4)
on conflict (name) do nothing;

insert into public.departments (name, sort)
select distinct m.dept, 100 from public.members m
on conflict (name) do nothing;

-- 7. 서비스별 로그인 방식 (SSO) -------------------------------------------------

-- login_type
--   own  : 서비스에 따로 로그인 (기본값)
--   sso  : 포털 계정으로 자동 로그인 (1회용 티켓, 서비스 쪽 연동 필요)
--   none : 로그인이 필요 없는 페이지
alter table public.services add column if not exists login_type text not null default 'own';
alter table public.services drop constraint if exists services_login_type_check;
alter table public.services add constraint services_login_type_check
  check (login_type in ('own', 'sso', 'none'));

-- SSO 대상 이름(영문 소문자). 티켓의 대상(aud)과 서버 함수 비밀 키 이름(SSO_SECRET_대상)에 쓰입니다. 예: eos
alter table public.services add column if not exists sso_audience text not null default '';
alter table public.services drop constraint if exists services_sso_audience_check;
alter table public.services add constraint services_sso_audience_check
  check (sso_audience ~ '^[a-z0-9_-]{0,30}$' and (login_type <> 'sso' or sso_audience <> ''));

-- ---- N2 픽: 직원들이 공유하는 유익한 웹사이트 (upgrade-pick.sql과 같음) ----

create table if not exists public.links (
  id          uuid primary key default gen_random_uuid(),
  url         text not null,
  title       text not null,
  description text not null default '',
  category    text not null default '',
  icon        text not null default '',
  created_by  text not null default public.current_email(),
  created_at  timestamptz not null default now()
);
alter table public.links drop constraint if exists links_url_check;
alter table public.links add constraint links_url_check check (url ~ '^https?://' and length(url) <= 2000);
alter table public.links drop constraint if exists links_title_check;
alter table public.links add constraint links_title_check check (length(btrim(title)) between 1 and 80);
alter table public.links drop constraint if exists links_text_check;
alter table public.links add constraint links_text_check check (length(description) <= 200 and length(category) <= 20);
alter table public.links drop constraint if exists links_icon_check;
alter table public.links add constraint links_icon_check check (icon = '' or (icon ~ '^https://' and length(icon) <= 500));
-- 같은 사이트를 두 번 공유하지 않도록 (대소문자 무시)
create unique index if not exists links_url_key on public.links (lower(url));

create table if not exists public.link_likes (
  link_id    uuid not null references public.links(id) on delete cascade,
  email      text not null default public.current_email(),
  created_at timestamptz not null default now(),
  primary key (link_id, email)
);

alter table public.links      enable row level security;
alter table public.link_likes enable row level security;

drop policy if exists links_select on public.links;
create policy links_select on public.links for select to authenticated
  using (public.is_member());
drop policy if exists links_insert on public.links;
create policy links_insert on public.links for insert to authenticated
  with check (public.is_member() and created_by = public.current_email());
drop policy if exists links_update on public.links;
create policy links_update on public.links for update to authenticated
  using (public.is_member() and (created_by = public.current_email() or public.is_admin()))
  with check (public.is_member() and (created_by = public.current_email() or public.is_admin()));
drop policy if exists links_delete on public.links;
create policy links_delete on public.links for delete to authenticated
  using (public.is_member() and (created_by = public.current_email() or public.is_admin()));

drop policy if exists link_likes_select on public.link_likes;
create policy link_likes_select on public.link_likes for select to authenticated
  using (public.is_member());
drop policy if exists link_likes_insert on public.link_likes;
create policy link_likes_insert on public.link_likes for insert to authenticated
  with check (public.is_member() and email = public.current_email());
drop policy if exists link_likes_delete on public.link_likes;
create policy link_likes_delete on public.link_likes for delete to authenticated
  using (public.is_member() and email = public.current_email());

-- API가 새 표를 바로 알아보도록 스키마 캐시를 새로 읽게 합니다.
notify pgrst, 'reload schema';

-- ---- 큐피드 운영 통계 (/qupid/): upgrade-qupid.sql과 같음 ----
-- 지금 로그인한 직원이 포털 안의 페이지(예: 'qupid' → …/qupid/)를 열 수 있는가
-- 관리자가 등록한 서비스만 인정합니다. 담당자(maker)가 같은 주소로 서비스를 따로 등록해도 권한이 생기지 않습니다.
create or replace function public.can_open_page(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_path ~ '^[a-z0-9-]{1,40}$' and (
    public.is_admin() or exists (
      select 1
      from public.services s
      join public.members o on o.email = s.owner_email and o.role = 'admin' and o.active
      where s.is_public
        and s.url ~* ('^https?://[^/?#]+(/[^?#]*)?/' || p_path || '/?([?#].*)?$')
        and public.can_view(s.groups, s.allowed_emails)
    )
  )
$$;
revoke all on function public.can_open_page(text) from public, anon;
grant execute on function public.can_open_page(text) to authenticated;

-- 매달 올리는 통계 (한 줄 = 한 번 올린 데이터 파일). 가장 최근에 올린 것이 화면에 보입니다.
create table if not exists public.qupid_stats (
  id           bigint generated always as identity primary key,
  data         jsonb not null,
  basis_month  text not null check (basis_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  uploaded_by  text not null default public.current_email(),
  uploaded_at  timestamptz not null default now(),
  constraint qupid_stats_shape check (
    jsonb_typeof(data -> 'months') = 'array' and jsonb_typeof(data -> 'clients') = 'array'
    and jsonb_typeof(data -> 'm') = 'array' and jsonb_typeof(data -> 'cov') = 'object')
);

alter table public.qupid_stats enable row level security;
revoke all on public.qupid_stats from anon;

drop policy if exists qupid_stats_select on public.qupid_stats;
create policy qupid_stats_select on public.qupid_stats for select to authenticated
  using (public.can_open_page('qupid'));
drop policy if exists qupid_stats_insert on public.qupid_stats;
create policy qupid_stats_insert on public.qupid_stats for insert to authenticated
  with check (public.is_admin() and uploaded_by = public.current_email());
drop policy if exists qupid_stats_delete on public.qupid_stats;
create policy qupid_stats_delete on public.qupid_stats for delete to authenticated
  using (public.is_admin());

notify pgrst, 'reload schema';
