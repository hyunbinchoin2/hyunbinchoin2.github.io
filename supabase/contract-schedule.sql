-- =========================================================================
-- 계약·계산서 알림 메일 예약 작업. 바꿀 것 없이 그대로 실행하면 됩니다(여러 번 실행해도 됨).
--   평일 오전 8시 30분(한국 시간)에 발행·입금이 다가오거나 늦은 건을 담당자에게 보냅니다.
-- C1 리포트 예약 때 Vault에 넣어 둔 프로젝트 주소와 예약 키를 같이 씁니다.
-- 멈추기: select cron.unschedule('contract-mail-daily');
-- =========================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'c1_project_url') or not exists (select 1 from vault.secrets where name = 'c1_cron_secret') then
    raise exception 'C1 리포트 예약 설정(supabase/c1report-schedule.sql)을 먼저 실행하세요.';
  end if;
end $$;
select cron.unschedule(jobname) from cron.job where jobname = 'contract-mail-daily';
select cron.schedule('contract-mail-daily', '30 23 * * 0-4', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'c1_project_url') || '/functions/v1/contract-mail/daily',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-region', 'ap-northeast-2',
      'x-contract-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'c1_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 140000);
$job$);
