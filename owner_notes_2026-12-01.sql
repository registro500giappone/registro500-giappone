-- 管理人からオーナーへのひとこと — 2026-12-01
--   管理人が、ある車の持ち主にだけ、サイトの中で伝える。メール・朝の便・プッシュは使わない。
--   出す場所＝ログイン中のトップ（index.html）と自分の車のページ（detail.html）の上（owner-notes.js）。「わかりました」で消える（seen_at）。
--   書くのは管理人だけ（ローカル PC から SQL で insert）。本人は読む・既読にするだけ。他の人には見えない。
--   ⚠️ 適用はユーザーの了解後にローカル PC から。適用したら `python py/dump_schema.py`（database_schema.sql を更新）。

create table if not exists public.owner_notes (
  id          bigint generated always as identity primary key,
  car_id      text not null references public.cars(document_id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 1000),
  link        text check (link is null or (link like '/%' and link not like '//%' and char_length(link) <= 300)),
  created_at  timestamptz not null default now(),
  seen_at     timestamptz
);

-- 未読だけを引くための部分 index
create index if not exists owner_notes_unseen_idx on public.owner_notes (car_id) where seen_at is null;

alter table public.owner_notes enable row level security;
revoke all on public.owner_notes from anon, authenticated;
grant select on public.owner_notes to authenticated;

-- 読めるのはその車の持ち主だけ（auth.uid() IS NOT NULL では足りない＝必ず持ち主で絞る）
drop policy if exists owner_notes_select on public.owner_notes;
create policy owner_notes_select on public.owner_notes as permissive for SELECT to authenticated
  using (owns_car(car_id));

-- 書く・直す・消すは管理人だけ。authenticated に insert/update/delete の grant は付けない
-- ＝実際の書き込みはローカル PC の SQL（管理者権限）から。以下の policy は念のための二重の鍵。
drop policy if exists owner_notes_admin_insert on public.owner_notes;
create policy owner_notes_admin_insert on public.owner_notes as permissive for INSERT to authenticated
  with check (is_admin());
drop policy if exists owner_notes_admin_update on public.owner_notes;
create policy owner_notes_admin_update on public.owner_notes as permissive for UPDATE to authenticated
  using (is_admin()) with check (is_admin());
drop policy if exists owner_notes_admin_delete on public.owner_notes;
create policy owner_notes_admin_delete on public.owner_notes as permissive for DELETE to authenticated
  using (is_admin());

comment on table public.owner_notes is '管理人から本人へのひとこと。本人にだけ見える（RLS）。書くのは管理人だけ。';

-- 本人が「わかりました」を押した＝既読（自分の車の未読だけ）
create or replace function public.owner_note_seen(p_id bigint)
returns void
language sql
security definer
set search_path to 'public', 'pg_temp'
as $$
  update public.owner_notes n set seen_at = now()
   where n.id = p_id and n.seen_at is null
     and public.owns_car(n.car_id);
$$;
revoke all on function public.owner_note_seen(bigint) from public, anon;
grant execute on function public.owner_note_seen(bigint) to authenticated;

-- ===== 適用後の確かめ（SELECT のみ）=====
-- select relrowsecurity from pg_class where oid = 'public.owner_notes'::regclass;               -- t
-- select policyname, cmd from pg_policies where tablename = 'owner_notes' order by 1;            -- select 1本 + 管理人 3本
-- select has_table_privilege('anon', 'public.owner_notes', 'select');                            -- f
-- select has_function_privilege('anon', 'public.owner_note_seen(bigint)', 'execute');            -- f
-- select has_function_privilege('authenticated', 'public.owner_note_seen(bigint)', 'execute');   -- t
