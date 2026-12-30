// トップのロゴのお正月版：日本時間の 2027-01-01〜01-03 だけ、車に飾り（羊・しめ飾り）を重ね、周りに門松と凧を散らす。4日になれば何もしない。
// ロゴの画像はそのまま＝飾りだけの透明な画像を上に置く。走り込み（logo-arrive.js）では飾りも車と同じ動きをする（.ny-deco を探して動かす）。
// 見た目の確認は期間外でも ?newyear=1。飾りの位置＝ロゴ画像に対する %（左・上・幅・高さ）＝ロゴか絵を替えたら測り直す。
// 置き場所＝ロゴの <img> の直後・logo-arrive.js より前に同期で読む。
(function () {
  'use strict';
  function on() { var d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); return d >= '2027-01-01' && d <= '2027-01-03'; }
  var forced = /[?&]newyear=1(&|$)/.test(location.search), was = on();
  // 開いたままの画面も、元日0時と4日0時に自動で切り替える＝30秒ごとと画面に戻ったときに日付を見直し、境目をまたいでいたら読み込み直す。
  // 読み込み直すのはロゴが見える上のほうにいて、入力中・検索中・小窓を開いていないときだけ（見ている一覧を飛ばさない＝上に戻ったときに替わる）。
  function check() {
    if (on() === was || document.hidden || window.scrollY > 200) return;
    var a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    if (document.querySelector('dialog[open]')) return;
    if (Array.prototype.some.call(document.querySelectorAll('input[type=search], input[type=text], input:not([type]), textarea'), function (e) { return e.value; })) return;
    // ホーム画面のアプリでは location.reload() が効かない端末がある＝時刻を付けた新しい読み込みにする（更新ボタンと同じやり方）
    var u = new URL(location.href); u.searchParams.set('_r', Date.now()); location.replace(u.href);
  }
  if (!forced) {
    setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
  }
  if (!was && !forced) return;
  var DECO = {
    'logo_vertical.png':      ['500', 8.81, -16.93, 54.97, 59.34],
    'logo_horizontal.png':    ['500', -1.21, -32.36, 27.3, 108.06],
    'logo_vertical126.png':   ['126', 33.29, -17.18, 62.14, 62.5],
    'logo_horizontal126.png': ['126', 11.75, -31.2, 30.16, 113.72]
  };
  var css = document.createElement('style');
  // 出し分けの幅は top.css（.logo-mobile／.logo-pc）と同じ 1025px。スマホは飾りが頭に出るぶん上を空ける
  css.textContent = '.ny-wrap{position:relative;display:block;margin-top:14px}.ny-wrap.pc{display:none}' +
    '.ny-deco{position:absolute;inset:0;pointer-events:none}.ny-wrap.pc .ny-deco{left:-5px;right:5px}.ny-deco img{position:absolute;max-width:none}' +
    // 周りの門松（k1 左・k2 右）と凧（奴凧 y・角凧 t）。スマホ＝ロゴの左右の空き／PC＝ロゴの右の空き
    '.ny-i{position:absolute;width:auto;max-width:none;pointer-events:none}' +
    '.ny-k1,.ny-k2{height:50px;bottom:0}.ny-k1{right:calc(100% + 10px)}.ny-k2{left:calc(100% + 10px)}' +
    '.ny-y{height:42px;top:-6px;right:calc(100% + (50vw - 50%)*.42)}.ny-t{height:44px;top:10px;left:calc(100% + (50vw - 50%)*.45)}' +
    '.pc .ny-k1{height:72px;bottom:2px;right:auto;left:calc(100% + 14px)}.pc .ny-k2{height:72px;bottom:2px;left:calc(100% + 218px)}' +
    '.pc .ny-y{height:62px;top:-22px;right:auto;left:calc(100% + 74px)}.pc .ny-t{height:66px;top:-2px;left:calc(100% + 150px)}' +
    // 126 のトップは検索欄がロゴのすぐ右まで来るので、飾りを寄せて置く
    '.pc.c126 .ny-k2{left:calc(100% + 66px)}.pc.c126 .ny-y{left:calc(100% + 8px);top:-44px}.pc.c126 .ny-t{left:calc(100% + 76px);top:-38px}' +
    '@media (min-width:1025px){.ny-wrap{display:none}.ny-wrap.pc{display:block;margin-top:0}}';
  document.head.appendChild(css);
  Array.prototype.forEach.call(document.querySelectorAll('.logo-mobile, .logo-pc'), function (img) {
    var d = DECO[(img.getAttribute('src') || '').split('/').pop()];
    if (!d) return;
    var wrap = document.createElement('span'), box = document.createElement('span'), pic = new Image();
    wrap.className = 'ny-wrap' + (img.classList.contains('logo-pc') ? ' pc' : '') + ' c' + d[0];
    box.className = 'ny-deco';
    pic.alt = '';
    pic.style.cssText = 'left:' + d[1] + '%;top:' + d[2] + '%;width:' + d[3] + '%;height:' + d[4] + '%';
    pic.src = '/newyear/deco' + d[0] + '.webp';
    img.parentNode.insertBefore(wrap, img);
    wrap.appendChild(img);
    box.appendChild(pic);
    wrap.appendChild(box);
    [['k1', 'kadomatsu'], ['k2', 'kadomatsu'], ['y', 'yakko'], ['t', 'kite']].forEach(function (e) {
      var i = new Image(); i.alt = ''; i.className = 'ny-i ny-' + e[0]; i.src = '/newyear/' + e[1] + '.webp'; wrap.appendChild(i);
    });
  });
})();
