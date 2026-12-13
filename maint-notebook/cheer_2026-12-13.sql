-- ストーリー・ブログ紹介の「👍 よかった」— 2026-12-13（整備の maint_helpful と同じ扱い）
-- 読んでよかった登録オーナーが、書いた人に気持ちを伝えるボタン。
-- ⛔数は画面に出さない＝投稿の車の持ち主にだけ翌朝のメールで知らせる（send_digest.py の send_cheer_notices）。
-- そのため他人の押した行は誰にも読ませない（読めるのは押した本人と管理人だけ）。
-- kind: 'episode'＝car_episodes（ストーリー）／'article'＝owner_articles（ブログ紹介）
create table if not exists public.post_cheers (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('episode', 'article')),
  item_id    uuid not null,
  car_id     text not null,
  created_at timestamptz not null default now(),
  unique (kind, item_id, car_id)
);
create index if not exists idx_post_cheers_car on public.post_cheers (car_id);
create index if not exists idx_post_cheers_created on public.post_cheers (created_at);

alter table public.post_cheers enable row level security;

drop policy if exists post_cheers_read on public.post_cheers;
create policy post_cheers_read on public.post_cheers for select to authenticated
  using (public.is_admin() or public.owns_car(car_id));

-- 押せるのは公開中の投稿だけ。自分の車の投稿には押せない（同じ持ち主の別の車も含む）
drop policy if exists post_cheers_insert on public.post_cheers;
create policy post_cheers_insert on public.post_cheers for insert to authenticated
  with check (public.owns_car(car_id) and (
    (kind = 'episode' and exists (select 1 from public.car_episodes e
       where e.id = item_id and e.is_published and not public.owns_car(e.car_id)))
    or
    (kind = 'article' and exists (select 1 from public.owner_articles a
       where a.id = item_id and not a.is_hidden and not public.owns_car(a.car_id)))
  ));

drop policy if exists post_cheers_delete on public.post_cheers;
create policy post_cheers_delete on public.post_cheers for delete to authenticated
  using (public.is_admin() or public.owns_car(car_id));

revoke all on public.post_cheers from anon;
grant select, insert, delete on public.post_cheers to authenticated;

-- 知らせ済みの台帳（サーバー側＝秘密鍵だけが読み書き）。取り消して押し直しても同じ組では二度と知らせない
create table if not exists public.post_cheer_notices (
  kind        text not null,
  item_id     uuid not null,
  car_id      text not null,
  notified_at timestamptz not null default now(),
  primary key (kind, item_id, car_id)
);
alter table public.post_cheer_notices enable row level security;
revoke all on public.post_cheer_notices from anon, authenticated;
