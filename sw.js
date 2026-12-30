/**
 * Registro500 Giappone Service Worker
 *
 * 更新手順:
 *   CACHE_VERSION はデプロイ時に Cloudflare Pages のビルドスクリプト (build.sh) が
 *   自動的にコミットハッシュへ置換する。手動更新は不要。
 *   新しい SW は待機状態に入り、トップの「↻ 更新」ボタン（index.html の forceReload）が
 *   SKIP_WAITING を送ったとき、またはタブを全て閉じたときに切り替わる（無音更新・バナーなし）。
 *
 * キャッシュ戦略:
 *   - HTML:  NetworkFirst  （常に最新取得。オフライン時と、NETWORK_TIMEOUT_MS を超えたときはキャッシュから返す）
 *   - supabase-js（版番号固定の CDN 版）: CacheFirst（VENDOR_CACHE＝デプロイをまたいで保持）
 *   - CSS/JS(自サイト): StaleWhileRevalidate （即表示＋裏で更新）
 *   - 画像・アイコン: CacheFirst （長期キャッシュ）
 *   - Supabase / Stripe / GA 等の外部API: SW を通さない（素通り）
 */

const CACHE_VERSION = '__BUILD_VERSION__';
const RUNTIME_CACHE = `registro500-runtime-${CACHE_VERSION}`;
// HTML の置き場もデプロイをまたいで保持する（registro500- で始めない＝activate の掃除に掛からない）。
// 版ごとに置くと、新しい SW に切り替わった直後の起動では保存分がゼロ＝通信が詰まったら白いまま止まる
// （2026-10-07・公開デプロイ後に 500 のホーム画面アイコンだけが何度起動しても白いまま）。
// 中身は NetworkFirst で毎回取り直すので、古い版が残り続けることはない。
const HTML_CACHE = 'html-v1';
// 版番号固定の外部ライブラリ置き場。名前が registro500- で始まらないので activate の掃除に掛からない。
const VENDOR_CACHE = 'vendor-v1';
const VENDOR_PATH = /^\/npm\/@supabase\/supabase-js@\d+\.\d+\.\d+$/;
// config.js の置き場。これもデプロイをまたいで保持する（registro500- で始めない＝activate の掃除に掛からない）。
// 版ごとのキャッシュに置くと、デプロイ直後の初回起動では保存分が無く、通信が一瞬でも落ちると
// SUPABASE_URL 未定義→全データ取得が落ちる（2026-10-03・ホーム画面起動 260ms で読込失敗）。
const CONFIG_CACHE = 'config-v1';

// 起動に必須な HTML・config.js のネットワーク待ちの上限（ミリ秒）。
// 超えたら前回の保存分で先に表示し、取得は裏で続けて保存だけ更新する。
// iPhone のホーム画面起動の直後は通信が詰まることがあり、上限が無いと白いまま止まる。
const NETWORK_TIMEOUT_MS = 3500;
// 1回の通信の打ち切り（ミリ秒）。iPhone のホーム画面起動の直後は、通信が失敗もせず返りもしないまま
// 止まることがある＝上限が無いと保存分の無い資源（版が替わった直後の style.css 等）で永久に待つ。
// 打ち切ったら新しく取り直す（AbortController は navigate の Request に init を渡せない端末があるので使わない）。
const FETCH_TIMEOUT_MS = 6000;
function fetchWithTimeout(req) {
  return Promise.race([
    fetch(req),
    new Promise((_, reject) => setTimeout(() => reject(new Error('fetch timeout: ' + req.url)), FETCH_TIMEOUT_MS)),
  ]);
}

// SW で扱わないホスト（API・決済・解析・CDN等）
const BYPASS_HOSTS = [
  'supabase.co',
  'supabase.in',
  'buy.stripe.com',
  'js.stripe.com',
  'googletagmanager.com',
  'google-analytics.com',
  'cdn.jsdelivr.net',
  'maps.googleapis.com',
  'maps.gstatic.com',
];

self.addEventListener('install', (event) => {
  // skipWaiting はメッセージ受信時のみ呼ぶ。ここでは呼ばない。
  // 新しい SW が切り替わる前に config.js を保存しておく（取れなくても install は失敗させない）。
  event.waitUntil(
    caches.open(CONFIG_CACHE)
      .then((cache) => fetchAndStore(new Request('/config.js', { cache: 'no-store' }), cache))
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  // 旧バージョンのキャッシュを削除
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('registro500-') &&
                           !key.endsWith(CACHE_VERSION))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

// クライアントからのメッセージ受信（更新バナー「更新」タップ時）
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // GET 以外は素通り
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // supabase-js（版番号を固定した CDN 版）: CacheFirst・デプロイをまたいで保持
  // <head> で同期読み込みしているため、ここがネットワーク待ちで詰まると画面が真っ白のまま止まり、
  // 失敗すると supabase 未定義で全データ取得が落ちる（2026-10-01・iPhone のホーム画面起動で発生）。
  // 版番号付きの URL は中身が変わらないので、一度取れたら二度と取りに行かない。
  if (url.hostname === 'cdn.jsdelivr.net' && VENDOR_PATH.test(url.pathname)) {
    event.respondWith(cacheFirst(req, VENDOR_CACHE));
    return;
  }

  // 外部ホスト（API/決済/解析/CDN）は素通り
  if (BYPASS_HOSTS.some((host) => url.hostname.includes(host))) return;

  // 同一オリジン以外も素通り（クロスオリジン画像等）
  if (url.origin !== self.location.origin) return;

  // sw.js 自体のリクエストはブラウザに任せる
  if (url.pathname === '/sw.js') return;

  // 版の札（fab-nav.js が見比べる）は保存分を返さない
  if (url.pathname === '/version.json') return;

  // config.js は NetworkFirst（API_URL等の設定変更を即時反映）
  if (url.pathname === '/config.js') {
    event.respondWith(networkFirst(req, CONFIG_CACHE, NETWORK_TIMEOUT_MS, 2));
    return;
  }

  // HTML リクエスト（ナビゲーション or .html）: NetworkFirst
  const isHtml =
    req.mode === 'navigate' ||
    req.destination === 'document' ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('/');

  if (isHtml) {
    event.respondWith(networkFirst(req, HTML_CACHE, NETWORK_TIMEOUT_MS));
    return;
  }

  // データJSON: NetworkFirst（中身が更新されるので古いものを先に返さない）
  // fetch() で取るJSONは destination が空になり、下の「その他」に落ちて
  // StaleWhileRevalidate になっていた＝更新した内容が1回遅れて出る。
  // 実害が出た例＝torque-data.json（新しいタブ名や締め付け順序の図が出なかった）。
  if (url.pathname.endsWith('.json')) {
    event.respondWith(networkFirst(req, RUNTIME_CACHE));
    return;
  }

  // 画像: CacheFirst
  if (req.destination === 'image') {
    event.respondWith(cacheFirst(req, RUNTIME_CACHE));
    return;
  }

  // 開発中テーマのJS: NetworkFirst（StaleWhileRevalidate だと直した内容が1回遅れて出る）
  // 実害が出た例＝engine-simulator（坂の名前が古いまま・直したはずの重なりが再発して見えた）。
  // ⚠️ESM の import も destination は 'script' なので、下の分岐より先に置く必要がある。
  if (url.pathname.startsWith('/engine-simulator/')) {
    event.respondWith(networkFirst(req, RUNTIME_CACHE));
    return;
  }

  // CSS/JS(自サイト): StaleWhileRevalidate
  if (req.destination === 'style' || req.destination === 'script') {
    event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE));
    return;
  }

  // その他（フォント等）: StaleWhileRevalidate
  event.respondWith(staleWhileRevalidate(req, RUNTIME_CACHE));
});

// ネットワークから取り、成功なら保存して、画面へ返す応答を返す（3つの戦略で共用）。
// clone() で本文を2つに分けて「保存」と「画面」に渡すと、iPhone のホーム画面起動で
// 画面側の本文が空になる事例が出た（2026-10-01・config.js が空で SUPABASE_URL 未定義／HTML が空で真っ白／ロゴ画像の欠け）。
// 本文を読み切ってから応答を2つ作り直し、空なら失敗扱いにして呼び出し側の保存分へ回す。
// リダイレクトや失敗の応答は作り直さずにそのまま返す（ナビゲーションの redirected を壊さない）。
async function fetchAndStore(req, cache) {
  let fresh = await fetchWithTimeout(req);
  if (!fresh || !fresh.ok || fresh.redirected) return fresh;
  let body = await fresh.arrayBuffer();
  if (body.byteLength === 0) {
    // 200 なのに本文が空＝端末の HTTP キャッシュに空の控えが居座っている（2026-10-07 iPhone 実測：
    // 「empty body: /news」で毎回同じに失敗）。同じ要求を繰り返しても同じ空が返るので、HTTP キャッシュを
    // 飛ばしてサーバーから取り直す（navigate の Request には init を渡せない端末があるので URL から作る）。
    fresh = await fetchWithTimeout(new Request(req.url, { cache: 'reload', credentials: 'same-origin' }));
    if (!fresh || !fresh.ok || fresh.redirected) return fresh;
    body = await fresh.arrayBuffer();
    if (body.byteLength === 0) throw new Error('empty body: ' + req.url);
  }
  const headers = new Headers(fresh.headers);
  headers.delete('content-encoding');   // 本文は展開済み
  headers.delete('content-length');
  const init = { status: fresh.status, statusText: fresh.statusText, headers };
  cache.put(req, new Response(body, init));
  return new Response(body, init);
}

// 通信エラー・空の本文のときだけ、間を置いて取り直す（失敗の応答＝404 等はそのまま返す）。
// ホーム画面起動の直後は最初の数百ミリ秒だけ通信が落ちることがある。
async function fetchAndStoreRetry(req, cache, retries) {
  for (let i = 0; ; i++) {
    try {
      return await fetchAndStore(req, cache);
    } catch (err) {
      if (i >= retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)));
    }
  }
}

// timeoutMs を渡すと、その時間内にネットワークが返らず保存分があるとき保存分を先に返す
// （取得は裏で続き、届いたら保存だけ更新する）。保存分が無ければネットワークを待ち続ける。
// retries を渡すと、通信エラーのとき保存分へ回る前にその回数だけ取り直す（保存分があれば先にそちらを返す）。
async function networkFirst(req, cacheName, timeoutMs, retries = 0) {
  const cache = await caches.open(cacheName);
  if (retries) {
    // 保存分があるなら取り直しを待たせない
    const network = fetchAndStoreRetry(req, cache, retries);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) {
      const first = await Promise.race([
        network.catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs || 0)),
      ]);
      if (first && first.ok) return first;
      network.catch(() => {});
      return cached;
    }
    return await network;
  }
  const network = fetchAndStoreRetry(req, cache, 2);
  try {
    if (!timeoutMs) return await network;
    const timedOut = new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const first = await Promise.race([network, timedOut]);
    if (first) return first;
    const cached = await cache.match(req);
    if (cached) {
      network.catch(() => {});
      return cached;
    }
    return await network;
  } catch (err) {
    const cached = await cache.match(req);
    if (cached) return cached;
    // JSON に index.html を返すと JSON.parse で落ちるだけなので、素直に投げる
    if (new URL(req.url).pathname.endsWith('.json')) throw err;
    // HTML が無ければ index.html のキャッシュをフォールバック
    const fallback = await cache.match('/') || await cache.match('/index.html');
    if (fallback) return fallback;
    // 最後の手段＝SW で読まずにブラウザへそのまま渡す（エラー画面で止めない）
    if (req.mode === 'navigate') return fetch(new Request(req.url, { cache: 'reload', credentials: 'same-origin' }));
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  if (cached) return cached;
  return fetchAndStoreRetry(req, cache, 2);
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  // 保存分が無いときは画面が待っている＝詰まったら取り直す
  const fetchPromise = fetchAndStoreRetry(req, cache, cached ? 0 : 2).catch(() => cached);
  return cached || fetchPromise;
}
