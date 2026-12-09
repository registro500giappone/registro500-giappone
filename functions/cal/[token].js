/**
 * カレンダー購読 /cal/<札>.ics — 本人が参加表明した催し（参加・見に行く）だけを、終日の予定として配る（段5）
 *
 * 札は本人専用（表 calendar_feeds・作る・作り直す・やめるは本人の RPC＝calendar_feed_*）。知らない札は 404（中身なし）。
 * 札→持ち主→その人の車（cars）→参加表明（event_participants）→催し（events）の順に、秘密キーで読む。
 *   ・削除の猶予中の車は cars から消えている（private.car_trash へ移る）ので、自然に含まれない
 *   ・期間＝今日の 60 日前から先すべて（終了日、無ければ開始日で見る）
 *   ・ICS にメール・本名・ハンドルネームは入れない
 * 応答：text/calendar・Cache-Control private, max-age=900・X-Robots-Tag noindex。
 * 環境変数: SUPABASE_URL / SUPABASE_SECRET_KEY（/api/tool-notify と同じ）。ICS の組み立ては ../_lib/ics.js（純粋な関数）。
 */
import { buildIcs, addDays, jstDateOf, jstTimeOf } from "../_lib/ics.js";

const DOMAIN = "registro500giappone.com";
const CAL_NAME = "Registro500 参加予定";
const TOKEN_RE = /^([A-Za-z0-9_-]{16,64})\.ics$/;
const WINDOW_DAYS = 60;
const TOUCH_AFTER_MS = 3600 * 1000;

const notFound = () => new Response(null, { status: 404, headers: { "X-Robots-Tag": "noindex", "Cache-Control": "no-store" } });

/** テストのために fetch・現在時刻・slug 表を差し替えられる形にしてある */
export async function handleCal({ request, env, token, fetchImpl = fetch, now = new Date(), loadSlugs, waitUntil }) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const m = TOKEN_RE.exec(String(token || ""));
  if (!m) return notFound();
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const h = { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` };
  const get = async path => {
    const r = await fetchImpl(`${base}/rest/v1/${path}`, { headers: h });
    if (!r.ok) throw new Error(`${path.split("?")[0]} ${r.status}`);
    return r.json();
  };
  const origin = new URL(request.url).origin;
  const tk = m[1];
  try {
    const feeds = await get(`calendar_feeds?select=owner_user_id,last_fetched_at&token=eq.${tk}&limit=1`);
    if (!feeds.length) return notFound();
    const feed = feeds[0];

    const cars = await get(`cars?select=document_id&owner_user_id=eq.${encodeURIComponent(feed.owner_user_id)}`);
    const ids = cars.map(c => c.document_id).filter(Boolean);
    let rows = [];
    if (ids.length) {
      const list = ids.map(i => `"${String(i).replace(/"/g, "")}"`).join(",");
      rows = await get(`events?select=id,event_name,event_date,event_date_end,location,url,event_participants!inner(car_id,mode)&event_participants.car_id=in.(${encodeURIComponent(list)})`);
    }
    let slugs = {};
    if (rows.length && loadSlugs) { try { slugs = (await loadSlugs()) || {}; } catch { /* 個別ページの表が取れなくても /event に落とすだけ */ } }

    const today = jstDateOf(now.toISOString());
    const cutoff = addDays(today, -WINDOW_DAYS);
    const events = [];
    for (const ev of rows) {
      const start = jstDateOf(ev.event_date);
      if (!start) continue;
      let end = ev.event_date_end ? jstDateOf(ev.event_date_end) : null;
      if (end && end < start) end = null;
      if ((end || start) < cutoff) continue;
      const parts = ev.event_participants || [];
      const joins = parts.some(p => (p.mode || "join") !== "watch");   // 参加と見に行くの両方なら参加を優先
      const slug = slugs[ev.id];
      const t = jstTimeOf(ev.event_date);
      events.push({
        id: ev.id, name: ev.event_name || "（名称未設定）", start, end,
        location: (ev.location || "").trim() || undefined,
        url: slug ? `${origin}/event/${slug}/` : `${origin}/event`,
        timeText: t ? `${t}〜` : "",
        watch: !joins,
      });
    }

    // last_fetched_at は前回から 1 時間以上たっていれば更新（失敗しても応答は返す）
    if (!feed.last_fetched_at || now - Date.parse(feed.last_fetched_at) >= TOUCH_AFTER_MS) {
      const p = fetchImpl(`${base}/rest/v1/calendar_feeds?token=eq.${tk}`, {
        method: "PATCH", headers: { ...h, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ last_fetched_at: now.toISOString() }),
      }).catch(() => {});
      if (waitUntil) waitUntil(p);
    }

    const body = buildIcs({ calName: CAL_NAME, domain: DOMAIN, events, now });
    return new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "private, max-age=900",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (e) {
    console.error("cal error:", e && e.message);
    return new Response(null, { status: 502, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }
}

export async function onRequest({ request, env, params, waitUntil }) {
  const loadSlugs = async () => {
    const r = await env.ASSETS.fetch(new URL("/event-slugs.json", request.url));
    return r.ok ? r.json() : {};
  };
  return handleCal({ request, env, token: params.token, loadSlugs, waitUntil });
}
