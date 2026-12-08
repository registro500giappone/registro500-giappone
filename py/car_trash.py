# -*- coding: utf-8 -*-
"""
車の削除の後始末（毎朝・Actions）— 2026-12-08 決裁（car_trash_2026-12-08.sql・312 の py/car_trash.py の移植）

  1. 30日を過ぎた写し（private.car_trash）を消す＝RPC purge_car_trash。写真の実体の URL は private.car_trash_files へ移る
  2. 写真の実体を消す＝RPC car_trash_files_pending → 消せたら mark_car_trash_files_done
       ・イベントの写真（Supabase Storage の event-member-photos）：秘密キーで消す
       ・Firebase Storage の写真：FIREBASE_SA_JSON（サービスアカウントの鍵）があるときだけ消す。
         無いあいだは消さずに「消せていない写真◯枚」を管理人への知らせに添える（Firebase のルールはだれにも削除を許していない）
  3. まだ知らせていない削除・元に戻したことを、管理人へ1通にまとめて知らせる（無ければ送らない）
       ＝RPC car_deletion_notices → 送れたら mark_car_deletions_notified（送れなければ翌朝にもう一度）

実行: python py/car_trash.py           （CAR_TRASH_DRY_RUN=1 で「消さず・送らず・表示だけ」）
env (py/.env): SUPABASE_URL / SUPABASE_SERVICE_KEY / BREVO_API_KEY ／ 任意 FIREBASE_SA_JSON（鍵の JSON 本文）
"""
import json
import os
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import require, cfg, supa_url, sb_rpc, _request, brevo_send, ADMIN_EMAIL  # noqa: E402

DRY_RUN = str(os.environ.get("CAR_TRASH_DRY_RUN", "")).strip().lower() in ("1", "true", "yes")
JST = timezone(timedelta(hours=9))
REASON = {"sold": "手放した", "private": "人に見られたくない", "reregister": "登録し直す", "trouble": "うまく使えなかった", "other": "そのほか"}


def log(msg):
    print(msg, flush=True)


def md(ts):
    if not ts:
        return "?"
    d = datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(JST)
    return f"{d.year}/{d.month}/{d.day} {d.hour}:{d.minute:02d}"


def line(r):
    car = " ".join(str(x) for x in [f"FIAT {r.get('car_type') or '500'}", r.get("model"),
                                    f"{r['year']}年" if r.get("year") else None] if x)
    c = r.get("counts") or {}
    names = {"photos": "車の写真", "maint": "整備", "fuel": "給油", "episodes": "ストーリー", "tools": "工具"}
    n = "・".join(f"{names[k]}{c[k]}" for k in names if c.get(k)) or "記録なし"
    who = "本人が削除" if r.get("by_owner") else "本人以外の削除（管理人など）"
    why = REASON.get(r.get("reason") or "", "理由は選ばれていません")
    head = f"■ {r.get('document_id')}　{car}"
    if r.get("restored_at"):
        return f"{head}\n  ↩ {md(r['restored_at'])} に本人が元に戻しました（削除は {md(r.get('deleted_at'))}）"
    return (f"{head}\n  削除 {md(r.get('deleted_at'))}・登録 {md(r.get('registered_at'))}・{who}\n"
            f"  理由：{why}\n  消えた中身：{n}\n  30日のあいだは本人が管理車両一覧（/edit）から元に戻せます。")


# ── 写真の実体を消す ─────────────────────────────────────────
def firebase_path(url):
    """https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<エンコードしたパス>?alt=media&token=… → (bucket, path)"""
    u = urllib.parse.urlparse(url)
    parts = u.path.split("/")
    if len(parts) < 6 or parts[1] != "v0" or parts[2] != "b" or parts[4] != "o":
        return None, None
    return parts[3], urllib.parse.unquote(parts[5])


def delete_firebase(rows):
    sa = cfg("FIREBASE_SA_JSON")
    if not sa:
        return []
    from google.cloud import storage  # noqa: WPS433（鍵があるときだけ要る）
    from google.oauth2 import service_account
    cred = service_account.Credentials.from_service_account_info(json.loads(sa))
    client = storage.Client(credentials=cred, project=cred.project_id)
    done = []
    for r in rows:
        bucket, path = firebase_path(r["ref"])
        if not path:
            log(f"  ⚠️ 読めない URL（飛ばす）：{r['ref'][:80]}")
            continue
        try:
            client.bucket(bucket).blob(path).delete()
            done.append(r["id"])
        except Exception as e:  # 既に無い（404）も済みにする
            if "404" in str(e) or "No such object" in str(e):
                done.append(r["id"])
            else:
                log(f"  ⚠️ 消せなかった：{path}（{e}）")
    return done


def delete_event_member(rows):
    if not rows:
        return []
    paths = [r["ref"] for r in rows]
    _request("DELETE", f"{supa_url()}/storage/v1/object/event-member-photos", {"prefixes": paths})
    return [r["id"] for r in rows]


def purge_files():
    """消せた数・消せていない数（Firebase の鍵が無い分）を返す"""
    rows = sb_rpc("car_trash_files_pending") or []
    if not rows:
        return 0, 0
    fb = [r for r in rows if r["kind"] == "firebase"]
    ev = [r for r in rows if r["kind"] == "event_member"]
    if DRY_RUN:
        log(f"DRY RUN：消す待ちの写真 Firebase {len(fb)}・イベント {len(ev)}")
        return 0, len(rows)
    done = delete_event_member(ev) + delete_firebase(fb)
    if done:
        sb_rpc("mark_car_trash_files_done", {"p_ids": done})
    log(f"写真の実体を消しました：{len(done)} / {len(rows)}")
    return len(done), len(rows) - len(done)


def main():
    require("SUPABASE_URL", "SUPABASE_SERVICE_KEY")
    if DRY_RUN:
        log("DRY RUN：写しは消さず、メールも送りません")
    else:
        n = sb_rpc("purge_car_trash")
        log(f"30日を過ぎた写しを消しました：{n} 台")

    removed, left = purge_files()

    rows = sb_rpc("car_deletion_notices") or []
    if not rows and not left:
        log("知らせる削除はありません")
        return 0
    if not rows:
        # 写真だけが残っている日は知らせない（鍵を置くまで毎朝届くのを避ける＝削除の知らせに添えるだけ）
        log(f"消せていない写真 {left} 枚（知らせは次の削除のときに添える）")
        return 0
    body = ("車の削除・元に戻したことのお知らせです（管理人だけに届きます）。\n\n"
            + "\n\n".join(line(r) for r in rows)
            + "\n\n名前の残らない記録は private.car_deletions に残っています。")
    if left:
        body += (f"\n\n※ 30日を過ぎた車の写真のうち {left} 枚は、まだ Firebase に残っています"
                 "（消すにはサービスアカウントの鍵 FIREBASE_SA_JSON を GitHub の Secrets に置く）。")
    n_del = sum(1 for r in rows if not r.get("restored_at"))
    n_res = sum(1 for r in rows if r.get("restored_at"))
    subject = f"【Registro500】車の削除 {n_del}台" + (f"・元に戻した {n_res}台" if n_res else "")
    if DRY_RUN:
        print(subject)
        print(body)
        return 0
    try:
        brevo_send({"to": [{"email": ADMIN_EMAIL}], "subject": subject, "textContent": body})
    except Exception as e:
        log(f"⚠️ 管理人へ送れませんでした（翌朝にもう一度）：{e}")
        return 1
    sb_rpc("mark_car_deletions_notified", {"p_ids": [r["id"] for r in rows]})
    log(f"管理人へ知らせました：{len(rows)} 件")
    return 0


if __name__ == "__main__":
    sys.exit(main())
