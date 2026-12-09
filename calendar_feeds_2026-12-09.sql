-- calendar_feeds_2026-12-09.sql  カレンダー購読（本人専用の ICS URL）の札の表と、本人の操作の関数（段5）
-- 適用はローカル PC から（supabase MCP の apply_migration）。⚠️このファイルは書いただけで未適用。
--
-- 決裁（2026-11-24・12-09）：希望者だけ、本人専用の購読 URL（https://registro500giappone.com/cal/<札>.ics）をオンにできる。
--   中身は本人が参加表明した催し（join・watch 両方）だけ。表明を外す・購読をやめれば次の取得で消える。
--   札＝暗号論的乱数 24 バイトを base64url（32 文字）。持ち主ごとに1行。
-- 表は anon・authenticated から読めない。本人の操作は下の4つの関数だけ（security definer・auth.uid() で本人を決める）。
-- /cal/<札>.ics の Function は公開キーで calendar_feed_events(札) を呼ぶだけ（秘密キーは使わない）。札を知っている人にだけ、
-- ICS に要る列（催し名・日時・場所・参加か見学か）が返る。メール・本名・ハンドルネームは返さない。last_fetched_at の更新も関数の中。
--
-- 取り消し：
--   drop function if exists public.calendar_feed_events(text);
--   drop function if exists public.calendar_feed_get(), public.calendar_feed_enable(),
--                           public.calendar_feed_rotate(), public.calendar_feed_disable();
--   drop table if exists public.calendar_feeds;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists public.calendar_feeds (
  token           text primary key,
  owner_user_id   uuid not null unique references auth.users(id) on delete cascade,
  created_at      timestamptz not null default now(),
  last_fetched_at timestamptz
);
alter table public.calendar_feeds enable row level security;       -- ポリシーは作らない（service_role だけが読める）
revoke all on public.calendar_feeds from public, anon, authenticated;

-- 札を作る（24 バイト → base64 は 32 文字・= の詰め物は付かない → 記号だけ URL 用に置き換える）
create or replace function private.calendar_feed_new_token()
returns text
language sql
volatile
set search_path = extensions, pg_temp
as $fn$
  select translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_')
$fn$;
revoke all on function private.calendar_feed_new_token() from public, anon, authenticated;

-- 自分の札（無ければ null）
create or replace function public.calendar_feed_get()
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
declare v_uid uuid := auth.uid(); v_token text;
begin
  if v_uid is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select token into v_token from public.calendar_feeds where owner_user_id = v_uid;
  return v_token;
end;
$fn$;

-- 札を作る（あればそのまま返す）。車を登録している人だけ
create or replace function public.calendar_feed_enable()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_uid uuid := auth.uid(); v_token text;
begin
  if v_uid is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select token into v_token from public.calendar_feeds where owner_user_id = v_uid;
  if v_token is not null then return v_token; end if;
  if not exists (select 1 from public.cars c where c.owner_user_id = v_uid) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.calendar_feeds (token, owner_user_id)
  values (private.calendar_feed_new_token(), v_uid)
  on conflict (owner_user_id) do nothing;
  select token into v_token from public.calendar_feeds where owner_user_id = v_uid;
  return v_token;
end;
$fn$;

-- 札を作り直す（古い URL は使えなくなる）。購読していなければ何もせず null
create or replace function public.calendar_feed_rotate()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_uid uuid := auth.uid(); v_token text;
begin
  if v_uid is null then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.calendar_feeds
     set token = private.calendar_feed_new_token(), created_at = now(), last_fetched_at = null
   where owner_user_id = v_uid
   returning token into v_token;
  return v_token;
end;
$fn$;

-- 購読をやめる（札を消す＝その URL は 404 になる）
create or replace function public.calendar_feed_disable()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.calendar_feeds where owner_user_id = v_uid;
end;
$fn$;

revoke all on function public.calendar_feed_get(), public.calendar_feed_enable(),
                       public.calendar_feed_rotate(), public.calendar_feed_disable() from public, anon;
grant execute on function public.calendar_feed_get(), public.calendar_feed_enable(),
                          public.calendar_feed_rotate(), public.calendar_feed_disable() to authenticated;

-- /cal/<札>.ics 用。札から本人の参加表明した催しを返す（札を知っていることが鍵＝anon にも execute）。
-- 返り値 { found: 札があるか, events: [{ id, name, start（timestamptz）, end, location, joins（参加＝true・見に行くだけ＝false）}] }。
-- 削除の猶予中の車は cars から消えているので入らない。期間＝今日（JST）の 60 日前から先。last_fetched_at は 1 時間以上たっていれば更新。
create or replace function public.calendar_feed_events(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_uid  uuid;
  v_last timestamptz;
  v_cut  date := (now() at time zone 'Asia/Tokyo')::date - 60;
  v_ev   jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{16,64}$' then
    return jsonb_build_object('found', false, 'events', '[]'::jsonb);
  end if;
  select owner_user_id, last_fetched_at into v_uid, v_last from public.calendar_feeds where token = p_token;
  if not found then
    return jsonb_build_object('found', false, 'events', '[]'::jsonb);
  end if;
  if v_last is null or v_last < now() - interval '1 hour' then
    update public.calendar_feeds set last_fetched_at = now() where token = p_token;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.event_name, 'start', x.event_date, 'end', x.event_date_end,
                                               'location', x.location, 'joins', x.joins) order by x.event_date, x.id), '[]'::jsonb)
    into v_ev
    from (
      select e.id, e.event_name, e.event_date, e.event_date_end, e.location, bool_or(p.mode <> 'watch') as joins
        from public.events e
        join public.event_participants p on p.event_id = e.id
        join public.cars c on c.document_id = p.car_id and c.owner_user_id = v_uid
       where e.event_date is not null
         and (coalesce(e.event_date_end, e.event_date) at time zone 'Asia/Tokyo')::date >= v_cut
       group by e.id, e.event_name, e.event_date, e.event_date_end, e.location
    ) x;
  return jsonb_build_object('found', true, 'events', v_ev);
end;
$fn$;
revoke all on function public.calendar_feed_events(text) from public;
grant execute on function public.calendar_feed_events(text) to anon, authenticated;
