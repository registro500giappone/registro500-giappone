-- S4-5: /api/fuel-read から秘密キーを外す（2026-12-10）
-- 車の確認（管理人は代理入力で車が無くても通す）→ロック→直近24時間の回数を数える→1行足す、を1つの関数で。
-- 本人のトークン（公開キー）で rpc/fuel_read_take を呼ぶ。戻り値＝'ok'／'limit'／'no_car'／'no_auth'。
-- 手本＝312 の fuel_read_take（advisory lock で同時押しの隙間を塞ぐ）。管理人の判定は functions/_lib/sb.js の ADMIN_EMAIL と同じ。
create or replace function public.fuel_read_take() returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  em  text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if uid is null then return 'no_auth'; end if;
  if em <> 'registro500giappone@gmail.com'
     and not exists (select 1 from cars c
                     where c.owner_user_id = uid or (em <> '' and lower(c.owner_email) = em)) then
    return 'no_car';
  end if;
  perform pg_advisory_xact_lock(hashtext('fuel_read:' || uid));
  if (select count(*) from fuel_read_log l
      where l.user_id = uid and l.created_at > now() - interval '24 hours') >= 20 then
    return 'limit';
  end if;
  insert into fuel_read_log (user_id) values (uid);
  return 'ok';
end $$;
revoke all on function public.fuel_read_take() from public, anon;
grant execute on function public.fuel_read_take() to authenticated;
