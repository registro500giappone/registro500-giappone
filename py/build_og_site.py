# -*- coding: utf-8 -*-
"""SNS 共有画像（サイト共通の og:image）を焼く＝ og/garage-ja.jpg（1200×630）。

背景＝登録車の写真のタイル（トップの「タイル」表示の細かい版）。真ん中にロゴ。
素材は壁紙のスプライト（wallpaper/dist/sprite.webp・manifest.json）をそのまま使う
＝⛔ sns_share_optout の車はスプライトの段階で入っていない（build_wallpaper_sprite.py）。

毎朝 wallpaper-sprite.yml がスプライトの後に走らせる。スプライトが同じなら出力も同じ
＝差分が出ず、コミットも増えない。

見た目の決まり（2026-12-09 管理人決裁＝試作 E の大きさ＋F の色合い）：
  タイル 40px（すき間 2px・地色）・色順に敷いて足りない分は先頭からくり返す
  全体に地色 #e3dac4 を α90 でかぶせて少し淡く
  ロゴ（透過の logo_horizontal.png）を横 880px で中央に・縁に地色のにじみ（31px）
⚠️ 白背景のロゴ画像（logo_horizontal_1200.png）は使わない＝X のダークテーマで白い板が浮く。

使い方:  python py/build_og_site.py
"""
import os, json
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "wallpaper", "dist")
OUT = os.path.join(ROOT, "og", "garage-ja.jpg")

W, H = 1200, 630
BG = (0xE3, 0xDA, 0xC4)
CELL, GAP = 40, 2
FADE = 90
LOGO_W, HALO = 880, 31


def main():
    with open(os.path.join(DIST, "manifest.json"), encoding="utf-8") as f:
        m = json.load(f)
    sprite = Image.open(os.path.join(DIST, "sprite.webp")).convert("RGB")
    T, C, n = m["tile"], m["cols"], m["count"]
    order = [i for i in m["order_color"] if i < n]   # ロゴのマスは除く
    if not order:
        raise SystemExit("スプライトに車がありません")

    cols, rows = -(-W // CELL), -(-H // CELL)
    canvas = Image.new("RGB", (cols * CELL, rows * CELL), BG)
    cache = {}
    k = 0
    for r in range(rows):
        for c in range(cols):
            i = order[k % len(order)]
            if i not in cache:
                x, y = (i % C) * T, (i // C) * T
                cache[i] = sprite.crop((x, y, x + T, y + T)).resize((CELL - GAP, CELL - GAP), Image.LANCZOS)
            canvas.paste(cache[i], (c * CELL + GAP // 2, r * CELL + GAP // 2))
            k += 1
    ox, oy = (canvas.width - W) // 2, (canvas.height - H) // 2
    base = canvas.crop((ox, oy, ox + W, oy + H)).convert("RGBA")
    base = Image.alpha_composite(base, Image.new("RGBA", base.size, BG + (FADE,)))

    logo = Image.open(os.path.join(ROOT, "logo_horizontal.png")).convert("RGBA")
    logo = logo.crop(logo.getbbox())
    logo = logo.resize((LOGO_W, round(logo.height * LOGO_W / logo.width)), Image.LANCZOS)
    pos = ((W - logo.width) // 2, (H - logo.height) // 2)

    # ロゴの縁に地色のにじみ（札ではなく、形に沿ってぼかす）
    a = Image.new("L", base.size, 0)
    a.paste(logo.split()[3], pos)
    a = a.filter(ImageFilter.MaxFilter(HALO)).filter(ImageFilter.GaussianBlur(HALO / 2))
    a = a.point(lambda v: min(255, v * 2) * 230 // 255)
    glow = Image.new("RGBA", base.size, BG + (0,))
    glow.putalpha(a)
    base = Image.alpha_composite(base, glow)
    base.paste(logo, pos, logo)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    base.convert("RGB").save(OUT, "JPEG", quality=85, optimize=True, progressive=True)
    print(f"書き出し: {OUT}（車 {len(order)} 台・{cols}×{rows} マス）")


if __name__ == "__main__":
    main()
