-- 全国の催し（feed_events）への参加表明と、ひとり目の表明での events への格上げを行う SQL。
-- 何度流しても壊れない形（if not exists / create or replace）で書いてある。

begin;

-- 1. 参加表明の種別。既存の行・mode を送らない insert は 'join' になる
alter table public.event_participants
  add column if not exists mode text not null default 'join';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'event_participants_mode_check') then
    alter table public.event_participants
      add constraint event_participants_mode_check check (mode in ('join', 'watch'));
  end if;
end $$;

-- 2. 自動で格上げした行の目印（かつ二重に作らないための鍵）
alter table public.events add column if not exists feed_id text;
create unique index if not exists events_feed_id_key on public.events (feed_id) where feed_id is not null;

-- 3. 全国の催しに表明する。返すのは events.id
create or replace function public.join_feed_event(p_feed_id text, p_car_id text, p_mode text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_f      public.feed_events%rowtype;
  v_today  date := (now() at time zone 'Asia/Tokyo')::date;
  v_event  text;
  v_handle text;
  v_ms     bigint;
  v_pref   text;
  v_loc    text;
begin
  if auth.uid() is null or not (public.is_admin() or public.owns_car(p_car_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('join', 'watch') then
    raise exception 'invalid mode' using errcode = '22023';
  end if;

  -- 同じ行への同時の表明はここで順番待ちになる（あとの人は格上げ済みの行を見る）
  select * into v_f from public.feed_events where id = p_feed_id for update;
  if not found or v_f.row_type <> 'event' or v_f.start_date is null then
    raise exception 'feed event not available' using errcode = 'P0001';
  end if;
  if coalesce(v_f.end_date, v_f.start_date) < v_today then
    raise exception 'feed event already ended' using errcode = 'P0001';
  end if;
  if (p_mode = 'join' and v_f.can_enter is false) or (p_mode = 'watch' and v_f.can_watch is false) then
    raise exception 'mode not allowed for this event' using errcode = 'P0001';
  end if;

  if v_f.status = 'merged' then
    select id into v_event from public.events where id = v_f.dup_of;
    if v_event is null then
      raise exception 'feed event not available' using errcode = 'P0001';
    end if;
  elsif v_f.status = 'active' then
    select id into v_event from public.events where feed_id = p_feed_id;
    if v_event is null then
      -- id は既存の画面と同じ EVT_＋ミリ秒。同時に別の催しを格上げする人と衝突しないよう、採番だけ直列にする
      perform pg_advisory_xact_lock(hashtext('join_feed_event_new_id'));
      v_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
      while exists (select 1 from public.events where id = 'EVT_' || v_ms) loop
        v_ms := v_ms + 1;
      end loop;
      v_event := 'EVT_' || v_ms;

      -- events.prefecture は「東京」「大阪」のような短い名前だけを許す
      v_pref := case when v_f.prefecture = '北海道' then '北海道'
                     else regexp_replace(coalesce(v_f.prefecture, ''), '[都府県]$', '') end;
      if v_pref = '' or v_pref not in ('北海道','青森','岩手','宮城','秋田','山形','福島','茨城','栃木','群馬','埼玉','千葉',
          '東京','神奈川','新潟','富山','石川','福井','山梨','長野','岐阜','静岡','愛知','三重','滋賀','京都','大阪','兵庫',
          '奈良','和歌山','鳥取','島根','岡山','広島','山口','徳島','香川','愛媛','高知','福岡','佐賀','長崎','熊本','大分',
          '宮崎','鹿児島','沖縄') then
        v_pref := null;
      end if;
      -- 場所＝会場（無ければ市区町村）。一覧と個別ページは場所の文字から県を拾うので、県名が無ければ頭に足す
      v_loc := coalesce(nullif(btrim(v_f.venue), ''), nullif(btrim(v_f.city), ''));
      if v_pref is not null and (v_loc is null or position(v_pref in v_loc) = 0) then
        v_loc := btrim(coalesce(v_f.prefecture, v_pref) || ' ' || coalesce(v_loc, ''));
      end if;

      -- owner_id・owner_name：owner_id を null にする＝「管理人の投稿」（owner_id='ADMIN'）の表示にならず、
      -- 一般オーナーは owns_car(null) が偽なので編集・削除もできない。notification_sent=true＝朝の便に載せない
      insert into public.events (id, owner_id, owner_name, event_name, event_date, event_date_end, location, prefecture,
                                 fee, url, description, notification_sent, target_car_type, feed_id)
      values (v_event, null, '全国の情報', v_f.name,
              (v_f.start_date::timestamp) at time zone 'Asia/Tokyo',
              case when v_f.end_date is not null and v_f.end_date > v_f.start_date
                   then (v_f.end_date::timestamp + time '23:59') at time zone 'Asia/Tokyo' end,
              v_loc, v_pref, v_f.fee,
              coalesce(nullif(btrim(v_f.official_url), ''), nullif(btrim(v_f.source_url), '')),
              v_f.summary, true, 'both', p_feed_id);
    end if;
    update public.feed_events set status = 'merged', dup_of = v_event, updated_at = now() where id = p_feed_id;
  else
    raise exception 'feed event not available' using errcode = 'P0001';
  end if;

  -- handle_name は画面から受け取らず、既存の画面と同じく cars から引く（無ければ「オーナー」）
  select handle_name into v_handle from public.cars where document_id = p_car_id;
  insert into public.event_participants (event_id, car_id, handle_name, mode)
  values (v_event, p_car_id, coalesce(v_handle, 'オーナー'), p_mode)
  on conflict (event_id, car_id) do update set mode = excluded.mode;

  return v_event;
end;
$fn$;

revoke all on function public.join_feed_event(text, text, text) from public;
revoke all on function public.join_feed_event(text, text, text) from anon;
grant execute on function public.join_feed_event(text, text, text) to authenticated;

commit;
