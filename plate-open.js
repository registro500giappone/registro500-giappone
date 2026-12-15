// ナンバー隠しの画面（/plate-editor）を、いまのページの上に全画面で開く部品（2026-12-15）。
// /my-plate と編集画面（edit.html）の両方から使う。写真はこの端末の中だけで扱い、サーバーへは送らない。
//   RG.plateOpen(blob, { done(blob), cancel() })
// 端末の「戻る」（左端からのスワイプ・戻るボタン）でページごと戻らないように、開いている間は履歴を1つ積む。
// 戻るが来たら積み直し、隠す画面の中で1段だけ戻す（仕上がり→合わせ直し）。閉じるときは自分で積んだ分を消す。
(function () {
  window.RG = window.RG || {};
  let fr = null, closing = false;
  window.addEventListener('popstate', () => {
    if (closing) { closing = false; return; }
    if (!fr) return;
    history.pushState({ plateEditor: 1 }, '');
    try { fr.contentWindow.PE.back(); } catch (e) {}
  });
  RG.plateOpen = function (blob, cb) {
    cb = cb || {};
    if (fr) return;
    const f = document.createElement('iframe');
    f.id = 'plateEditorFrame'; f.title = 'ナンバーを隠す';
    f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:5000;background:#1b1d1f';
    const prevOverflow = document.body.style.overflow;
    const close = () => {
      window.PE_ready = null; f.remove(); fr = null; document.body.style.overflow = prevOverflow;
      if (history.state && history.state.plateEditor) { closing = true; history.back(); }
    };
    window.PE_ready = () => {
      f.contentWindow.PE.open(blob, {
        // 隠す画面（iframe）で作った Blob は、このページの Blob とは別物として扱われる（instanceof Blob が false）。
        // Firebase の保存はそれを写真と見なさず失敗する（12-15 実機で差し替えが2回失敗）＝このページの Blob に包み直して渡す
        done: (b) => { const nb = new Blob([b], { type: b.type || 'image/jpeg' }); close(); if (cb.done) cb.done(nb); },
        cancel: () => { close(); if (cb.cancel) cb.cancel(); }
      });
    };
    document.body.appendChild(f);
    f.contentWindow.location.replace('/plate-editor');   // 隠す画面を開いても履歴を増やさない
    fr = f;
    history.pushState({ plateEditor: 1 }, '');
    document.body.style.overflow = 'hidden';
  };
})();
