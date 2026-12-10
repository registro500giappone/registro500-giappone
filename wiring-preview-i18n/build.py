#!/usr/bin/env python3
"""配線図ビューア（wiring-preview 系 6枚）の英語版・イタリア語版を、日本語版から生成する。

    python wiring-preview-i18n/build.py            # en/・it/ の下の12枚を書き出す
    python wiring-preview-i18n/build.py --check    # 書き出さずに検品（手で直されていないか・残る日本語・辞書の網羅・図の置き場）
    python wiring-preview-i18n/build.py --extract en   # 初回だけ：現在の en/ の各ページとの diff から辞書を起こす

正本＝日本語の6枚（wiring-preview.html・126/wiring-preview*.html）＋ wiring-preview-i18n/{en,it}.json。
en/・it/ の同名ファイルは生成物なので手で直さない。日本語版を直したらこれを回す。

辞書（{lang}.json）の中身
  img      言語ごとに違う図の設定。図は /wiring-img/<言語>/ に別ファイルで置いてあり、
           ファイル名の版（VER・IMGV）も言語ごとに独立している＝日本語の値を写さない。
           ⚠️/wiring-img/* は immutable（1年キャッシュ）。図を差し替えたら【ファイル名を変える】
           （ここの imgv / ver に "-v2" のように足す）。同じ名前で上書きしない。
  common   全ページ共通の置換表 [日本語の断片, 訳の断片]
  pages    ページ別の置換表（共通と同じ断片が違う訳になるもの・そのページだけの文）
日本語の断片は正本に必ず現れること。現れなければビルドは失敗する（日本語版の文を変えたら訳も直す、を機械が強制する）。

生成の順番:
  1. 機械変換 …… lang / canonical / og:url / og:image / 戻るリンク / フォント指定 /
                  日本語専用の登録案内（rg-join-cta）を外す / 図の置き場と版を言語別の設定で差し替え
  2. 置換表で文言を訳す
  3. 日本語だけのコメント（HTML / CSS / JS）を落とす
"""
import difflib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'wiring-preview-i18n'
PAGES = [
    'wiring-preview.html',
    '126/wiring-preview.html',
    '126/wiring-preview-126el.html',
    '126/wiring-preview-126elx.html',
    '126/wiring-preview-126p.html',
    '126/wiring-preview-late.html',
]
LANGS = ['en', 'it']
SITE = 'https://www.registro500.com'
JP = re.compile(r'[　-〿぀-ヿ㐀-䶿一-鿿！-｠]')


def read(p):
    return p.read_text(encoding='utf-8')


def write(p, text):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8', newline='\n')


def must_replace(html, old, new, where):
    n = html.count(old)
    if n != 1:
        raise SystemExit(f'[build] {where}: 置換元が {n} 回見つかった（1回のはず）: {old[:80]!r}')
    return html.replace(old, new, 1)


def must_sub(html, pat, repl, where, count=1):
    html, n = re.subn(pat, repl, html)
    if n != count:
        raise SystemExit(f'[build] {where}: パターンが {n} 回一致（{count}回のはず）: {pat[:80]!r}')
    return html


def mechanical(html, lang, page, cfg):
    h = html
    img = cfg['img']
    pc = img['pages'][page]
    slug = page[:-5]  # .html を除く
    h = must_replace(h, '<html lang="ja">', f'<html lang="{lang}">', 'lang')
    h = must_replace(h, f'<link rel="canonical" href="{SITE}/{slug}">',
                     f'<link rel="canonical" href="{SITE}/{lang}/{slug}">', 'canonical')
    h = must_replace(h, f'<meta property="og:url" content="{SITE}/{slug}">',
                     f'<meta property="og:url" content="{SITE}/{lang}/{slug}">', 'og:url')
    h = must_sub(h, r'(<meta property="og:image" content="' + re.escape(SITE) + r'/og/)[^"]+(")',
                 lambda m: m.group(1) + pc['og_image'] + m.group(2), 'og:image')
    # 戻るリンクは言語別の入口へ（日本語の文言は置換表で訳す）
    h = must_sub(h, r'(<a class="back" href=")(/|/126/)(")',
                 lambda m: m.group(1) + f'/{lang}' + m.group(2) + m.group(3), 'back link')
    # フォント指定から日本語フォントを外す
    h = must_replace(h, '"Segoe UI","Hiragino Kaku Gothic ProN","Yu Gothic UI",sans-serif',
                     '"Segoe UI",sans-serif', 'font-family')
    # 登録への一言カードは日本語専用（rg-join-cta.js が日本語しか持たない）
    h = must_sub(h, r'\n[ \t]*nav \.rg-join-cta[^\n]*', '', 'rg-join-cta css', count=4)
    h = must_sub(h, r'\n[ \t]*<div id="rg-join-cta"[^\n]*\n[ \t]*<script src="/rg-join-cta\.js"[^\n]*\n'
                    r'[ \t]*<script>\n[^\n]*\n[^\n]*rg-join-cta[^\n]*\n[ \t]*</script>', '', 'rg-join-cta block')
    # 日本語版の 126 は </style> が二重（害は無いが無効な HTML）。生成物では1つにする
    h = h.replace('</style>\n</style>', '</style>')
    # 図の置き場（言語別のディレクトリ）と版
    d = img['dir']
    h = h.replace("'/wiring-img/' + (", f"'{d}' + (")           # 500 の先読み
    h = h.replace('"/wiring-img/" + b', f'"{d}" + b')            # srcOf
    h = re.sub(r'href="/wiring-img/(k\w*00)(?:-v2)?\.webp"',     # 126 の先読み（版は言語別の ver に従う）
               lambda m: f'href="{d}{m.group(1)}{pc["ver"] if "ver" in pc else ""}.webp"', h)
    if '/wiring-img/' in re.sub(r'//[^\n]*', '', re.sub(r'/\*[\s\S]*?\*/|<!--[\s\S]*?-->', '', h)).replace(d, ''):
        raise SystemExit(f'[build] {page}: 言語別に差し替えていない /wiring-img/ の参照が残っている')
    if 'imgv' in pc:
        h = must_sub(h, r'const IMGV = \{[^}]*\};', f'const IMGV = {pc["imgv"]};', 'IMGV')
    if 'ver' in pc:
        h = must_sub(h, r'const VER = "[^"]*";', f'const VER = "{pc["ver"]}";', 'VER')
    return h


def translate(html, table, lang, page, optional=()):
    """table の各行を長い断片から順に置く。ページ別の行が見つからなければ missing に積む
    （共通の行は、そのページに無くてよい＝optional）。"""
    missing = []
    opt = {ja for ja in optional}
    for ja, tr in sorted(table, key=lambda p: -len(p[0])):
        if ja not in html:
            if ja not in opt:
                missing.append(ja)
            continue
        html = html.replace(ja, tr)
    return html, missing


def strip_jp_comments(html):
    """日本語だけのコメントを落とす（外国語ページに開発時の日本語を残さない）。中身が日本語を含むものだけ。
    // の行コメントを先に処理する（行コメント中の「/wiring-img/*」を /* の始まりと誤認しないため）。"""
    html = re.sub(r'<!--[\s\S]*?-->', lambda m: '' if JP.search(m.group(0)) else m.group(0), html)
    out = []
    for line in html.split('\n'):
        s = line.strip()
        if s.startswith('//') and JP.search(s):
            continue
        m = re.search(r'(?<=[\s;,{}()\]])//', line)
        if m:
            head, tail = line[:m.start()], line[m.start():]
            if JP.search(tail) and all(head.count(q) % 2 == 0 for q in ('`', "'", '"')):
                line = head.rstrip()
        out.append(line)
    html = '\n'.join(out)
    html = re.sub(r'(?<![\w/*])/\*[\s\S]*?\*/', lambda m: '' if JP.search(m.group(0)) else m.group(0), html)
    # コメントを落としたあとに残る空行・空白だけの行をまとめる
    html = re.sub(r'\n[ \t]*\n(?:[ \t]*\n)+', '\n\n', html)
    html = re.sub(r'\n[ \t]+\n', '\n\n', html)
    return html


def residual_jp(html, allow):
    pats = [re.compile(a) for a in allow]
    hits = []
    for i, line in enumerate(html.split('\n'), 1):
        if JP.search(line) and not any(p.search(line) for p in pats):
            hits.append((i, line.strip()[:100]))
    return hits


def load(lang):
    return json.loads(read(HERE / f'{lang}.json'))


def build_page(lang, page, cfg, keep_comments=False):
    html = mechanical(read(ROOT / page), lang, page, cfg)
    table = cfg['common'] + cfg['pages'].get(page, [])
    html, missing = translate(html, table, lang, page, optional=[a for a, _ in cfg['common']])
    if not keep_comments:
        html = strip_jp_comments(html)
    return html, missing


def extract(lang):
    """初回用：機械変換した日本語版と現在の訳版の diff から置換表を起こす。
    日本語を含まない差（構造のみ）と、日本語のコメントだけの差は捨てる。"""
    out = HERE / f'{lang}.json'
    if out.exists() and '--force' not in sys.argv:
        raise SystemExit(f'{out} は既にある（上書きするなら --force。img の設定は既存の辞書から引き継ぐ）')
    cfg0 = load(lang)['img']  # 初回は {"img": {...}} だけの辞書を先に置いておく（言語別の図の設定は手で書く）
    per_page = {}
    for page in PAGES:
        ja = mechanical(read(ROOT / page), lang, page, {'img': cfg0}).split('\n')
        tr = read(ROOT / lang / page).split('\n')
        sm = difflib.SequenceMatcher(None, ja, tr, autojunk=False)
        pairs, seen = [], set()
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == 'equal':
                continue
            if tag == 'insert':
                a = '\n'.join(ja[i1 - 1:i2])
                b = '\n'.join([ja[i1 - 1]] + tr[j1:j2])
            else:
                a = '\n'.join(ja[i1:i2])
                b = '\n'.join(tr[j1:j2])
            lines = [l.strip() for l in a.split('\n') if l.strip()]
            if lines and all(l.startswith(('//', '/*', '*', '<!--')) or not JP.search(l) and l.endswith('-->')
                             for l in lines):
                continue
            if not JP.search(a):
                print(f'  [extract] {page}: 日本語を含まない差を捨てた: {a.strip()[:80]!r} -> {b.strip()[:80]!r}')
                continue
            if a in seen:
                continue
            seen.add(a)
            pairs.append([a, b])
        per_page[page] = pairs
    # 全ページで同じ訳になる断片は共通へ
    keys = {}
    for page, pairs in per_page.items():
        for a, b in pairs:
            keys.setdefault(a, {}).setdefault(b, []).append(page)
    common, pages = [], {p: [] for p in PAGES}
    for a, byb in keys.items():
        if len(byb) == 1 and sum(len(v) for v in byb.values()) >= 2:
            common.append([a, next(iter(byb))])
        else:
            for b, ps in byb.items():
                for p in ps:
                    pages[p].append([a, b])
    write(out, json.dumps({'_readme': [
        '日本語版（wiring-preview.html・126/wiring-preview*.html）の断片 → 訳の断片。wiring-preview-i18n/build.py が en/・it/ を生成するときに使う。',
        '日本語側の断片は正本に必ず現れること（無ければビルドが止まる）。',
        'img は言語ごとに違う図の設定（図の置き場・ファイル名の版）。日本語の値を写さない。図を差し替えたらファイル名の版を変える（immutable キャッシュ）。',
        'allow_jp は生成物に残ってよい日本語行のパターン。',
    ], 'img': cfg0, 'allow_jp': [], 'common': common, 'pages': pages}, ensure_ascii=False, indent=1))
    print(f'{out}: 共通 {len(common)} 件 / ページ別 {sum(len(v) for v in pages.values())} 件')


def main():
    args = sys.argv[1:]
    if args[:1] == ['--extract']:
        extract(args[1])
        return
    keep = '--keep-comments' in args
    check = '--check' in args
    ok = True
    for lang in LANGS:
        cfg = load(lang)
        for page in PAGES:
            html, missing = build_page(lang, page, cfg, keep_comments=keep)
            target = ROOT / lang / page
            if missing:
                ok = False
                print(f'[build] {lang}/{page}: 置換元が日本語版に見つからない断片 {len(missing)} 件。'
                      f'日本語版の文が変わったので wiring-preview-i18n/{lang}.json の該当行を直すこと:', file=sys.stderr)
                for m in missing:
                    print('   - ' + m.strip().replace('\n', '⏎ ')[:120], file=sys.stderr)
            hits = residual_jp(html, cfg.get('allow_jp', []))
            if hits:
                ok = False
                print(f'[check] {lang}/{page}: 訳されていない日本語が {len(hits)} 行（辞書に足すか allow_jp に入れる）:', file=sys.stderr)
                for n, t in hits[:40]:
                    print(f'   {n}: {t}', file=sys.stderr)
            if check:
                if not target.exists() or read(target) != html:
                    ok = False
                    print(f'[check] {lang}/{page}: 生成結果と違う（手で直された？ build.py を回して上書きする）', file=sys.stderr)
            elif not missing:
                write(target, html)
                print(f'OK {target.relative_to(ROOT)} ({len(html):,} chars)')
        # 共通の断片は、どこかのページで使われていなければ死んだ行
        mech = [mechanical(read(ROOT / p), lang, p, cfg) for p in PAGES]
        for ja, _ in cfg['common']:
            if not any(ja in m for m in mech):
                ok = False
                print(f'[check] {lang}: 共通の断片がどの日本語ページにも無い: {ja.strip()[:80]!r}', file=sys.stderr)
    if not ok:
        raise SystemExit(1)
    if check:
        print('OK wiring-preview-i18n --check')


if __name__ == '__main__':
    main()
