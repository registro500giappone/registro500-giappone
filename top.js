/*
 * トップページ（/ と /126/）の共通スクリプト（S3-2・2026-12-10）。
 * 以前は index.html と 126/index.html の末尾に同じ JS をほぼ二重に持っていた。
 * ページごとの違いは、読み込む直前に各 HTML が置く window.RG_TOP だけで切り替える：
 *   carType（'500'|'126'）・cacheKey・share（共有の文面）・activityHref・gaExtra（GA4 に足す項目）
 * ⛔メニュー・フッターなどの HTML は2枚のまま（導線を1文字も変えない）。
 * ⛔通常の <script>（defer なし）で、以前インラインだった位置に置く＝実行の順番を変えない。
 */
const RG_TOP = window.RG_TOP;
const IS126 = RG_TOP.carType === '126';

    document.addEventListener('DOMContentLoaded', function() {
      var dropdown = document.querySelector('.dropdown');
      if (dropdown) {
        var trigger = dropdown.querySelector('.btn-secondary');
        function toggleDropdown(open) {
          var isOpen = typeof open === 'boolean' ? open : !dropdown.classList.contains('open');
          dropdown.classList.toggle('open', isOpen);
          if (trigger) trigger.setAttribute('aria-expanded', isOpen);
        }
        if (trigger) {
          trigger.addEventListener('click', function(e) {
            e.stopPropagation();
            toggleDropdown();
          });
          trigger.addEventListener('keydown', function(e) {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDropdown(); }
            if (e.key === 'Escape') toggleDropdown(false);
          });
        }
        document.addEventListener('click', function() { toggleDropdown(false); });
        document.addEventListener('keydown', function(e) { if (e.key === 'Escape') toggleDropdown(false); });
        // 見出しの開閉。状態は {data-group: true/false} で端末に覚える（無ければ data-default-open の見出しだけ開く）
        var OPEN_KEY = 'menu_open_groups';
        var openState = {};
        try { openState = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') || {}; } catch (_) {}
        dropdown.querySelectorAll('.menu-group-heading').forEach(function(h) {
          var key = h.closest('.menu-section').dataset.group;
          function setOpen(isOpen) {
            h.setAttribute('aria-expanded', isOpen);
            h.nextElementSibling.classList.toggle('open', isOpen);
          }
          setOpen(key in openState ? !!openState[key] : h.hasAttribute('data-default-open'));
          h.addEventListener('click', function(e) {
            e.stopPropagation();  // メニュー全体を閉じない
            var isOpen = h.getAttribute('aria-expanded') !== 'true';
            setOpen(isOpen);
            openState[key] = isOpen;
            try { localStorage.setItem(OPEN_KEY, JSON.stringify(openState)); } catch (_) {}
            try { gtag('event', 'menu_group_toggle', Object.assign({menu_group: key, open: isOpen ? 1 : 0}, RG_TOP.gaExtra)); } catch (_) {}
          });
        });
        // 項目のクリック：閉じる＋GA4 menu_click（どの区分の何が、ログイン中か否かで押されたか）
        dropdown.querySelectorAll('.dropdown-content a, .dropdown-content button:not(.menu-group-heading)').forEach(function(el) {
          el.addEventListener('click', function() {
            toggleDropdown(false);
            var sec = el.closest('.menu-section');
            try {
              gtag('event', 'menu_click', {
                menu_item: el.getAttribute('href') || el.id || el.textContent.trim().slice(0, 40),
                menu_group: sec ? sec.dataset.group : 'top',
                member: dropdown.classList.contains('is-member') ? 1 : 0,
                ...RG_TOP.gaExtra,
                transport_type: 'beacon'
              });
            } catch (_) {}
          });
        });
      }
    });
  

    const esc = RG.esc;
    let carsData = [];

    // 一覧のカードは小さな写真（card-thumbs/・py/build_card_thumbs.py が毎朝焼く）を出す（2026-11-12）。
    // 元の写真は1枚130〜400KBで、灰色のカードが数秒並んでいた。対応表に無い写真（焼く前の新しい登録など）は元のURLのまま。
    let CARD_THUMBS = null;
    function cardImg(url) {
      const t = url && CARD_THUMBS && CARD_THUMBS[url];
      return t ? '/card-thumbs/' + t : (url || NO_IMAGE_URL);
    }
    // 小さな写真が読めなければ元の写真へ、元の写真も駄目なら No Image へ
    function cardImgErr(img) {
      const orig = img.dataset.orig;
      if (orig && img.getAttribute('src') !== orig && img.getAttribute('src').startsWith('/card-thumbs/')) img.src = orig;
      else { img.onerror = null; img.src = NO_IMAGE_URL; }
    }
    // 対応表が描画より後に届いたとき（端末に控えた一覧で先に描いた場合）は、まだ読み終えていない写真だけ差し替える
    fetch('/card-thumbs/map.json').then(r => r.ok ? r.json() : null).then(m => {
      if (!m) return;
      CARD_THUMBS = m;
      document.querySelectorAll('img.car-image[data-orig]').forEach(img => {
        const t = cardImg(img.dataset.orig);
        if (t.startsWith('/card-thumbs/') && img.getAttribute('src') !== t && !img.complete) img.src = t;
      });
    }).catch(() => {});
    const CACHE_KEY = RG_TOP.cacheKey;
    let lastFetchTime = 0;

    // バックグラウンドから前面復帰時に最新データを取得（30秒デバウンス付き）
    // iPhoneのPWAではreload()が効かないためfetchCars()を直接呼ぶ
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastFetchTime > 30 * 1000) { fetchCars(); }
      }
    });

    // bfcache対策: ブラウザの戻るボタンで復元された場合にデータを再取得
    window.addEventListener('pageshow', function(event) {
      if (event.persisted) { fetchCars(); checkNewsBadge(); }
    });

    async function forceReload() {
      // iOSのSafari PWAではreload()が効かないため、キャッシュバスティング付き遷移を使う
      const loadingEl = document.getElementById('loading');
      loadingEl.innerText = '読み込んでいます...';
      loadingEl.style.display = 'block';

      // SW更新チェック: 待機中の新SWがあればアクティベート
      // → controllerchange でページが自動リロードされ最新版に
      try {
        const reg = window.__swRegistration;
        if (reg) {
          await reg.update().catch(() => {});
          const waiting = reg.waiting;
          if (waiting && navigator.serviceWorker.controller) {
            waiting.postMessage({ type: 'SKIP_WAITING' });
            // controllerchange が走ってリロードされるのでここで終了
            return;
          }
        }
      } catch (e) { /* SW未対応環境はスキップしてデータ再取得に進む */ }

      // 新SW待機なし＝SWは最新化済みの可能性が高いが、
      // メニュー等の静的HTML部分はページロード時点のままなので、
      // キャッシュバスティング付きURLへ再ナビゲーションして確実に最新HTMLを取得する
      // （PWA standaloneモードではlocation.reload()が効かない端末があるため、
      //   新規ナビゲーション扱いになるクエリパラメータ付き遷移を使う）
      window.location.href = window.location.pathname + '?_r=' + Date.now();
    }

    function shareSite() {
      // 利用者がSNSへ投稿する文面。og:description と同じ役割なので文言を揃える。
      const shareData = RG_TOP.share;
      RG.shareSite(shareData);  // まずトップの QR → 送る・コピー（rg-share.js・2026-11-21）
    }

    async function initApp() {
      const localData = localStorage.getItem(CACHE_KEY);
      if (localData) {
        try {
          carsData = JSON.parse(localData);
          renderCars(document.getElementById('sortSelect').value);
          updateCarCount();
          document.getElementById('loading').style.display = 'none';
        } catch (e) { console.error(e); }
      }
      fetchCars();
      checkNewsBadge();
      checkPageBadges();
      loadLatestPostForBand();
      initAuth();
      // 500 のトップだけ：126 の一覧を先読みして 126 トップの初回表示を速くする。fetchCars()との競合を避けるため5秒遅延
      if (!IS126) setTimeout(() => prefetch126Data(), 5000);
    }

async function fetchCars() {
    lastFetchTime = Date.now();
    const TIMEOUT_MS = 5000;

    // 最大2回試行。1回目がタイムアウトしたら（トークンの更新で詰まっている疑い）、
    // ログインに触れない読み込み専用の接続で取り直す。⛔ログインの記録は消さない
    // （以前は sb-* を消していた＝電波の弱いスマホで数時間おきにログアウトさせていた・2026-11-16 修正）。
    let fetchClient = supabaseClient;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const timeout = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('接続タイムアウト（' + (TIMEOUT_MS/1000) + '秒）')), TIMEOUT_MS)
        );
        const query = fetchClient
          .from('cars')
          .select(`
            PhotoMain:photo_main,
            Model_DisplayC:model_display_c,
            Year:year,
            Prefecture:prefecture,
            HandleName:handle_name,
            DocumentID:document_id,
            updatedAt:updated_at,
            createdAt:created_at,
            last_update_date,
            IsSold:is_sold
          `)
          .eq('car_type', RG_TOP.carType);

        const { data, error } = await Promise.race([query, timeout]);

        if (error) throw error;

        if (data) {
          carsData = data;
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(data));
            localStorage.setItem(CACHE_KEY + '_ts', Date.now().toString());
          } catch(e) {}
          renderCars(document.getElementById('sortSelect').value);
          updateCarCount();
        }
        document.getElementById('loading').style.display = 'none';
        hideDataErrorBanner();
        if (attempt === 2) {
          // 読み込み専用の接続で取り直せたことを残す
          console.info('[Auth] 読み込み専用の接続で取り直せました');
        }
        return true;
      } catch (e) {
        console.error(`Supabase読込エラー (試行${attempt}/2):`, e);

        const isTimeout = /タイムアウト/.test(e?.message || '');
        if (attempt === 1 && isTimeout) {
          console.warn('[Auth] タイムアウトのため、ログインに触れない接続で取り直します');
          try {
            fetchClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY,
              { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'r500-fetch-anon' } });
          } catch (clearErr) {
            console.error('読み込み用の接続を作れませんでした:', clearErr);
          }
          continue; // 次の試行へ
        }

        // 最終失敗
        const loadingEl = document.getElementById('loading');
        if (carsData.length === 0) {
          loadingEl.style.display = 'block';
          loadingEl.innerText = "エラー: " + (e?.message || 'データの取得に失敗しました');
        } else {
          loadingEl.style.display = 'none';
        }
        showDataErrorBanner(e);
        return false;
      }
    }
    return false;
  }

  // ========== データ取得エラーバナー制御 ==========
  function showDataErrorBanner(err) {
    const banner = document.getElementById('dataErrorBanner');
    const msg = document.getElementById('dataErrorMsg');
    if (!banner) return;
    if (msg) {
      const reason = (err && err.message) ? err.message : '通信に失敗しました';
      msg.textContent = '最新データ取得失敗: ' + reason;
    }
    banner.style.display = 'block';
  }

  function hideDataErrorBanner() {
    const banner = document.getElementById('dataErrorBanner');
    if (banner) banner.style.display = 'none';
  }

  async function retryFetchCars() {
    hideDataErrorBanner();
    const loadingEl = document.getElementById('loading');
    if (loadingEl) {
      loadingEl.innerText = '再取得中...';
      loadingEl.style.display = 'block';
    }
    await fetchCars();
  }

  function clearSessionAndReload() {
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith('sb-') || k === CACHE_KEY || k === CACHE_KEY + '_ts')
        .forEach(k => localStorage.removeItem(k));
      sessionStorage.clear();
    } catch (e) {
      console.error('セッション削除失敗:', e);
    }
    window.location.reload();
  }

  function prefetch126Data() {
    try {
      supabaseClient
        .from('cars')
        .select(`
          PhotoMain:photo_main,
          Model_DisplayC:model_display_c,
          Year:year,
          Prefecture:prefecture,
          HandleName:handle_name,
          DocumentID:document_id,
          updatedAt:updated_at,
          last_update_date,
          IsSold:is_sold
        `)
        .eq('car_type', '126')
        .then(function(result) {
          if (!result.error && result.data) {
            try { localStorage.setItem('registro126_local_data', JSON.stringify(result.data)); } catch(e) {}
          }
        });
    } catch(e) {}
  }

// news.date は 'YYYY-MM-DD' 想定だが、過去データに 'YYYY.MM.DD' 形式が混じる（news.html でも置換している）
    function parseNewsDate(dateStr) {
      const m = /^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/.exec(String(dateStr || ''));
      return m ? { y: +m[1], mo: +m[2] - 1, d: +m[3] } : null;
    }

    // お知らせの最新1件を取得し、メニュー内の赤丸とトップの帯の1行目を「1回の通信」でまかなう。
    // 車種の絞り込みは news.html:111 と同じ許可方式（both・自車種・null）に揃える。
    // ← 揃えないと、126限定のお知らせで500トップの赤丸だけ点灯し、/news を開いても該当記事が無い状態になる。
    async function checkNewsBadge() {
      try {
        // JST (UTC+9) で今日の日付を取得（UTC使用だと0〜9時台に前日扱いになるバグを防ぐ）
        const jstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
        const today = jstNow.toISOString().split('T')[0];
        const { data, error } = await supabaseClient
          .from('news')
          .select('date, title')
          .or(`target_car_type.eq.both,target_car_type.eq.${RG_TOP.carType},target_car_type.is.null`)
          .not('date', 'is', null)
          .lte('date', today)
          .order('date', { ascending: false })
          .order('id', { ascending: false })
          .limit(1);

        if (error || !data || !data.length) return;
        const latest = data[0];
        const parts = parseNewsDate(latest.date);
        if (!parts) return;

        const postedMs = Date.UTC(parts.y, parts.mo, parts.d) - 9 * 60 * 60 * 1000; // JST 0時を実時刻に直す
        const diff = Math.ceil((Date.now() - postedMs) / (1000 * 60 * 60 * 24));

        if (diff <= 7) document.getElementById('newsBadge').style.display = 'inline-block';

        // 帯に出すのは30日以内のものだけ。古い告知を居座らせないための鮮度の担保で、
        // 空いた場合は2行目（みんなの動き）だけの1行になる。
        if (diff <= 30 && latest.title) {
          const el = document.getElementById('topBandNews');
          const dot = diff <= 7 ? '<span class="news-badge"></span>' : '';
          el.innerHTML = `<span class="top-band-line-text">📢 ${parts.mo + 1}/${parts.d} ${esc(latest.title)}</span>`
                       + `<span class="top-band-line-suffix">${dot}</span>`;
          el.style.display = 'flex';
          document.getElementById('topBand').style.display = 'block';
        }
      } catch (e) { /* 静かに失敗（トップ表示をブロックしない） */ }
    }
    function checkPageBadges() {
      document.querySelectorAll('a[data-updated]').forEach(link => {
        const updated = new Date(link.dataset.updated + 'T00:00:00+09:00');
        const diff = Math.ceil((Date.now() - updated.getTime()) / (1000 * 60 * 60 * 24));
        if (diff <= 7) {
          const badge = link.querySelector('.page-badge');
          if (badge) badge.style.display = 'inline-block';
        }
      });
    }
    function parseDocNumber(id) { const m = /^DOC_(\d+)$/.exec(String(id)); return m ? parseInt(m[1], 10) : 0; }

    // ===== 「今」の帯：お知らせ・みんなの動き =====
    // どんなDateオブジェクトからもJSTの日付・時刻の内訳を取り出す（ブラウザのタイムゾーンに依存しない）
    function toJstParts(dateObj) {
      const jst = new Date(dateObj.getTime() + 9 * 60 * 60 * 1000);
      return { y: jst.getUTCFullYear(), mo: jst.getUTCMonth(), d: jst.getUTCDate(), hh: jst.getUTCHours(), mm: jst.getUTCMinutes() };
    }

    // 帯に載せる長文（経験談の本文など）を1行分に潰す。
    // CSS側でも省略するが、DOMに数百文字を流し込まないための足切り。
    function trimForBand(s, max) {
      const flat = String(s || '').replace(/\s+/g, ' ').trim();
      const n = max || 34;
      return flat.length > n ? flat.slice(0, n) + '…' : flat;
    }

    // 帯の2行目＝「オーナーの更新情報」（/activity）の1行目と同じもの。
    // 行の組み立ては activity-feed.js に一本化してある（帯と一覧で選び方がずれないように）。
    // 押すと一覧へ行く。新規登録は一覧にも入らない（左上の新着カードと重複するため）。
    let bandPost = null;        // 一覧の1行目（無ければ null）
    let bandPostLoaded = false; // 取得を試み終えたか（失敗時も true）

    // 帯は表示を急がないので、共通スクリプトは要るときに読み込む
    function loadActivityFeedScript() {
      if (window.ActivityFeed) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/activity-feed.js?v=6';
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }

    async function loadLatestPostForBand() {
      try {
        await loadActivityFeedScript();
        const rows = await ActivityFeed.load(30);  // お知らせ行と同じ30日の鮮度制限
        bandPost = rows[0] || null;
      } catch (e) {
        bandPost = null;
      } finally {
        bandPostLoaded = true;
        renderActivityLineForBand();
      }
    }

    function renderActivityLineForBand() {
      try {
        if (!bandPostLoaded) return;
        const el = document.getElementById('topBandActivity');
        if (!bandPost) { el.style.display = 'none'; return; }

        const d = ActivityFeed.describe(bandPost, 34);
        const p = toJstParts(new Date(bandPost.at));
        const days = Math.ceil((Date.now() - new Date(bandPost.at).getTime()) / (1000 * 60 * 60 * 24));
        // 引用のある行（ストーリー・経験談）は、帯の幅に収まるよう「◯◯さん「本文」」の形にする
        const name = ActivityFeed.esc(bandPost.car.handle_name || bandPost.car.model_display_c || 'オーナー');
        const text = d.quote ? `${name}さん${d.quote}` : d.what;
        el.innerHTML = `<span class="top-band-line-text">${d.icon} ${p.mo + 1}/${p.d} ${text}</span>`
                     + `<span class="top-band-line-suffix">${days <= 7 ? '<span class="news-badge"></span>' : ''}</span>`;  // お知らせ行と同じ7日以内は赤丸
        // 帯の行はどの種類でも更新情報の一覧へ（2026-11-01 ユーザー指示＝工具の行も /tools へ直行させない）
        el.href = RG_TOP.activityHref;
        // 帯から一覧へ来た数を見分けるため（一覧の行は from=list）。行の種類も一緒に送る（2026-11-04）
        el.dataset.kind = bandPost.kind;
        if (!el.dataset.tracked) {
          el.dataset.tracked = '1';
          el.addEventListener('click', () => { if (typeof gtag === 'function') gtag('event', 'activity_click', { kind: el.dataset.kind, from: 'band' }); });
        }
        el.style.display = 'flex';
        document.getElementById('topBand').style.display = 'block';
      } catch (e) { /* 静かに失敗（トップ表示をブロックしない） */ }
    }

    // ログインユーザー情報
    let currentUser = { uid: null, docId: null };
    let userRelations = {}; // { "DOC_123": "want", "DOC_456": "met" }
    let isAuthInitialized = false; // 認証初期化完了フラグ

    // 認証初期化 (Supabase Auth)
    async function initAuth() {
      console.log("initAuth started (Supabase)");
      try {
        supabaseClient.auth.onAuthStateChange((event, session) => {
          console.log("AuthStateChanged:", session ? "Logged in" : "Logged out");
          const user = session?.user ?? null;
          // onAuthStateChange のコールバック内で supabase 呼び出しを直接 await すると
          // 認証ロックでデッドロックするため、setTimeout で遅延実行する
          setTimeout(async () => {
            if (user) {
              await supabaseClient.rpc('link_owner_car');
            }
            await setSession(user);
            isAuthInitialized = true;
          }, 0);
        });
      } catch (e) {
        console.error("initAuth exception:", e);
        isAuthInitialized = true;
      }
    }

    // ログインモーダルを開く・閉じる。中のログイン欄（メールの確認コード／Google）は共通の rg-login.js。
    let loginUi = null;
    function openLoginModal() {
      // 成功 → onAuthStateChange がログイン処理を実行。モーダルを閉じる
      if (!loginUi) loginUi = RG.login.mount('rgLogin', { sb: supabaseClient, onVerified: closeLoginModal });
      if (loginUi) loginUi.loadSaved();
      const m = document.getElementById('loginModal'); if (m) m.style.display = 'flex';
    }
    function closeLoginModal() {
      const m = document.getElementById('loginModal'); if (m) m.style.display = 'none';
      // 次回開いたときのためメール入力の段に戻す
      if (loginUi) loginUi.reset();
    }

    // ログアウト処理
    function logout() {
      // signOut を待たずに即座にセッション削除 → リロード
      // この端末だけ（'global' だと PC で押すとスマホのログインまで切れる・2026-11-16）
      supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
      Object.keys(localStorage).forEach(key => {
        if (key.startsWith('sb-')) localStorage.removeItem(key);
      });
      sessionStorage.clear();
      window.location.href = window.location.pathname;
    }

    // 管理人からのお知らせ（ログイン中の本人にだけ・未ログインでは問い合わせない）
    function mountOwnerNotes(opt) {
      const slot = document.getElementById('ownerNotesSlot'); if (!slot) return;
      const go = () => window.RGOwnerNotes && RGOwnerNotes.mount(slot, Object.assign({ sb: supabaseClient }, opt || {}));
      if (window.RGOwnerNotes) go(); else window.addEventListener('DOMContentLoaded', go);
    }

    async function setSession(user) {
      document.getElementById('joinTop')?.toggleAttribute('hidden', !!user);
      const loginBtn = document.getElementById('menuLoginBtn');
      const logoutBtn = document.getElementById('menuLogoutBtn');
      const userInfo = document.getElementById('menuUserInfo');

      const partsBtn = document.getElementById('menuPartsBtn');
      const headerLoginBtn = document.getElementById('headerLoginBtn');
      // メニューの先頭を出し分ける（ログイン中＝わたしの500・わたしの126／未ログイン＝はじめに）
      const menuDropdown = document.querySelector('.dropdown');
      if (menuDropdown) menuDropdown.classList.toggle('is-member', !!user);
      if (user) {
        console.log("User logged in:", user.id);
        currentUser.uid = user.id;
        currentUser.email = user.email;

        // メニュー表示更新
        if(loginBtn) loginBtn.style.display = 'none';
        if(logoutBtn) logoutBtn.style.display = 'block';
        if(partsBtn) partsBtn.style.display = 'block';
        if(headerLoginBtn) headerLoginBtn.style.display = 'none';
        if(userInfo) {
          userInfo.style.display = 'block';
          userInfo.textContent = user.email;
        }

        mountOwnerNotes();
        await initUserRelations();
      } else {
        console.log("User not logged in");
        { const s = document.getElementById('ownerNotesSlot'); if (s) s.textContent = ''; }
        currentUser = { uid: null, docId: null };
        userRelations = {};

        // メニュー表示更新
        if(loginBtn) loginBtn.style.display = 'block';
        if(logoutBtn) logoutBtn.style.display = 'none';
        if(partsBtn) partsBtn.style.display = 'none';
        if(userInfo) userInfo.style.display = 'none';
        if(headerLoginBtn) headerLoginBtn.style.display = 'flex';

        updateStatusSummary();
        const sortVal = document.getElementById('sortSelect').value;
        if (carsData.length > 0) renderCars(sortVal);
      }
    }

    async function initUserRelations() {
      if (!currentUser.uid) return;

      try {
        // 1. ユーザー関係データの取得
        const { data: relations, error: relError } = await supabaseClient
          .from('user_relations')
          .select('target_car_id, status')
          .eq('user_id', currentUser.uid);
          
        if (relError) {
          console.error("Relations fetch error:", relError);
          // テーブルが存在しない場合などのエラーハンドリング
          if (relError.code === '42P01') { // undefined_table
             console.warn("Table 'user_relations' does not exist.");
          }
        }

        if (relations) {
          userRelations = {};
          relations.forEach(item => {
            userRelations[item.target_car_id] = item.status;
          });
        }

        // 2. 自分の車IDを取得
        // 126 のトップは 126 の車だけ。500 のトップは車種で絞らない（従来どおり）
        let myCarsQuery = supabaseClient
          .from('cars')
          .select('document_id')
          .eq('owner_user_id', currentUser.uid);
        if (IS126) myCarsQuery = myCarsQuery.eq('car_type', '126');
        const { data: myCars, error: carError } = await myCarsQuery.limit(1);

        if (myCars && myCars.length > 0) {
          currentUser.docId = myCars[0].document_id;
        }

        updateStatusSummary();
        renderCars(document.getElementById('sortSelect').value);
      } catch (e) { 
        console.error("User data load error:", e); 
      }
    }

    function renderCars(sortType) {
      const listEl = document.getElementById('carList');
      listEl.innerHTML = '';
      const cars = [...carsData];
      
      // ソートロジック
      if (sortType === 'oldest') cars.sort((a,b) => parseDocNumber(a.DocumentID) - parseDocNumber(b.DocumentID));
      else if (sortType === 'updated_desc') cars.sort((a,b) => new Date(b.updatedAt||0) - new Date(a.updatedAt||0));
      else if (sortType === 'year_desc') cars.sort((a,b) => (Number(b.Year)||0) - (Number(a.Year)||0));
      else if (sortType === 'year_asc') cars.sort((a,b) => (Number(a.Year)||0) - (Number(b.Year)||0));
      else if (sortType === 'status_priority') {
        // ステータス順: want > met > none
        const score = (status) => {
          if (status === 'want') return 3;
          if (status === 'met') return 2;
          return 1;
        };
        cars.sort((a,b) => {
          const scoreA = score(userRelations[a.DocumentID]);
          const scoreB = score(userRelations[b.DocumentID]);
          if (scoreA !== scoreB) return scoreB - scoreA; // 降順
          return parseDocNumber(a.DocumentID) - parseDocNumber(b.DocumentID);
        });
      }
      else cars.sort((a,b) => parseDocNumber(b.DocumentID) - parseDocNumber(a.DocumentID));

      const now = new Date();
      cars.forEach(car => {
        const card = document.createElement('article');
        card.className = car.IsSold ? 'car-card is-sold-card' : 'car-card';

        // 更新バッジ判定 (7日以内)
        let updateBadgeHtml = '';
        if (car.last_update_date) {
          const lastDate = new Date(car.last_update_date);
          const diffDays = (now - lastDate) / (1000 * 60 * 60 * 24);
          if (diffDays <= 7) {
            updateBadgeHtml = `<div class="badge-update-dot"></div>`;
          }
        }

        // 自分の車かどうか判定
        const isMyCar = (currentUser.docId && car.DocumentID === currentUser.docId);
        const currentStatus = userRelations[car.DocumentID]; // 'want' or 'met' or undefined

        const modelClean = (car.Model_DisplayC||'').replace(/\s*\(\d{4}\)\s*$/, '');
        
        // ステータスボタンエリアの生成
        let statusActionHtml = '';
        if (!isMyCar) {
           const wantActive = currentStatus === 'want' ? 'active' : '';
           const metActive = currentStatus === 'met' ? 'active' : '';
           
           statusActionHtml = `
           <div class="status-action-area" onclick="event.preventDefault(); event.stopPropagation();">
             <button class="status-btn ${wantActive}" onclick="toggleStatus(this, 'want', '${esc(car.DocumentID)}')">
               <span>⭐️</span><span class="status-label">気になる</span>
             </button>
             <button class="status-btn ${metActive}" onclick="toggleStatus(this, 'met', '${esc(car.DocumentID)}')">
               <span>🤝</span><span class="status-label">挨拶済</span>
             </button>
           </div>`;
        }

        card.innerHTML = `
          ${updateBadgeHtml}
          <a href="/detail?doc=${encodeURIComponent(car.DocumentID)}" class="car-link" title="${esc('【' + (car.Prefecture||'-') + '】 ' + car.HandleName + ' / ' + car.Model_DisplayC)}">
            <div class="car-image-wrap">
              <img src="${esc(cardImg(car.PhotoMain))}" data-orig="${esc(car.PhotoMain || '')}" class="car-image" loading="lazy" onerror="cardImgErr(this)">
            </div>
            <div class="car-main">
              <div class="car-meta-row">
                <span class="car-year">${car.Year ? esc(car.Year)+'年' : ''}</span>
                ${car.Prefecture ? `<span class="car-pref">${esc(car.Prefecture)}</span>` : ''}
              </div>
              <h3 class="car-model">${esc(modelClean)}</h3>
              <p class="car-owner">${esc(car.HandleName || '')}</p>
            </div>
          </a>
          ${statusActionHtml}`;
        listEl.appendChild(card);
      });
      applySearchFilter();
      updateStatusSummary();
      renderActivityLineForBand();
    }

    // ステータス集計更新
    function updateStatusSummary() {
      let wantCount = 0;
      let metCount = 0;
      Object.values(userRelations).forEach(status => {
        if (status === 'want') wantCount++;
        if (status === 'met') metCount++;
      });
      document.getElementById('countWant').textContent = wantCount;
      document.getElementById('countMet').textContent = metCount;
    }

    function applySearchFilter() {
      const term = document.getElementById('searchInput').value.toLowerCase().trim();
      document.querySelectorAll('.car-card').forEach(card => {
        const text = card.textContent.toLowerCase();
        const linkTitle = card.querySelector('.car-link').title.toLowerCase();
        card.style.display = (text.includes(term) || linkTitle.includes(term)) ? '' : 'none';
      });
    }

    document.getElementById('searchInput').addEventListener('input', applySearchFilter);
    // スマホの🔍：押すと検索欄を開いてすぐ打てるように。空のまま離れたら畳む（打ってある間は開いたまま＝絞り込み中が見える）
    (() => {
      const area = document.querySelector('.sort-area'), input = document.getElementById('searchInput'), btn = document.getElementById('searchToggle');
      if (!area || !input || !btn) return;
      const set = open => { area.classList.toggle('search-open', open); btn.setAttribute('aria-expanded', String(open)); };
      btn.addEventListener('mousedown', e => e.preventDefault());   // 押した瞬間に入力欄の blur で畳まれないように
      btn.addEventListener('click', () => {
        if (area.classList.contains('search-open') && !input.value.trim()) { set(false); return; }
        set(true); input.focus();
      });
      input.addEventListener('blur', () => { if (!input.value.trim()) set(false); });
      if (input.value.trim()) set(true);   // 戻るボタンで文字が残っていたとき
    })();
    document.getElementById('sortSelect').addEventListener('change', e => renderCars(e.target.value));

    // 表示＝'card'／'list'／'mosaic'（タイル・スマホ3列）／'mosaic4'（タイルのスマホ4列）
    //   順番＝カード→リスト→タイル→（スマホだけ）4列→カード（2026-11-26 ユーザー指示・312 とそろえる）
    //   ボタンは今の表示の名前を出す（312 と同じ）。カード・タイル・4列はこの端末で覚える
    //   リストは面識ステータス（ログイン後）と組なので覚えない＝開き直すとカード
    const VIEW_KEY = 'garage-view';
    const VIEW_NAMES = { card: 'カード', list: 'リスト', mosaic: 'タイル', mosaic4: '4列' };
    const VIEW_SAY = { ...VIEW_NAMES, mosaic: 'タイル3列', mosaic4: 'タイル4列' };
    let viewMode = 'card';
    const isPhoneView = () => matchMedia('(max-width: 767px)').matches;
    function nextView(m) {
      if (m === 'card') return 'list';
      if (m === 'list') return 'mosaic';
      if (m === 'mosaic' && isPhoneView()) return 'mosaic4';
      return 'card';
    }
    function setView(m) {
      const listEl = document.getElementById('carList');
      const btnEl = document.getElementById('viewToggleBtn');
      const sortStatusOpt = document.getElementById('sortStatusOption');
      const summaryBar = document.getElementById('statusSummary');
      viewMode = m;
      listEl.classList.toggle('view-list', m === 'list');
      listEl.classList.toggle('view-mosaic', m === 'mosaic' || m === 'mosaic4');
      listEl.style.setProperty('--tile-cols', m === 'mosaic4' ? 4 : 3);
      btnEl.textContent = '🔄 ' + VIEW_NAMES[m];
      const say = `表示：${VIEW_SAY[m]}（押すと${VIEW_SAY[nextView(m)]}）`;
      btnEl.setAttribute('aria-label', say);
      btnEl.title = say;
      try { localStorage.setItem(VIEW_KEY, m === 'list' ? 'card' : m); } catch (e) {}
      if (m === 'list') {
        sortStatusOpt.style.display = (currentUser && currentUser.uid) ? 'block' : 'none';
        summaryBar.style.display = 'flex'; // 集計バー表示
        return;
      }
      sortStatusOpt.style.display = 'none';
      summaryBar.style.display = 'none'; // 集計バー非表示
      if (document.getElementById('sortSelect').value === 'status_priority') {
        document.getElementById('sortSelect').value = 'newest';
        renderCars('newest');
      }
    }
    function toggleViewMode() { setView(nextView(viewMode)); }
    function resetToCardView() { setView('card'); }
    (() => {
      let v = 'card';
      try { v = localStorage.getItem(VIEW_KEY) || 'card'; } catch (e) {}
      if (v === 'mosaic4' && !isPhoneView()) v = 'mosaic';   // PC には4列が無い
      setView(VIEW_NAMES[v] && v !== 'list' ? v : 'card');
    })();

    async function toggleStatus(btn, type, docId) {
      if (!isAuthInitialized) {
        alert("認証情報を読み込み中です。しばらく待ってから再度お試しください。");
        return;
      }

      if (!currentUser.uid) {
        alert(`この機能を使うにはログインが必要です。\n(Debug: UID is null)`);
        return;
      }

      // 現在の状態を確認
      const currentStatus = userRelations[docId];
      let newStatus = type;

      // 同じボタンを再度押した場合は解除 (null)
      if (currentStatus === type) {
        newStatus = null;
      }

      // UIを先行更新 (Optimistic UI)
      userRelations[docId] = newStatus;
      
      // ボタンの見た目を更新
      const parent = btn.parentElement;
      const wantBtn = parent.querySelector('button:nth-child(1)');
      const metBtn = parent.querySelector('button:nth-child(2)');
      
      wantBtn.classList.remove('active');
      metBtn.classList.remove('active');
      
      if (newStatus === 'want') wantBtn.classList.add('active');
      if (newStatus === 'met') metBtn.classList.add('active');

      updateStatusSummary();

      // Supabaseへ保存
      try {
        if (newStatus) {
          // Upsert (Insert or Update)
          const { error } = await supabaseClient
            .from('user_relations')
            .upsert({ 
              user_id: currentUser.uid, 
              target_car_id: docId, 
              status: newStatus,
              updated_at: new Date().toISOString()
            }, { onConflict: 'user_id, target_car_id' });
            
          if (error) throw error;
        } else {
          // Delete (解除の場合)
          const { error } = await supabaseClient
            .from('user_relations')
            .delete()
            .eq('user_id', currentUser.uid)
            .eq('target_car_id', docId);
            
          if (error) throw error;
        }
      } catch (e) {
        console.error("Save error:", e);
        alert(`保存に失敗しました。\nError: ${e.message || e.error_description || JSON.stringify(e)}`);
        userRelations[docId] = currentStatus;
        wantBtn.classList.remove('active');
        metBtn.classList.remove('active');
        if (currentStatus === 'want') wantBtn.classList.add('active');
        if (currentStatus === 'met') metBtn.classList.add('active');
        updateStatusSummary();
      }
    }

    function updateCarCount() {
      const countEl = document.getElementById('carCountValue');
      if (countEl) countEl.textContent = carsData.filter(c => c.DocumentID && !c.IsSold).length;
    }
    initApp();

    // bfcache対策：ホーム画面登録ブラウザで前のページ状態から復元された場合、最新データを再取得
    // （500 のトップだけにあった2本目。上の1本目と重なるが、挙動を変えないため 500 だけ残す）
    if (!IS126) window.addEventListener('pageshow', function(event) {
      if (event.persisted) {
        fetchCars();
      }
    });
  

    // Service Worker 登録（無音更新方式）
    // - バナー通知は出さず、バックグラウンドで新SWをスタンバイさせる
    // - ユーザーが明示的に更新したい場合は左下「↻ 更新」ボタンを押す
    //   → forceReload() が window.__swRegistration を見て適用
    // - タブを全部閉じて開き直せば自動的に新SWがアクティブ化される
    (function() {
      if (!('serviceWorker' in navigator)) return;

      let refreshing = false;
      // 読み込み時点で SW が付いていなかった＝初回インストール。このときの controllerchange は
      // clients.claim() によるもので更新ではないので、再読み込みしない（ホーム画面アイコンを
      // 作った直後の起動で、表示された画面が再読み込みで白くなる経路を塞ぐ・2026-10-01）。
      const hadController = !!navigator.serviceWorker.controller;
      // 新SWが activate → controllerchange 発火 → 1度だけリロード
      navigator.serviceWorker.addEventListener('controllerchange', function() {
        if (!hadController) return;
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      window.addEventListener('load', function() {
        navigator.serviceWorker.register('/sw.js').then(function(reg) {
          // forceReload() から参照するため公開
          window.__swRegistration = reg;

          // 1時間ごとに更新チェック（常駐PWA対策）
          setInterval(function() {
            reg.update().catch(function() {});
          }, 60 * 60 * 1000);
        }).catch(function(err) {
          console.warn('SW registration failed:', err);
        });
      });
    })();
  