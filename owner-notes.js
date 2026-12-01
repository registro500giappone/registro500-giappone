// 管理人からオーナーへのひとこと（本人にだけ・サイトの中で完結＝メールは送らない）
//   表＝owner_notes。RLS で自分の車の分しか返らない。「わかりました」で owner_note_seen → 消える。
//   使い方：RGOwnerNotes.mount(枠の要素, { sb: supabaseクライアント, carId?: 'DOC_1' })
//     carId を渡すとその車の分だけ／渡さなければ自分の全部の車の分（どの車あてかを添える）。
//   未ログインなら何も問い合わせない。0件・エラー・表が未適用のときは何も出さない。
window.RGOwnerNotes = (() => {
  const CSS = '.rg-owner-notes{margin:10px 0 12px}'
    + '.rg-owner-note{background:var(--rg-accent-soft);border:1px solid var(--rg-accent-border);border-left:5px solid var(--rg-accent);border-radius:var(--rg-radius-card,.5rem);padding:10px 14px;margin:0 0 8px;color:var(--rg-text);font-size:.9rem;line-height:1.6}'
    + '.rg-owner-note p{margin:0}.rg-owner-note p+p{margin-top:6px}'
    + '.rg-owner-note-head{font-weight:700;color:var(--rg-accent)}.rg-owner-note-car{font-weight:400;color:var(--rg-muted);margin-left:.5em}'
    + '.rg-owner-note-body{white-space:pre-line;overflow-wrap:anywhere}'
    + '.rg-owner-note-act{display:flex;flex-wrap:wrap;gap:8px;align-items:center}'
    + '.rg-owner-note-act a,.rg-owner-note-act button{font:inherit;font-size:.85rem;font-weight:600;color:var(--rg-accent);background:var(--rg-surface);border:1.5px solid var(--rg-accent);border-radius:999px;padding:4px 14px;cursor:pointer;text-decoration:none}'
    + '.rg-owner-note-act button:disabled{opacity:.5;cursor:default}';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const md = s => { const d = new Date(Date.parse(s) + 9 * 3600e3); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
  const safeLink = l => (typeof l === 'string' && /^\/(?!\/)/.test(l)) ? l : null;
  const carLabel = c => c ? [c.handle_name, c.model_display_c].filter(Boolean).join(' ') : '';

  function render(box, notes, opt) {
    opt = opt || {};
    if (!document.getElementById('rgOwnerNotesCss')) { const s = el('style'); s.id = 'rgOwnerNotesCss'; s.textContent = CSS; document.head.appendChild(s); }
    box.textContent = '';
    box.className = 'rg-owner-notes';
    (notes || []).forEach(n => {
      const head = el('p', 'rg-owner-note-head', '管理人からのお知らせ（' + md(n.created_at) + '）');
      const lbl = !opt.carId ? carLabel(n.cars) : '';
      if (lbl) head.appendChild(el('span', 'rg-owner-note-car', lbl));
      const act = el('p', 'rg-owner-note-act');
      const href = safeLink(n.link);
      if (href) { const a = el('a', null, '見る'); a.href = href; act.appendChild(a); }
      const ok = el('button', null, 'わかりました'); ok.type = 'button';
      act.appendChild(ok);
      const card = el('div', 'rg-owner-note');
      card.append(head, el('p', 'rg-owner-note-body', n.body), act);
      ok.onclick = async () => {
        ok.disabled = true;
        try {
          const r = opt.onSeen ? await opt.onSeen(n.id) : null;
          if (r && r.error) { ok.disabled = false; return; }
          card.remove();
        } catch (e) { ok.disabled = false; }
      };
      box.appendChild(card);
    });
  }

  let lastKey = null;
  async function mount(box, opt) {
    try {
      const sb = opt && opt.sb; if (!box || !sb) return;
      const { data: { session } } = await sb.auth.getSession();   // ローカルの読み取り＝通信しない
      if (!session) { box.textContent = ''; lastKey = null; return; }
      const key = session.user.id + '|' + (opt.carId || '*');
      if (key === lastKey) return;                                 // トークン更新のたびに引き直さない
      let q = sb.from('owner_notes').select('id, body, link, created_at, cars(handle_name, model_display_c)').is('seen_at', null).order('created_at');
      if (opt.carId) q = q.eq('car_id', opt.carId);
      const { data, error } = await q;
      if (error || !data || !data.length) return;
      lastKey = key;
      render(box, data, { carId: opt.carId, onSeen: id => sb.rpc('owner_note_seen', { p_id: id }) });
    } catch (e) { /* 何も出さない */ }
  }
  return { mount, render };
})();
