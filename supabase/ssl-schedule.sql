-- =========================================================================
-- SSL 인증서 매일 확인 예약: 매일 오전 7시(한국 시간)에 서버 함수 ssl-check의 /cron을 부릅니다.
--
-- 바꿀 것 없이 그대로 실행하면 됩니다. C1 리포트 예약(supabase/c1report-schedule.sql)을 실행할 때
-- Vault(암호화 저장소)에 넣어 둔 프로젝트 주소(c1_project_url)와 예약 키(c1_cron_secret)를 같이 씁니다.
-- 서버 함수 ssl-check도 같은 예약 키(C1_CRON_SECRET)를 받아 줍니다.
-- 여러 번 실행해도 됩니다.
--
-- 멈추기:  select cron.unschedule('ssl-check-daily');
-- 기록 보기: select status, return_message, start_time from cron.job_run_details
--            where jobid = (select jobid from cron.job where jobname = 'ssl-check-daily') order by start_time desc limit 10;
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

select cron.unschedule('ssl-check-daily') where exists (select 1 from cron.job where jobname = 'ssl-check-daily');

-- 22:00 UTC = 다음 날 오전 7시(한국 시간). x-region: 서울 지역에서 실행(해외 접속을 막는 사이트 대비, 비즈메카 메일 발송)
select cron.schedule('ssl-check-daily', '0 22 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'c1_project_url') || '/functions/v1/ssl-check/cron',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-region', 'ap-northeast-2',
      'x-ssl-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'c1_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 140000
  );
$job$);
