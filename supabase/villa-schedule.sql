-- =========================================================================
-- 엔투별장예약 메일 예약 작업. 바꿀 것 없이 그대로 실행하면 됩니다(여러 번 실행해도 됨).
--   villa-mail-daily : 매일 오전 9시(한국 시간)에 입실 전 안내 메일을 보냅니다.
--   villa-mail-flush : 5분마다, 아직 못 보낸 메일이 있을 때만 서버 함수를 부릅니다(화면을 바로 닫은 경우 대비).
-- C1 리포트 예약 때 Vault(암호화 저장소)에 넣어 둔 프로젝트 주소와 예약 키를 같이 씁니다.
-- 멈추기:  select cron.unschedule('villa-mail-daily'); select cron.unschedule('villa-mail-flush');
-- =========================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'c1_project_url')
     or not exists (select 1 from vault.secrets where name = 'c1_cron_secret') then
    raise exception 'C1 리포트 예약 설정(supabase/c1report-schedule.sql)을 먼저 실행하세요. 그때 넣은 프로젝트 주소와 예약 키를 같이 씁니다.';
  end if;
end $$;

select cron.unschedule(jobname) from cron.job where jobname in ('villa-mail-daily', 'villa-mail-flush');

select cron.schedule('villa-mail-daily', '0 0 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'c1_project_url') || '/functions/v1/villa-mail/daily',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-region', 'ap-northeast-2',
      'x-villa-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'c1_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 140000);
$job$);

select cron.schedule('villa-mail-flush', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'c1_project_url') || '/functions/v1/villa-mail/flush-cron',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-region', 'ap-northeast-2',
      'x-villa-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'c1_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 140000)
  where exists (select 1 from public.villa_mail where (status = 'wait' and created_at < now() - interval '1 minute') or (status = 'sending' and updated_at < now() - interval '10 minutes'));
$job$);
