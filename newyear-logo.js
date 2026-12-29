// トップのロゴのお正月版：日本時間の 2027-01-01〜01-03 だけ、車に飾り（羊・鏡餅・しめ飾り）を重ねる。4日になれば何もしない。
// ロゴの画像はそのまま＝飾りだけの透明な画像を上に置く。走り込み（logo-arrive.js）では飾りも車と同じ動きをする（.ny-deco を探して動かす）。
// 見た目の確認は期間外でも ?newyear=1。飾りの位置＝ロゴ画像に対する %（左・上・幅・高さ）＝ロゴか絵を替えたら測り直す。
// 置き場所＝ロゴの <img> の直後・logo-arrive.js より前に同期で読む。
(function () {
  'use strict';
  var day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (!(day >= '2027-01-01' && day <= '2027-01-03') && !/[?&]newyear=1(&|$)/.test(location.search)) return;
  var DECO = {
    'logo_vertical.png':      ['500', 8.81, -16.93, 54.97, 59.34],
    'logo_horizontal.png':    ['500', -1.21, -32.36, 27.3, 108.06],
    'logo_vertical126.png':   ['126', 36.35, -18.7, 59.08, 64.02],
    'logo_horizontal126.png': ['126', 13.24, -33.97, 28.68, 116.49]
  };
  var css = document.createElement('style');
  // 出し分けの幅は top.css（.logo-mobile／.logo-pc）と同じ 1025px。スマホは飾りが頭に出るぶん上を空ける
  css.textContent = '.ny-wrap{position:relative;display:block;margin-top:14px}.ny-wrap.pc{display:none}' +
    '.ny-deco{position:absolute;inset:0;pointer-events:none}.ny-wrap.pc .ny-deco{left:-5px;right:5px}.ny-deco img{position:absolute;max-width:none}' +
    '@media (min-width:1025px){.ny-wrap{display:none}.ny-wrap.pc{display:block;margin-top:0}}';
  document.head.appendChild(css);
  Array.prototype.forEach.call(document.querySelectorAll('.logo-mobile, .logo-pc'), function (img) {
    var d = DECO[(img.getAttribute('src') || '').split('/').pop()];
    if (!d) return;
    var wrap = document.createElement('span'), box = document.createElement('span'), pic = new Image();
    wrap.className = 'ny-wrap' + (img.classList.contains('logo-pc') ? ' pc' : '');
    box.className = 'ny-deco';
    pic.alt = '';
    pic.style.cssText = 'left:' + d[1] + '%;top:' + d[2] + '%;width:' + d[3] + '%;height:' + d[4] + '%';
    pic.src = '/newyear/deco' + d[0] + '.webp';
    img.parentNode.insertBefore(wrap, img);
    wrap.appendChild(img);
    box.appendChild(pic);
    wrap.appendChild(box);
  });
})();
