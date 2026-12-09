/**
 * カレンダー購読 /cal/<札>.ics — 本人が参加表明した催し（参加・見に行く）とお気に入り（☆）だけを、終日の予定として配る（段5）
 *
 * 札は本人専用（表 calendar_feeds・作る・作り直す・やめるは本人の RPC＝calendar_feed_*）。知らない札は 404（中身なし）。
 * 中身は公開キーで RPC calendar_feed_events(札) を呼んで受け取る（秘密キーは使わない）。札→持ち主→車→参加表明→催しは関数の中。
 *   ・削除の猶予中の車は cars から消えている（private.car_trash へ移る）ので、自然に含まれない
 *   ・期間＝今日の 60 日前から先すべて（終了日、無ければ開始日で見る）
 *   ・ICS にメール・本名・ハンドルネームは入れない
 * 応答：text/calendar・Cache-Control private, max-age=900・X-Robots-Tag noindex。
 * 環境変数: SUPABASE_PUBLISHABLE_KEY（無ければ config.js と同じ公開キーの既定値）。ICS の組み立ては ../_lib/ics.js（純粋な関数）。
 */
import { buildIcs, addDays, jstDateOf } from "../_lib/ics.js";

const SB_URL = "https://ttlttclfovuzafvghvaq.supabase.co";
// 公開キー（config.js と同じ・全訪問者に配られている値）
const PUBLISHABLE = "sb_publishable_YMQjADUCrD6BytxvcMm-lQ_7n8LMEAt";
const DOMAIN = "registro500giappone.com";
const CAL_NAME = "Registro500 イベント";
const TOKEN_RE = /^([A-Za-z0-9_-]{16,64})\.ics$/;
const WINDOW_DAYS = 60;

const notFound = () => new Response(null, { status: 404, headers: { "X-Robots-Tag": "noindex", "Cache-Control": "no-store" } });

/** テストのために fetch・現在時刻・slug 表を差し替えられる形にしてある */
export async function handleCal({ request, env, token, fetchImpl = fetch, now = new Date(), loadSlugs }) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const m = TOKEN_RE.exec(String(token || ""));
  if (!m) return notFound();
  const key = env.SUPABASE_PUBLISHABLE_KEY || PUBLISHABLE;
  const origin = new URL(request.url).origin;
  try {
    // 公開キーで RPC を呼ぶだけ（札を知っている人にだけ中身が返る。last_fetched_at の更新も関数の中）
    const r = await fetchImpl(`${SB_URL}/rest/v1/rpc/calendar_feed_events`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_token: m[1] }),
    });
    if (!r.ok) throw new Error(`calendar_feed_events ${r.status}`);
    const res = await r.json();
    if (!res || !res.found) return notFound();
    const rows = res.events || [];
    let slugs = {};
    if (rows.length && loadSlugs) { try { slugs = (await loadSlugs()) || {}; } catch { /* 個別ページの表が取れなくても /event に落とすだけ */ } }

    const cutoff = addDays(jstDateOf(now.toISOString()), -WINDOW_DAYS);
    const events = [];
    for (const ev of rows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.start_date || "")) continue;
      const end = ev.end_date && ev.end_date >= ev.start_date ? ev.end_date : null;
      if ((end || ev.start_date) < cutoff) continue;
      const slug = slugs[ev.id];   // 格上げ前の全国の行（id が feed- で始まる）は個別ページが無い＝/event
      events.push({
        id: ev.id, name: ev.name || "（名称未設定）", start: ev.start_date, end,
        location: (ev.location || "").trim() || undefined,
        url: slug ? `${origin}/event/${slug}/` : `${origin}/event`,
        timeText: ev.time_text || "",
        status: ev.status === "cancelled" ? "cancelled" : undefined,
        watch: ev.kind === "watch",   // 参加と見に行くの両方なら参加を優先・お気に入りは参加表明がなければ fav（関数側で決める）
        fav: ev.kind === "fav",
      });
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

export async function onRequest({ request, env, params }) {
  const loadSlugs = async () => {
    const r = await env.ASSETS.fetch(new URL("/event-slugs.json", request.url));
    return r.ok ? r.json() : {};
  };
  return handleCal({ request, env, token: params.token, loadSlugs });
}
