// イベント個別ページ（/event/<slug>/）の共通の動き。py/gen_event_pages.py が各ページから読む（S3-1・2026-12-10）。
// ページごとの値（EVENT_ID・EVENT_NAME）は各ページの直前の <script> で決める。
// 「あと何日」「終了しました」は今日を基準に変わる。6時間おきの生成で焼き込むと
// 日付をまたいだ瞬間に嘘になるので、表示時に出す。
function rgCountdown() {
  var hero = document.getElementById('hero');
  var cd = document.getElementById('countdown');
  var p = hero.dataset.lastDay.split('-');
  var last = new Date(+p[0], +p[1] - 1, +p[2]);   // 開催最終日のローカル(JST)0時
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var days = Math.round((last - today) / 86400000);
  hero.classList.toggle('past', days < 0);
  if (days < 0) { cd.textContent = '終了しました'; }
  else if (days === 0) { cd.textContent = '本日開催'; }
  else if (days === 1) { cd.textContent = '明日開催'; }
  else { cd.textContent = 'あと' + days + '日'; }
  cd.hidden = false;
  return days < 0;
}
var rgIsPast = rgCountdown();
// 終わったイベントでは「ページを」共有すると明示する（下の参加者の共有スペースの写真・動画を共有するボタンに見えないように）
if (rgIsPast) { const sb = document.getElementById('shareBtn'); if (sb) sb.textContent = 'このイベントのページを共有する'; }


// ── 本文はDBの最新で上書きする（2026-11-21 ユーザー決裁「修正が入れば即時反映が基本」）──
// このHTMLは共有カード（LINE・X）と検索のために6時間おきに作り直す静的ページで、
// 書き込まれた本文はその時点のもの。主催者が編集画面で直しても次の生成まで古いまま＝
// 「保存したのに反映されない」と困惑させる。そこで開くたびにDBを読み、名前・日時・場所・
// 費用・説明・URLを置き換える（参加表明の顔ぶれと同じハイブリッド）。
// 書き出す形は Python 側の render() と同じにそろえる（片方だけ直すと見た目がずれる）。
// ⚠️ここは Python の f-string の中＝JSの正規表現・文字列のバックスラッシュは二重に書く（一重だと改行に化けて JS が止まる）。
function rgEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' }[c];
  });
}
function rgJst(ts) {   // DBのタイムスタンプ → JSTの年月日時分（Python の to_jst と同じ）
  if (!ts) return null;
  var d = new Date(ts); if (isNaN(d)) return null;
  var j = new Date(d.getTime() + 9 * 3600000);
  return { y: j.getUTCFullYear(), m: j.getUTCMonth() + 1, d: j.getUTCDate(), w: '日月火水木金土'[j.getUTCDay()],
           hh: j.getUTCHours(), mm: j.getUTCMinutes() };
}
function rgPad(n) { return (n < 10 ? '0' : '') + n; }
// 文の途中で折り返す場所を言葉の切れ目に寄せる（「す。」だけの行を作らない）。
// py/gen_event_pages.py の phrase_wbr と同じ決まり＝直すときは両方。⚠️古い iPhone で止まるので後読み (?<=) は使わない
function rgPhrase(html) {
  return html.replace(/<[^>]+>|[^<]+/g, function (t) {
    if (t[0] === '<') return t;
    return t.replace(/(?:・(?=祝）)|(?=♪))/g, function (m) { return m + '\u2060'; })   // 「祝）」「♪」だけの行を作らない
      .replace(/([、。：！？])(?=[^、。：！？）」』\s])/g, '$1\u200B')
      .replace(/([）」』])(?=[一-龠々ァ-ヶA-Za-z0-9])/g, '$1\u200B')
      .replace(/([＋・])(?=[^）」』\s\u2060]{2})/g, function (m, a, i) { return i ? a + '\u200B' : a; })
      .replace(/([^\s\u200B（「『])(?=[（「『])/g, '$1\u200B')
      .replace(/([ぁ-んー])(?=[おご][一-龠])/g, '$1\u200B')
      .replace(/([ぁ-ぉか-こさ-ん])(?=[一-龠々ァ-ヶA-Za-z0-9])(?!込)/g, '$1\u200B')
      .replace(/\u200B+/g, '<wbr>');
  });
}
// 欧文の正式名称＋（略称）の名前は、略称を次の行に置く
function rgName(html) { return html.replace(/^([\x20-\x7E]+)(（[^（）]+）)$/, '$1<br>$2'); }
async function refreshFromDb() {
  try {
    const { data: ev, error } = await supabaseClient.from('events')
      .select('event_name, event_date, event_date_end, location, fee, url, description, target_car_type')
      .eq('id', EVENT_ID).maybeSingle();
    if (error || !ev) return;   // 読めなければ書き込み済みの内容のまま
    const s = rgJst(ev.event_date); if (!s) return;
    const en = rgJst(ev.event_date_end);
    const hasTime = !(s.hh === 0 && s.mm === 0);   // JST 00:00 ちょうど＝開催時刻の入力なし
    let hero = '<div class="hero-y">' + s.y + '年</div>'
      + '<div class="hero-d">' + s.m + '月' + s.d + '日<span class="wd">（' + s.w + '）</span></div>';
    if (en && !(en.y === s.y && en.m === s.m && en.d === s.d))
      hero += '<div class="hero-sub">' + rgEsc('〜 ' + en.m + '月' + en.d + '日（' + en.w + '）') + '</div>';
    if (hasTime) hero += '<div class="hero-sub">' + rgPad(s.hh) + ':' + rgPad(s.mm) + '〜</div>';
    document.getElementById('heroDate').innerHTML = hero;
    const last = en || s;
    document.getElementById('hero').dataset.lastDay = last.y + '-' + rgPad(last.m) + '-' + rgPad(last.d);
    rgIsPast = rgCountdown();

    const badge = ev.target_car_type === '500' ? '<span class="badge b500">500</span>'
      : ev.target_car_type === '126' ? '<span class="badge b126">126</span>' : '';
    EVENT_NAME = ev.event_name || 'イベント';
    document.getElementById('evName').innerHTML = rgName(rgEsc(EVENT_NAME)) + badge;

    let rows = '';
    [['開催場所', ev.location], ['費用', ev.fee]].forEach(function (kv) {
      if (kv[1]) rows += '<div class="row"><span class="lbl">' + rgEsc(kv[0]) + '</span><div class="val">'
        + rgPhrase(rgEsc(kv[1]).replace(/区(?=[一-龠])/g, '区<wbr>').replace(/\n/g, '<br>')) + '</div></div>';
    });
    const loc = (ev.location || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    if (loc.length) rows += '<a class="btn btn-map" href="https://www.google.com/maps/search/?api=1&amp;query='
      + encodeURIComponent(loc.join(' ')) + '" target="_blank" rel="noopener">Googleマップで開く</a>';
    document.getElementById('evRows').innerHTML = rows;

    let desc = '';
    if (ev.description) {
      desc = rgEsc(ev.description).replace(/\n/g, '<br>')
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener nofollow">$1</a>');
      desc = '<div class="desc">' + rgPhrase(desc) + '</div>';
    }
    document.getElementById('evDesc').innerHTML = desc;

    let link = '';
    if (ev.url && /^https?:\/\//i.test(ev.url)) {   // http(s) 以外は href に書き出さない
      let host = '';
      try { host = new URL(ev.url).host.replace('www.', ''); } catch (e) {}
      link = '<a class="btn btn-ext" href="' + rgEsc(ev.url) + '" target="_blank" rel="noopener nofollow">詳しい情報を見る</a>'
        + '<p class="ext-host">' + rgEsc(host) + '</p>';
    }
    document.getElementById('evLink').innerHTML = link;
  } catch (e) { /* 失敗しても書き込み済みの内容が見えているので何もしない */ }
}
refreshFromDb();

// 共有。スマホでは共有シート（LINE等が並ぶ）、対応していない環境ではリンクをコピーする。
// alert を出さずボタンの文字で結果を伝える＝押した指の近くで完結し、閉じる操作が要らない。
// 配るURLは canonical と同じ /event/<slug>/ に固定する（クエリやハッシュが付いた状態で
// 共有されると、同じページが別URLとして出回りSNSのシェア数も分散するため）。
function shareThisEvent() {
  const url = location.origin + location.pathname;
  const btn = document.getElementById('shareBtn');
  if (navigator.share) {
    navigator.share({ title: EVENT_NAME, url: url }).catch(function () {});
    return;   // 共有をやめた場合も含め、ここで完了
  }
  navigator.clipboard.writeText(url).then(function () {
    const before = btn.textContent;
    btn.textContent = 'リンクをコピーしました';
    setTimeout(function () { btn.textContent = before; }, 2000);
  }).catch(function () {
    prompt('このリンクをコピーしてください:', url);
  });
}

let currentUser = null;
let myCarId = null;
let myCarHandle = null;

// 参加表明のあとに外部の申し込みフォームへ案内するイベントだけ、ここに足す（載せていないイベントの表示は変わらない）。
// url＝Googleフォームの回答用URL（…/viewform）／handleEntry＝ハンドルネーム欄の番号（entry.数字）。
const EVENT_FORMS = {
  'EVT_1798517819000': { url: 'https://docs.google.com/forms/d/e/1FAIpQLSdc1-ZuCexFTL71dBHT0mSX_203Q7KcFmtuho9kbmseADxVQQ/viewform', handleEntry: 'entry.1413479534' },
};

function formUrl(form){
  const u = new URL(form.url);
  if (form.handleEntry && myCarHandle) {
    u.searchParams.set('usp', 'pp_url');
    u.searchParams.set(form.handleEntry, myCarHandle);
  }
  return u.href;
}
// 入口を2つに分ける。登録済みのオーナー＝参加表明から／未登録の方・テーマ車種以外の方＝フォームへ直接。
// 車両を登録した人がログインしている間は分ける必要がないので、どちらの見出しも出さない。
// 申し込みが必要なイベントなので「見に行く」は隠す（.has-form）。
function updateFormGuest(form){
  const joinBtn = document.getElementById('joinBtn');
  joinBtn.parentElement.classList.add('has-form');
  let own = document.getElementById('formOwner');
  if (currentUser) { if (own) own.remove(); }
  else if (!own) {
    own = document.createElement('p');
    own.id = 'formOwner';
    own.className = 'form-who';
    own.textContent = 'Registro500/126に登録済みのオーナーはこちら';
    joinBtn.before(own);
  }
  let g = document.getElementById('formGuest');
  if (myCarId) { if (g) g.remove(); return; }
  if (g) return;
  g = document.createElement('div');
  g.id = 'formGuest';
  const p = document.createElement('p');
  p.className = 'form-who';
  p.textContent = '未登録の方・テーマ車種以外のお車の方はこちら';
  const a = document.createElement('a');
  a.className = 'btn-join joined';
  a.href = form.url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = '申し込みフォームへ進む';
  g.append(p, a);
  document.getElementById('joinHint').after(g);
}
// 「参加する」を表明した人にだけ、ボタンのすぐ下へ案内を出す
function updateFormStep(joined){
  const form = EVENT_FORMS[EVENT_ID];
  if (form) updateFormGuest(form);
  let box = document.getElementById('formStep');
  if (!form || !joined) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = 'formStep';
    box.className = 'form-step';
    const p = document.createElement('p');
    p.textContent = 'あと1つ、参加申し込みをお願いします';
    const a = document.createElement('a');
    a.className = 'btn-join';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = '申し込みフォームへ進む';
    box.append(p, a);
    document.getElementById('joinBtn').after(box);
  }
  box.querySelector('a').href = formUrl(form);
}

// ── ログインモーダルを開く・閉じる。中のログイン欄（メールの確認コード）は共通の rg-login.js ──
let loginUi = null;
function openLoginModal(){
  // 成功 → onAuthStateChange が参加ボタンを更新。モーダルを閉じる
  if (!loginUi) loginUi = RG.login.mount('rgLogin', { sb: supabaseClient, google: false, onVerified: closeLoginModal });
  loginUi.loadSaved();
  const m = document.getElementById('loginModal'); if (m) m.style.display = 'flex';
}
function closeLoginModal(){
  const m = document.getElementById('loginModal'); if (m) m.style.display = 'none';
  if (loginUi) loginUi.reset();
}

// ── 参加表明。event_participants は匿名読み取り可（一覧ページと同じ扱い）──
async function checkMyCar(user){
  // 2026-02 以前に登録してまだ結び付いていない車（owner_user_id が空）を、登録アドレスで自分のアカウントへ結び付ける。
  // 他のページ（index・edit など）と同じ。これが無いと、イベントページから初めてログインした人に参加ボタンが出なかった（2026-11-24）。
  try { await supabaseClient.rpc('link_owner_car'); } catch (e) { console.error(e); }
  try {
    const { data: cars } = await supabaseClient.from('cars')
      .select('document_id, handle_name').eq('owner_user_id', user.id);
    if (cars && cars.length > 0) { myCarId = cars[0].document_id; myCarHandle = cars[0].handle_name; }
    else { myCarId = null; myCarHandle = null; }
  } catch (e) { myCarId = null; myCarHandle = null; }
}

function updateJoinButton(rows){
  const btn = document.getElementById('joinBtn');
  const wbtn = document.getElementById('watchBtn');
  const hint = document.getElementById('joinHint');
  if (!btn || rgIsPast) return;  // 終了したイベントには参加ボタンを出さない
  hint.style.display = 'none';
  updateFormStep(false);
  if (!currentUser) {
    btn.textContent = '✋ 参加する';
    btn.classList.remove('joined');
    btn.onclick = openLoginModal;
    btn.style.display = 'block';
    wbtn.textContent = '👀 見に行く';
    wbtn.classList.remove('joined');
    wbtn.onclick = openLoginModal;
    wbtn.style.display = 'block';
    return;
  }
  // 参加表明は車ごとに記録するため、車両が未登録なら登録を促す。
  if (!myCarId) {
    btn.style.display = 'none';
    wbtn.style.display = 'none';
    hint.innerHTML = '愛車を登録すると参加表明できます。<a href="/edit">車両を登録する</a>';
    hint.style.display = 'block';
    return;
  }
  const mine = rows.find((r) => r.car_id === myCarId);
  const myMode = mine ? (mine.mode === 'watch' ? 'watch' : 'join') : '';
  btn.textContent = myMode === 'join' ? '✅ 参加予定です' : '✋ 参加する';
  btn.classList.toggle('joined', myMode === 'join');
  updateFormStep(myMode === 'join');
  btn.onclick = () => setMode('join');
  btn.style.display = 'block';
  wbtn.textContent = myMode === 'watch' ? '✅ 見に行く予定です' : '👀 見に行く';
  wbtn.classList.toggle('joined', myMode === 'watch');
  wbtn.onclick = () => setMode('watch');
  wbtn.style.display = 'block';
}

// 参加した人の車のメイン写真と今のハンドルネーム。写真はトップの一覧と同じ小さな写真（card-thumbs/）を使い、
// 対応表に無い車（登録したばかりなど）は元の写真。読めなければ名前だけで出す（参加者の表示は止めない）。
let rgCardThumbs = null;
async function fetchPartCars(rows){
  const ids = [...new Set(rows.map((r) => r.car_id).filter((id) => id && id !== 'ADMIN'))];
  if (!ids.length) return {};
  try {
    if (!rgCardThumbs) rgCardThumbs = fetch('/card-thumbs/map.json').then((r) => r.ok ? r.json() : {}).catch(() => ({}));
    const [{ data }, thumbs] = await Promise.all([
      supabaseClient.from('cars').select('document_id, handle_name, photo_main').in('document_id', ids),
      rgCardThumbs
    ]);
    const map = {};
    for (const c of data || []) {
      const t = c.photo_main && thumbs[c.photo_main];
      map[c.document_id] = { name: c.handle_name, photo: c.photo_main || '', src: t ? '/card-thumbs/' + t : (c.photo_main || '') };
    }
    return map;
  } catch (e) { console.error(e); return {}; }
}

function partPhoto(car){
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  // 小さな写真が駄目なら元の写真へ、それも駄目なら No Image へ
  img.onerror = () => {
    if (car && car.photo && img.getAttribute('src') !== car.photo) img.src = car.photo;
    else { img.onerror = null; img.src = NO_IMAGE_URL; }
  };
  img.src = (car && car.src) || NO_IMAGE_URL;
  return img;
}

async function refreshParticipants(){
  const box = document.getElementById('participants');
  const head = document.getElementById('joinHead');
  try {
    // 並びは参加表明した順。指定しないと索引の順＝登録番号の文字順
    // （DOC_1, DOC_10, DOC_102 …）で返ってくる（2026-11-20 実測）。
    const q = (cols) => supabaseClient.from('event_participants')
      .select(cols).eq('event_id', EVENT_ID)
      .order('created_at', { ascending: true }).order('id', { ascending: true });
    let { data: rows, error } = await q('car_id, handle_name, mode');
    if (error) ({ data: rows, error } = await q('car_id, handle_name'));   // mode 列が無い間
    if (error) throw error;
    const list = rows || [];
    const cars = await fetchPartCars(list);
    const joins = list.filter((r) => r.mode !== 'watch');
    const watches = list.filter((r) => r.mode === 'watch');
    // 写真と名前から愛車のページへ行けるようにする。オーナー同士が繋がるための
    // 導線で、ここがこのサイトの本筋（検索流入はあくまで副次的）。
    // 同じタブで開くので、detail 側の戻るボタン（fab-nav.js）でも
    // ブラウザの戻るでも、このイベントページへ帰ってこられる。
    // car_id が 'ADMIN' の行は車両を持たない参加者なのでリンクにしない。
    const pills = (group) => {
      const wrap = document.createElement('div');
      wrap.className = 'names';
      for (const row of group) {
        const linkable = row.car_id && row.car_id !== 'ADMIN';
        const el = document.createElement(linkable ? 'a' : 'span');
        el.className = 'name';
        if (linkable) el.href = '/detail?doc=' + encodeURIComponent(row.car_id);
        const car = cars[row.car_id];
        if (linkable) el.appendChild(partPhoto(car));
        el.appendChild(document.createTextNode((car && car.name) || row.handle_name || '(名称未設定)'));
        wrap.appendChild(el);
      }
      return wrap;
    };
    head.textContent = joins.length ? joins.length + '人が参加' + (rgIsPast ? 'しました' : '予定') : '参加予定';
    if (list.length === 0) {
      box.textContent = rgIsPast ? '参加表明はありませんでした。' : 'まだ参加表明はありません。';
      box.className = 'muted';
    } else {
      box.className = '';
      box.innerHTML = '';
      const groups = [['✋ 参加', joins], ['👀 見に行く', watches]].filter((g) => g[1].length);
      for (const [label, group] of groups) {
        const g = document.createElement('div');
        g.className = 'join-group';
        // 見に行く人がいるときだけ見出しを付ける（参加だけのページは従来と同じ見た目）
        if (watches.length) {
          const l = document.createElement('div');
          l.className = 'join-group-label';
          l.textContent = label;
          g.appendChild(l);
        }
        g.appendChild(pills(group));
        box.appendChild(g);
      }
    }
    updateJoinButton(list);
  } catch (err) {
    box.textContent = '参加者の読み込みに失敗しました。';
  }
}

async function setMode(mode){
  const btn = document.getElementById('joinBtn');
  const wbtn = document.getElementById('watchBtn');
  if (!myCarId) return;   // 車両未登録には上で案内を出しており、ここへは来ない
  btn.disabled = true; wbtn.disabled = true;
  try {
    let r = await supabaseClient.from('event_participants')
      .select('id, mode').eq('event_id', EVENT_ID).eq('car_id', myCarId).maybeSingle();
    if (r.error) r = await supabaseClient.from('event_participants')
      .select('id').eq('event_id', EVENT_ID).eq('car_id', myCarId).maybeSingle();   // mode 列が無い間
    const existing = r.data;
    // 同じ種別をもう一度押すと取り消し。ちがう種別なら入れ替える（UPDATE のポリシーは無いので delete → insert）
    if (existing) {
      const { error } = await supabaseClient.from('event_participants').delete().eq('id', existing.id);
      if (error) throw error;
    }
    if (!existing || (existing.mode === 'watch' ? 'watch' : 'join') !== mode) {
      const row = { event_id: EVENT_ID, car_id: myCarId, handle_name: myCarHandle || 'オーナー' };
      if (mode === 'watch') row.mode = 'watch';   // 「参加」は mode を送らない（既定値 join）
      const { error } = await supabaseClient.from('event_participants').insert([row]);
      if (error) throw error;
    }
    await refreshParticipants();
  } catch (e) {
    // 失敗の理由を握りつぶさない（2026-10-02 参加表明の 42501 が「通信エラー」としか出なかったため）
    console.error(e);
    const code = e && e.code ? String(e.code) : '';
    if (code === '42501') alert('権限が確認できず保存できませんでした。ログインし直してから、もう一度お試しください。解決しない場合は管理者へお知らせください（コード: 42501）');
    else if (code === '23505') alert('すでに参加表明済みです。ページを再読み込みしてください。');
    else if (e instanceof TypeError) alert('通信できませんでした。電波の良い場所で、もう一度お試しください。');
    else alert('通信エラーが発生しました' + (code ? '（コード: ' + code + '）' : ''));
  } finally {
    btn.disabled = false;
    wbtn.disabled = false;
  }
}

// 参加者限定の共有（動画・写真）は /event-member.js（refreshMemberVideos）

supabaseClient.auth.onAuthStateChange((event, session) => {
  const user = session ? session.user : null;
  currentUser = user;
  (async () => {
    if (user) await checkMyCar(user); else { myCarId = null; myCarHandle = null; }
    await refreshParticipants();
    if (window.refreshMemberVideos) await refreshMemberVideos();
  })();
});
refreshParticipants();
