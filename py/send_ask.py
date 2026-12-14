# -*- coding: utf-8 -*-
"""
写真が1枚だけの車の持ち主へ、一度きりの「もう1枚見せてください」メール（スイッチ ASK_ON が True のときだけ送る）。

対象＝追加の6枠（photo_front/side/rear/engine/interior/steering_cluster）がすべて空の車。
除く＝手放した車（is_sold）・メールアドレスの無い車・登録から3日たっていない車・配信を止めた人
      （mail_subscriptions の owner_notice か owner_digest で停止済み）・すでに car_asks に photo の行がある車。
ごみ箱の車は cars から行ごと消えているので、条件を足さなくても対象に入らない。
同じアドレスの車が2台以上あれば1通にまとめ、リンクを車ごとに並べる。
送れたら car_asks に記録（送れなかった車は記録しない＝次回また対象になる）。

使い方（py/ から）:
  python send_ask.py --dry-run             対象の登録番号と通数だけ出す（送らない・アドレスは出さない・DB は読むだけ）
  python send_ask.py --preview <フォルダ>   DB につながず、偽の名前で本文の見本を書き出す
  python send_ask.py --limit 20            1回に送る台数の上限（既定20）
  python send_ask.py --only DOC_1,DOC_2    試し送り用＝この車だけ（登録日数などの条件は外さない）
env（py/.env か環境変数）: SUPABASE_URL / SUPABASE_SERVICE_KEY / BREVO_API_KEY
"""
import argparse
import os
import sys
from datetime import datetime, timedelta, timezone

from common import (require, supa_key, sb_select, sb_upsert, brevo_send, utf8_stdout,
                    SENDER_NAME, REPLY_TO_EMAIL, SITE)
from send_digest import text_to_html, unsub_footer, unsub_headers, owner_digest_tokens, log

ASK_ON = True           # False の間は何も送らない（--dry-run・--preview は動く）
KIND = "photo"
MIN_DAYS = 3            # 登録からこの日数たっていない車には送らない
EXTRA_SLOTS = ("photo_front", "photo_side", "photo_rear", "photo_engine", "photo_interior", "photo_steering_cluster")
SUBJECT = "【Registro500】愛車の写真を、もう1枚見せてください"
PREVIEW_DIR = "ask-preview"   # --preview <フォルダ> で変えられる


def edit_url(doc):
    return f"{SITE}/edit?doc={doc}&open=fill"   # 段2（12-14 管理人 2A）：写真の段から始まる一問ずつの画面へ


def build_body(name, cars):
    name = f"{str(name).strip()} 様"   # 下書きどおり「名前＋空白＋様」
    """本文（テキスト）。cars は [{"doc":…, "model":…}]。1台なら URL 1本、2台以上は車ごとに並べる。"""
    if len(cars) == 1:
        links = edit_url(cars[0]["doc"])
    else:
        links = "\n".join(f"・{c['model']}\n　{edit_url(c['doc'])}" for c in cars)
    return (f"{name}\n\n"
            "Registro500 Giappone にご登録いただき、ありがとうございます。\n\n"
            f"{name}の愛車のページには、いまメインの写真が1枚載っています。\n"
            "よろしければ、横や後ろ、エンジンルーム、室内など、もう1枚見せていただけませんか。\n"
            "同じ型でも1台ずつ違うところを見られるのが、このサイトのいちばんの楽しみです。\n\n"
            "▼写真を足す（6枚まで）\n"
            f"{links}\n\n"
            "ログインの画面が出たら、このメールアドレスを入れて、届いた確認コードでお入りください。\n"
            "もちろん、今のままでも大丈夫です。\n\n"
            "Registro500 Giappone 運営事務局\n")


def write_preview(PREVIEW_DIR):
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    one = [{"doc": "DOC_999", "model": "Fiat 500 F"}]
    two = one + [{"doc": "DOC_998", "model": "Fiat 126"}]
    for label, cars in (("1car", one), ("2cars", two)):
        text = build_body("テスト", cars) + unsub_footer("00000000-0000-0000-0000-000000000000")
        with open(os.path.join(PREVIEW_DIR, f"ask-{label}.txt"), "w", encoding="utf-8") as f:
            f.write("件名：" + SUBJECT + "\n\n" + text)
        with open(os.path.join(PREVIEW_DIR, f"ask-{label}.html"), "w", encoding="utf-8") as f:
            f.write(text_to_html(text))
    log(f"見本を書き出しました: {PREVIEW_DIR}")


def blank(v):
    return not str(v or "").strip()


def find_targets(limit, only):
    """送る相手を {メール: [車…]} で返す（古い登録から・車の合計が limit 台まで）。"""
    cutoff = datetime.now(timezone.utc) - timedelta(days=MIN_DAYS)
    asked = {r["car_id"] for r in sb_select("car_asks", "car_id", {"kind": f"eq.{KIND}"})}
    off = set()
    for lst in ("owner_notice", "owner_digest"):
        off |= {r["email"] for r in sb_select("mail_subscriptions", "email",
                                              {"list": f"eq.{lst}", "unsubscribed_at": "not.is.null"})}
    cols = "document_id,handle_name,model_display_c,owner_email,created_at," + ",".join(EXTRA_SLOTS)
    cars = sb_select("cars", cols, {"is_sold": "is.false"})
    rows = []
    for c in cars:
        mail = str(c.get("owner_email") or "").strip().lower()
        doc = c.get("document_id")
        if "@" not in mail or not doc or doc in asked or mail in off:
            continue
        if any(not blank(c.get(s)) for s in EXTRA_SLOTS):
            continue
        created = datetime.fromisoformat(str(c["created_at"]).replace("Z", "+00:00"))
        if created > cutoff:
            continue
        if only and doc not in only:
            continue
        rows.append((created, mail, {"doc": doc, "model": c.get("model_display_c") or "お車",
                                      "name": c.get("handle_name") or "オーナー"}))
    rows.sort(key=lambda r: r[0])
    by_mail, n = {}, 0
    for _, mail, car in rows:
        if mail not in by_mail:
            if n >= limit:
                continue
            by_mail[mail] = []
        by_mail[mail].append(car)
        n += 1
    return by_mail


def main():
    utf8_stdout()
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--preview", nargs="?", const=PREVIEW_DIR, default=None)
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    if a.preview:
        write_preview(a.preview)
        return
    if not a.dry_run and not ASK_ON:
        log("写真のお願い: スイッチ OFF（何も送りません）")
        return
    require("SUPABASE_URL", "BREVO_API_KEY")
    if not supa_key():
        raise SystemExit("必須の設定がありません: SUPABASE_SERVICE_KEY")
    only = {x.strip() for x in a.only.split(",") if x.strip()}
    by_mail = find_targets(a.limit, only)
    n_cars = sum(len(v) for v in by_mail.values())
    if a.dry_run:
        for cars in by_mail.values():
            log("対象: " + ", ".join(c["doc"] for c in cars))
        log(f"写真のお願い（DRY RUN）: {len(by_mail)}通・{n_cars}台（送っていません）")
        return
    if not by_mail:
        log("写真のお願い: 対象なし")
        return
    tokens = owner_digest_tokens(list(by_mail), "owner_notice")   # 停止用の札（停止済みの人は入らない）
    sent = cars_sent = 0
    for mail, cars in by_mail.items():
        if mail not in tokens:
            log("写真のお願い: 配信停止の人を飛ばしました")
            continue
        token = tokens[mail]
        text = build_body(cars[0]["name"], cars) + unsub_footer(token)
        try:
            brevo_send({"replyTo": {"name": SENDER_NAME, "email": REPLY_TO_EMAIL},
                        "to": [{"email": mail}], "subject": SUBJECT,
                        "textContent": text, "htmlContent": text_to_html(text),
                        **unsub_headers(token)}, timeout=30)
        except Exception as e:
            log(f"写真のお願い 送信エラー（{', '.join(c['doc'] for c in cars)}）: {e}")
            continue          # 記録しない＝次回また対象に入る
        sent += 1
        cars_sent += len(cars)
        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        sb_upsert("car_asks", [{"car_id": c["doc"], "kind": KIND, "asked_at": now} for c in cars],
                  on_conflict="car_id,kind", ignore_dup=True)
    log(f"写真のお願い: {sent}通送信（{cars_sent}台）")


if __name__ == "__main__":
    main()
