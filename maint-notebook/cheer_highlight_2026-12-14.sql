-- 「この1台のこと」（cars.highlights）にも「👍 よかった」— 2026-12-14（312 の 038 と同じ考え）
-- cheer_2026-12-13.sql（post_cheers）の続き。kind に 'highlight' を足す。
--   ・kind='highlight' の item_id＝cars.id（uuid＝その車の見どころ）。car_id＝押した人の車（document_id）。
--   ・押せる＝公開中の他人の車で、見どころが空でなく、手放していない車だけ。自分の車（同じ持ち主の別の車も含む）には押せない。
--   ・⛔数は画面に出さない＝書いた人にだけ翌朝のメール（send_digest.py の send_cheer_notices）。
-- ⚠️未適用（管理人の OK のあと・本番DBへはローカルPCから）。適用前でも画面は壊れない（押すと保存失敗の一文が出るだけ）。
-- 戻すとき：
--   delete from public.post_cheers where kind = 'highlight';
--   alter table public.post_cheers drop constraint post_cheers_kind_check;
--   alter table public.post_cheers add constraint post_cheers_kind_check check (kind in ('episode','article'));
--   → post_cheers_insert を cheer_2026-12-13.sql の定義へ drop/create し直す

alter table public.post_cheers drop constraint if exists post_cheers_kind_check;
alter table public.post_cheers add constraint post_cheers_kind_check
  check (kind in ('episode', 'article', 'highlight'));

drop policy if exists post_cheers_insert on public.post_cheers;
create policy post_cheers_insert on public.post_cheers for insert to authenticated
  with check (public.owns_car(car_id) and (
    (kind = 'episode' and exists (select 1 from public.car_episodes e
       where e.id = item_id and e.is_published and not public.owns_car(e.car_id)))
    or
    (kind = 'article' and exists (select 1 from public.owner_articles a
       where a.id = item_id and not a.is_hidden and not public.owns_car(a.car_id)))
    or
    (kind = 'highlight' and exists (select 1 from public.cars c
       where c.id = item_id and not c.is_sold
         and nullif(btrim(coalesce(c.highlights, '')), '') is not null
         and not public.owns_car(c.document_id)))
  ));
