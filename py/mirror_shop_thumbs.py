"""
Axel Gerstl の商品サムネイルを、こちらの置き場（Supabase Storage の公開バケット shop-thumbs）へ写す。

- 先方の了解（2026-12-04・webmaster）：小さなサムネイル（/img_shop/）を週1回 Registro500Bot で取り、
  こちらのサーバーから出してよい。使うのは商品ページへのリンクの横だけ。大きい画像（/img_big/）は取らない。
- まだ置き場に無い画像だけを取る（毎回全部は取り直さない）。間隔はクローラーと同じ。
- 置き場の名前は元のファイル名そのまま＝shop-thumbs/axel/<ファイル名>。parts.js の mirroredThumbUrl が同じ規則で組み立てる。

使い方: python py/mirror_shop_thumbs.py [--limit N]
"""

import argparse
import random
import re
import sys
import time

import requests

from crawler_common import BOT_USER_AGENT, get_supabase

SHOP_NAME = "Axel Gerstl"
SITE_BASE_URL = "https://webshop.fiat500126.com"
BUCKET = "shop-thumbs"
DIR = "axel"
FILE_RE = re.compile(r"/img_shop/([A-Za-z0-9_.-]+\.(?:jpe?g|png|gif|webp))$", re.I)
MAX_BYTES = 300_000  # サムネイルは約2KB。大きすぎるものは取り違えとみなして置かない


def wanted_files(sb):
    """parts の Axel 行から、/img_shop/ のファイル名を重複なしで集める"""
    names, start = set(), 0
    while True:
        rows = (sb.table("parts").select("image_url").eq("shop_name", SHOP_NAME)
                .range(start, start + 999).execute().data)
        for r in rows:
            m = FILE_RE.search((r.get("image_url") or "").strip())
            if m:
                names.add(m.group(1))
        if len(rows) < 1000:
            return names
        start += 1000


def stored_files(sb):
    names, offset = set(), 0
    while True:
        items = sb.storage.from_(BUCKET).list(DIR, {"limit": 1000, "offset": offset,
                                                    "sortBy": {"column": "name", "order": "asc"}})
        names.update(i["name"] for i in items if i.get("name"))
        if len(items) < 1000:
            return names
        offset += 1000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="今回取る最大枚数（0＝全部）")
    args = ap.parse_args()

    sb = get_supabase()
    todo = sorted(wanted_files(sb) - stored_files(sb))
    print(f"置き場に無い画像: {len(todo)} 枚")
    if args.limit:
        todo = todo[:args.limit]

    session = requests.Session()
    session.headers["User-Agent"] = BOT_USER_AGENT
    ok = skipped = 0
    for i, name in enumerate(todo, 1):
        try:
            res = session.get(f"{SITE_BASE_URL}/img_shop/{name}", timeout=30)
        except Exception as e:
            print(f"  取得エラー {name}: {e}")
            skipped += 1
            continue
        if res.headers.get("cf-mitigated") == "challenge" or res.status_code in (403, 503):
            print(f"ボット保護に止められたため中止（HTTP {res.status_code}・{ok} 枚置いた時点）")
            sys.exit(1)
        ctype = res.headers.get("content-type", "").split(";")[0].strip()
        if res.status_code != 200 or not ctype.startswith("image/") or len(res.content) > MAX_BYTES:
            skipped += 1
        else:
            sb.storage.from_(BUCKET).upload(f"{DIR}/{name}", res.content,
                                            {"content-type": ctype, "cache-control": "604800",
                                             "upsert": "true"})
            ok += 1
        if i % 200 == 0:
            print(f"  {i}/{len(todo)}（置いた {ok}・飛ばした {skipped}）")
        time.sleep(random.uniform(0.3, 0.6))

    print(f"完了: 置いた {ok} 枚・飛ばした {skipped} 枚")


if __name__ == "__main__":
    main()
