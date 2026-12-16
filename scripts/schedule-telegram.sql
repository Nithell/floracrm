-- Create the telegram_worker_key and telegram_worker_url values in Supabase Vault before running.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if (select count(*) from vault.decrypted_secrets where name in ('telegram_worker_key', 'telegram_worker_url')) <> 2 then
    raise exception 'Set telegram_worker_key and telegram_worker_url in Vault before scheduling';
  end if;
end;
$$;

select cron.schedule('floracrm-telegram', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_worker_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-telegram-worker-key', (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_worker_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$job$);
