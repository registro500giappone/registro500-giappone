-- car_trash_2026-12-08.sql  車の削除を「30日の猶予つき」にする／名前の残らない削除記録を残す（312 の 032_car_trash.sql を 500 へ移植）
-- 適用はローカル PC から（supabase MCP の apply_migration）。適用の前に registro500-backup の手動バックアップを1本取る（README §4）。
--
-- 決裁（2026-12-08 ユーザー・312 と同じ）：削除はオーナーの権利として残す。そのうえで
--   ① 押した瞬間に車両ページ・一覧から消える（cars の行は本当に消える＝既存の画面・読み出しは触らない）
--   ② 消える直前に、車とそれに連なる行を丸ごと private.car_trash へ写す（30日は本人が「元に戻す」で戻せる）
--   ③ 30日を過ぎたら写しを消す（purge_car_trash＝毎朝の Actions から）。写真の実体の URL は private.car_trash_files へ移し、
--      py/car_trash.py が消す（Firebase の鍵が無いあいだは「消せていない写真◯枚」を管理人へ知らせるだけ）
--   ④ private.car_deletions には名前の残らない記録だけを永久に残す（番号・型式・年式・日付・件数・理由。持ち主・名前・写真・自由記入は持たない）
--
-- 500 が 312 と違うところ：
--   ・cars を参照する外部キーは owner_notes だけ＝これまで車を消しても整備・給油・工具・ストーリー・イベントの写真などは消えずに残っていた。
--     この版からは写したうえで一緒に消す（元に戻すときに一緒に戻る）。スポット（favorite_spots・spot_schedules）と記録用のログ
--     （daily_logins・mail_former_asks）は対象外＝これまでどおり残る。
--   ・車の番号 document_id は「今ある最大＋1」で振っていた＝いちばん新しい車を消すと、次の登録が同じ番号を引き継ぎ、
--     残っていた前の車の記録がくっついた。get_next_doc_id を「一度使った番号は二度と使わない」に直す（下の 8）。
--
-- 取り消し：
--   drop trigger cars_to_trash on public.cars;
--   drop function public.delete_my_car(text, text), public.my_trash(), public.restore_my_car(text),
--                 public.purge_car_trash(), public.car_deletion_notices(), public.mark_car_deletions_notified(bigint[]),
--                 public.car_trash_files_pending(), public.mark_car_trash_files_done(bigint[]);
--   drop function private.car_to_trash(), private.car_snapshot_spec();
--   get_next_doc_id は 8 の前の定義（cars の最大＋1）へ戻す
--   （表 private.car_trash・private.car_deletions・private.car_trash_files は中身を確かめてから drop）

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- 1. 表 ------------------------------------------------------------------
create table private.car_trash (
  document_id  text primary key,
  owner_id     uuid,
  car_type     text,
  display_name text,
  deleted_at   timestamptz not null default now(),
  purge_after  timestamptz not null default now() + interval '30 days',
  snapshot     jsonb not null
);
create index car_trash_owner on private.car_trash (owner_id);
revoke all on private.car_trash from public, anon, authenticated;

-- 名前の残らない記録（永久）。document_id は番号を二度と振らないための目印にも使う
create table private.car_deletions (
  id              bigint generated always as identity primary key,
  document_id     text not null,
  car_type        text,
  model           text,                      -- model_display_c（型式の表示名。持ち主の名前は入らない）
  year            text,
  registered_at   timestamptz,
  deleted_at      timestamptz not null default now(),
  by_owner        boolean not null,          -- 本人が消したか（false＝管理人など）
  reason          text,                      -- sold / private / reregister / trouble / other（任意）
  counts          jsonb,                     -- 消えた件数（写真・整備・給油・工具・ストーリー）
  restored_at     timestamptz,               -- 元に戻した
  purged_at       timestamptz,               -- 写しを消した（30日後）
  notified_at     timestamptz                -- 管理人へ知らせた
);
create index car_deletions_doc on private.car_deletions (document_id);
revoke all on private.car_deletions from public, anon, authenticated;

-- 30日後に消す写真の実体（Firebase Storage の URL・Supabase Storage の event-member-photos のパス）
create table private.car_trash_files (
  id          bigint generated always as identity primary key,
  document_id text not null,
  kind        text not null check (kind in ('firebase', 'event_member')),
  ref         text not null,
  queued_at   timestamptz not null default now(),
  done_at     timestamptz,
  unique (kind, ref)
);
revoke all on private.car_trash_files from public, anon, authenticated;

-- 2. 写す表の一覧（並び＝戻すときの順・消すときはこの逆。$1＝document_id） --------------
create or replace function private.car_snapshot_spec()
returns table (t text, cond text)
language sql immutable set search_path = '' as $$
  values
    ('public.cars',                     'document_id = $1'),
    ('public.car_history',              'car_id = $1'),
    ('public.car_liveness',             'car_id = $1'),
    ('public.car_episodes',             'car_id = $1'),
    ('public.owner_notes',              'car_id = $1'),
    ('public.owner_articles',           'car_id = $1'),
    ('public.maint_records',            'car_id = $1'),
    ('public.maint_costs',              'record_id in (select id from public.maint_records where car_id = $1)'),
    ('public.maint_photos',             'record_id in (select id from public.maint_records where car_id = $1)'),
    ('public.maint_helpful',            'car_id = $1 or record_id in (select id from public.maint_records where car_id = $1)'),
    ('public.maint_helpful_notices',    'car_id = $1 or record_id in (select id from public.maint_records where car_id = $1)'),
    ('public.fuel_records',             'car_id = $1'),
    ('public.fuel_costs',               'record_id in (select id from public.fuel_records where car_id = $1)'),
    ('public.owner_tools',              'car_id = $1'),
    ('public.owner_tool_amazon_picks',  'tool_id in (select id from public.owner_tools where car_id = $1)'),
    ('public.owner_tool_users',         'car_id = $1 or tool_id in (select id from public.owner_tools where car_id = $1)'),
    ('public.owner_tool_helpful',       'car_id = $1 or tool_id in (select id from public.owner_tools where car_id = $1)'),
    ('public.owner_tool_metoo_notices', 'car_id = $1 or tool_id in (select id from public.owner_tools where car_id = $1)'),
    ('public.equipment_records',        'vehicle_id = $1'),
    ('public.equipment_entries',        'record_id in (select id from public.equipment_records where vehicle_id = $1)'),
    ('public.equipment_custom_items',   'record_id in (select id from public.equipment_records where vehicle_id = $1)'),
    ('public.equipment_category_status','record_id in (select id from public.equipment_records where vehicle_id = $1)'),
    ('public.equipment_entry_history',  'record_id in (select id from public.equipment_records where vehicle_id = $1)'),
    ('public.equipment_experiences',    'record_id in (select id from public.equipment_records where vehicle_id = $1)'),
    ('public.event_participants',       'car_id = $1'),
    ('public.event_report_photos',      'car_id = $1'),
    ('public.event_community_photos',   'car_id = $1'),
    ('public.event_member_photos',      'car_id = $1'),
    ('public.event_member_videos',      'car_id = $1'),
    ('public.event_messages',           'car_id = $1'),
    ('public.event_report_overrides',   'car_id = $1'),
    ('public.event_video_access',       'car_id = $1'),
    ('public.user_relations',           'target_car_id = $1')
$$;
revoke execute on function private.car_snapshot_spec() from public, anon, authenticated;

-- 3. 消える直前に写し、連なる行も消す（cars の before delete・だれが消しても通る） ---------
create or replace function private.car_to_trash()
returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare
  snap jsonb := '{}'::jsonb;
  s record;
  v jsonb;
  why text := nullif(current_setting('r500.delete_reason', true), '');
begin
  for s in select * from private.car_snapshot_spec() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from %s x where %s', s.t, s.cond) into v using old.document_id;
    snap := snap || jsonb_build_object(s.t, v);
  end loop;

  insert into private.car_trash (document_id, owner_id, car_type, display_name, snapshot)
  values (old.document_id, old.owner_user_id, old.car_type, coalesce(nullif(old.model_display_c, ''), 'FIAT ' || coalesce(old.car_type, '500')), snap)
  on conflict (document_id) do update set snapshot = excluded.snapshot, owner_id = excluded.owner_id,
    deleted_at = now(), purge_after = now() + interval '30 days';

  insert into private.car_deletions (document_id, car_type, model, year, registered_at, by_owner, reason, counts)
  values (old.document_id, old.car_type, old.model_display_c, old.year, old.created_at,
          (select auth.uid()) is not distinct from old.owner_user_id,
          case when why in ('sold', 'private', 'reregister', 'trouble', 'other') then why end,
          jsonb_build_object(
            'photos',   (select count(*) from unnest(array[old.photo_main, old.photo_front, old.photo_side, old.photo_rear,
                                                          old.photo_engine, old.photo_interior, old.photo_steering_cluster]) p where coalesce(p, '') <> ''),
            'maint',    jsonb_array_length(snap -> 'public.maint_records'),
            'fuel',     jsonb_array_length(snap -> 'public.fuel_records'),
            'tools',    jsonb_array_length(snap -> 'public.owner_tools'),
            'episodes', jsonb_array_length(snap -> 'public.car_episodes')));

  -- 連なる行を消す（外部キーが無いので、ここで消さないと残る）。孫から先に＝並びの逆
  for s in select x.t, x.cond from private.car_snapshot_spec() with ordinality as x(t, cond, i)
            where x.t <> 'public.cars' order by x.i desc loop
    execute format('delete from %s where %s', s.t, s.cond) using old.document_id;
  end loop;
  return old;
end $fn$;
revoke execute on function private.car_to_trash() from public, anon, authenticated;

create trigger cars_to_trash before delete on public.cars
  for each row execute function private.car_to_trash();

-- 4. 本人が消す（理由つき・RLS の cars_delete_policy がそのまま効く＝持ち主だけ） ------------
create or replace function public.delete_my_car(p_doc text, p_reason text default null)
returns text
language plpgsql security invoker set search_path = '' as $fn$
declare d text;
begin
  perform set_config('r500.delete_reason', coalesce(left(p_reason, 20), ''), true);
  delete from public.cars where document_id = p_doc and owner_user_id = (select auth.uid()) returning document_id into d;
  return d;
end $fn$;
revoke execute on function public.delete_my_car(text, text) from public, anon;
grant execute on function public.delete_my_car(text, text) to authenticated;

-- 5. 自分の「最近削除した車」 ---------------------------------------------------
create or replace function public.my_trash()
returns table (document_id text, car_type text, display_name text, deleted_at timestamptz, purge_after timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.document_id, t.car_type, t.display_name, t.deleted_at, t.purge_after
    from private.car_trash t
   where t.owner_id = (select auth.uid()) and t.purge_after > now()
   order by t.deleted_at desc
$$;
revoke execute on function public.my_trash() from public, anon;
grant execute on function public.my_trash() to authenticated;

-- 6. 本人が元に戻す（写しをそのまま戻す＝トリガーは止めて、id・作成日を変えない） ------------
create or replace function public.restore_my_car(p_doc text)
returns text
language plpgsql security definer set search_path = '' as $fn$
declare
  tr private.car_trash;
  s record;
  r record;
begin
  select * into tr from private.car_trash
   where document_id = p_doc and owner_id = (select auth.uid()) and purge_after > now()
   for update;
  if not found then raise exception 'trash not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.cars c where c.document_id = p_doc) then raise exception 'already restored' using errcode = '23505'; end if;

  -- 戻す間だけ各表の自前のトリガーを止める（登録の歩みが増える・番号が振り直される・作成日が書き換わる、を防ぐ）。
  -- 312 の実測で session_replication_role は authenticated から呼ぶと権限で弾かれた＝表の持ち主（定義者）として disable trigger user。
  -- 外部キーの検査は止めない（並びの順に入れるので通る）。途中で失敗すれば全部巻き戻る。
  for s in select * from private.car_snapshot_spec() loop
    execute format('alter table %s disable trigger user', s.t);
  end loop;
  -- 1行ずつ入れる：30日のあいだに相手側が消えた行（終わって消えたイベントの参加・消えた他人の記録への「参考になった」など）は
  -- 外部キーで弾かれるので、その行だけ飛ばす（車そのものと自分の記録は必ず戻る＝親から順に入れるため）
  for s in select * from private.car_snapshot_spec() loop
    for r in select value from jsonb_array_elements(coalesce(tr.snapshot -> s.t, '[]'::jsonb)) loop
      begin
        execute format('insert into %s overriding system value select * from jsonb_populate_record(null::%s, $1) on conflict do nothing', s.t, s.t)
          using r.value;
      exception when foreign_key_violation then
        if s.t = 'public.cars' then raise; end if;
      end;
    end loop;
  end loop;
  for s in select * from private.car_snapshot_spec() loop
    execute format('alter table %s enable trigger user', s.t);
  end loop;

  delete from private.car_trash where document_id = p_doc;
  -- 戻したことも翌朝に管理人へ知らせる（notified_at を空に戻す）
  update private.car_deletions set restored_at = now(), notified_at = null
   where document_id = p_doc and restored_at is null and purged_at is null;
  return p_doc;
end $fn$;
revoke execute on function public.restore_my_car(text) from public, anon;
grant execute on function public.restore_my_car(text) to authenticated;

-- 7. 毎朝（Actions・秘密キー）：30日を過ぎた写しを消し、写真の実体を「消す待ち」へ ------------
create or replace function public.purge_car_trash()
returns integer
language plpgsql security definer set search_path = '' as $fn$
declare n integer;
begin
  with d as (delete from private.car_trash where purge_after <= now() returning document_id, snapshot),
  f as (
    insert into private.car_trash_files (document_id, kind, ref)
    select d.document_id, 'firebase', m[1]
      from d, regexp_matches(d.snapshot::text, '(https://firebasestorage\.googleapis\.com/[^"\\\s]+)', 'g') m
    union
    select d.document_id, 'event_member', p ->> 'path'
      from d, jsonb_array_elements(coalesce(d.snapshot -> 'public.event_member_photos', '[]'::jsonb)) p
     where coalesce(p ->> 'path', '') <> ''
    on conflict (kind, ref) do nothing
    returning 1)
  update private.car_deletions c set purged_at = now()
    from d where c.document_id = d.document_id and c.purged_at is null and c.restored_at is null;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke execute on function public.purge_car_trash() from public, anon, authenticated;
grant execute on function public.purge_car_trash() to service_role;

-- まだ消していない写真の実体。今も生きている行から参照されている URL は除く（同じ写真を別の場所で使っている場合に消さない）
create or replace function public.car_trash_files_pending()
returns table (id bigint, document_id text, kind text, ref text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.document_id, f.kind, f.ref from private.car_trash_files f
   where f.done_at is null
     and not (f.kind = 'firebase' and (
           exists (select 1 from public.cars c where f.ref in (c.photo_main, c.photo_front, c.photo_side, c.photo_rear, c.photo_engine, c.photo_interior, c.photo_steering_cluster))
        or exists (select 1 from public.car_episodes e where e.cover_url = f.ref or strpos(e.photo_urls::text, f.ref) > 0 or strpos(e.blocks::text, f.ref) > 0)
        or exists (select 1 from public.owner_tools t where t.photo_url = f.ref)
        or exists (select 1 from public.maint_photos p where f.ref in (p.url, p.thumb_url))
        or exists (select 1 from public.event_report_photos p where p.photo_url = f.ref)
        or exists (select 1 from public.event_community_photos p where p.photo_url = f.ref)))
     and not (f.kind = 'event_member' and exists (select 1 from public.event_member_photos p where p.path = f.ref))
   order by f.id
$$;
revoke execute on function public.car_trash_files_pending() from public, anon, authenticated;
grant execute on function public.car_trash_files_pending() to service_role;

create or replace function public.mark_car_trash_files_done(p_ids bigint[])
returns integer
language sql security definer set search_path = '' as $$
  with u as (update private.car_trash_files set done_at = now() where id = any(p_ids) and done_at is null returning 1)
  select count(*)::integer from u
$$;
revoke execute on function public.mark_car_trash_files_done(bigint[]) from public, anon, authenticated;
grant execute on function public.mark_car_trash_files_done(bigint[]) to service_role;

-- 毎朝：管理人への知らせ（まだ知らせていない削除・戻し） ------------------------------
create or replace function public.car_deletion_notices()
returns table (id bigint, document_id text, car_type text, model text, year text, registered_at timestamptz,
               deleted_at timestamptz, by_owner boolean, reason text, counts jsonb, restored_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, d.document_id, d.car_type, d.model, d.year, d.registered_at, d.deleted_at, d.by_owner, d.reason, d.counts, d.restored_at
    from private.car_deletions d where d.notified_at is null order by d.deleted_at
$$;
revoke execute on function public.car_deletion_notices() from public, anon, authenticated;
grant execute on function public.car_deletion_notices() to service_role;

create or replace function public.mark_car_deletions_notified(p_ids bigint[])
returns integer
language sql security definer set search_path = '' as $$
  with u as (update private.car_deletions set notified_at = now() where id = any(p_ids) and notified_at is null returning 1)
  select count(*)::integer from u
$$;
revoke execute on function public.mark_car_deletions_notified(bigint[]) from public, anon, authenticated;
grant execute on function public.mark_car_deletions_notified(bigint[]) to service_role;

-- 8. 番号を二度と使わない：今ある車・削除の記録・写し・歩みのうちの最大＋1 ------------------
--    （歩み car_history には、この版より前に消えた車の 'registered' の行が残っている）
create or replace function public.get_next_doc_id()
returns text
language plpgsql security definer set search_path = '' as $fn$
declare next_num integer;
begin
  select coalesce(max(substring(x from 5)::integer), 0) + 1 into next_num
    from (select document_id as x from public.cars
          union all select document_id from private.car_deletions
          union all select document_id from private.car_trash
          union all select car_id from public.car_history) u
   where x ~ '^DOC_[0-9]+$';
  return 'DOC_' || next_num;
end $fn$;
