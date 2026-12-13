/* 「👍 よかった」（2026-12-13・ストーリー／ブログ紹介）。整備手帳の「参考になった」と同じ考え方。
 * ⛔数は画面に出さない・取得もしない＝投稿の車の持ち主にだけ翌朝のメールで届く（py/send_digest.py の send_cheer_notices）。
 * 使い方：Cheer.init(supabaseClient, { loginHref, track }) のあと、Cheer.slot({ kind: 'episode'|'article', id, car_id }) が返す span を置く。 */
(function () {
  'use strict';
  const CSS = '.rg-cheer{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;margin:6px 0 0;vertical-align:baseline}'
    + '.rg-cheer-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;box-sizing:border-box;background:none;border:1px solid var(--rg-accent,var(--mv-accent,#1f5c3d));border-radius:999px;padding:0 16px;font:inherit;font-size:.85rem;color:var(--rg-accent,var(--mv-accent,#1f5c3d));cursor:pointer}'
    + '.rg-cheer-btn.on{background:var(--rg-accent,var(--mv-accent,#1f5c3d));color:#fff}'
    + '.rg-cheer-note{font-size:.75rem;color:var(--rg-muted,var(--mv-muted,#7a705f))}'
    + '.rg-cheer-login{flex-basis:100%;max-width:360px;margin:8px auto 0;text-align:left}'
    + '.rg-cheer-note a{color:var(--rg-accent,var(--mv-accent,#1f5c3d))}';
  let cssDone = false;
  function injectCss() {
    if (cssDone) return;
    cssDone = true;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  let ready = null;
  function init(client, opts) {
    if (ready) return ready;
    opts = opts || {};
    ready = (async () => {
      // myCars: null＝未ログイン／配列＝ログイン済み（pressed は「kind:item_id」→行id）
      const ctx = { client, myCars: null, pressed: new Map(), loginHref: opts.loginHref || '/my-maintenance', track: opts.track };
      try {
        const { data } = await client.auth.getSession();
        const user = data && data.session && data.session.user;
        if (user) {
          const { data: cars } = await client.from('cars').select('document_id').eq('owner_user_id', user.id);
          ctx.myCars = (cars || []).map(c => c.document_id);
          if (ctx.myCars.length) {
            // 自分の行だけが読める（RLS）。数ではなく「自分が押したか」だけを取る
            const { data: h } = await client.from('post_cheers').select('id, kind, item_id').in('car_id', ctx.myCars);
            (h || []).forEach(r => ctx.pressed.set(r.kind + ':' + r.item_id, r.id));
          }
        }
      } catch (e) { console.error('[cheer]', e); }
      return ctx;
    })();
    return ready;
  }

  // 準備が済むまでは空の枠だけ返し、済んだら中身を入れる。init 前・必須項目なしは null
  function slot(item) {
    if (!ready || !item || !item.id || !item.kind || !item.car_id) return null;
    injectCss();
    const s = el('span', 'rg-cheer');
    ready.then(ctx => fill(s, item, ctx));
    return s;
  }

  function fill(s, item, ctx) {
    const tr = (n, p) => { try { if (ctx.track) ctx.track(n, p); } catch (e) {} };
    if (ctx.myCars && (!ctx.myCars.length || ctx.myCars.indexOf(item.car_id) !== -1)) return;  // 車の無い人・自分の投稿には出さない
    const key = item.kind + ':' + item.id;
    const b = el('button', 'rg-cheer-btn', '👍 よかった'); b.type = 'button';
    const note = el('span', 'rg-cheer-note');
    s.append(b, note);
    if (!ctx.myCars) {
      b.addEventListener('click', () => {
        tr('cheer_guest', { kind: item.kind });
        b.remove();
        note.textContent = '登録オーナーとしてログインすると押せます';
        // その場でログイン（rg-login.js があるページ）。ログインできたら同じページを読み直す＝ボタンが押せる状態で戻る
        if (window.RG && RG.login && RG.login.mount) {
          const box = el('div', 'rg-cheer-login');
          s.appendChild(box);
          RG.login.mount(box, { sb: ctx.client, onVerified: () => location.reload() });
        } else {
          const a = el('a', null, 'ログインする'); a.href = ctx.loginHref;
          note.append(' ', a);
        }
      });
      return;
    }
    const paint = () => {
      const on = ctx.pressed.has(key);
      b.classList.toggle('on', on);
      b.textContent = on ? '👍 よかった ✓' : '👍 よかった';
      note.textContent = on ? '書いた方にお伝えします' : '';
    };
    b.addEventListener('click', async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        if (ctx.pressed.has(key)) {
          const { error } = await ctx.client.from('post_cheers').delete().eq('id', ctx.pressed.get(key));
          if (error) throw error;
          ctx.pressed.delete(key);
          tr('cheer', { kind: item.kind, action: 'remove' });
        } else {
          const { data, error } = await ctx.client.from('post_cheers')
            .insert({ kind: item.kind, item_id: item.id, car_id: ctx.myCars[0] }).select('id').single();
          if (error) throw error;
          ctx.pressed.set(key, data.id);
          tr('cheer', { kind: item.kind, action: 'add' });
        }
        paint();
      } catch (e) {
        console.error('[cheer]', e);
        note.textContent = '保存できませんでした。時間をおいてもう一度お試しください。';
      } finally { b.disabled = false; }
    });
    paint();
  }

  window.Cheer = { init, slot };
})();
