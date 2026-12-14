-- 朝の便「写真や見どころが新しくなった車」の送った印 — 2026-12-14（312 の digest_marks と同じ考え）
-- ⚠️未適用（管理人の OK のあと・本番DBへはローカルPCから）。py/send_digest.py の GROW_DIGEST_ON=False の間は読み書きしない。
-- history_id＝car_history.id。shown=true＝便に載せた／false＝同じ車を直近に載せたので載せずに印だけ付けた。
-- 秘密のキー（サーバー側）だけが読み書きする。
-- 戻すとき： drop table public.digest_grow_marks;
create table if not exists public.digest_grow_marks (
  history_id bigint primary key,
  car_id     text not null,
  shown      boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_digest_grow_marks_car on public.digest_grow_marks (car_id, created_at);
alter table public.digest_grow_marks enable row level security;
revoke all on public.digest_grow_marks from anon, authenticated;
grant all on public.digest_grow_marks to service_role;
