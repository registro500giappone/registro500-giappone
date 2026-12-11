-- 写真を足してもらう一度きりのお願いメールの送信記録 — 2026-12-11
--   送ったら 1 台・1 種類につき 1 行＝同じお願いを二度と送らない（主キーが2通目を止める）。
--   読み書きは送信スクリプト（service role）だけ。anon・authenticated には何も許さない。
--   cars への外部キーは付けない＝車がごみ箱へ入って元に戻っても、送った記録は残る（もう一度送らない）。
create table if not exists public.car_asks (
  car_id    text not null,                     -- cars.document_id
  kind      text not null check (kind in ('photo')),
  asked_at  timestamptz not null default now(),
  primary key (car_id, kind)
);
alter table public.car_asks enable row level security;     -- ポリシーなし＝非公開
revoke all on public.car_asks from public, anon, authenticated;
comment on table public.car_asks is '一度きりのお願いメールの送信記録。非公開（RLS・ポリシーなし・service role だけ）。';
