/** 外のページの <head> を安全に読む共通部品 — article-meta・minkara-title で共有 */

// 外へ読みに行ってよいURLか（https・名前で指定・既定のポート・内部向けの名前でない）
export function isSafeTarget(u) {
  if (u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== "443") return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!h || !h.includes(".")) return false;
  if (h.startsWith("[") || /^[\d.]+$/.test(h) || /^0x/i.test(h)) return false; // IP直書き
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid)$/.test(h)) return false;
  return true;
}

export function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

export function clean(s, max) {
  const t = decodeEntities(String(s || "")).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

// <meta property|name="key" content="…"> を拾う（属性の順番は問わない）
export function metaContent(head, keys) {
  const metas = head.match(/<meta\b[^>]*>/gi) || [];
  for (const key of keys) {
    const re = new RegExp(`(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[.:]/g, "\\$&")}["']`, "i");
    for (const m of metas) {
      if (!re.test(m)) continue;
      const c = m.match(/content\s*=\s*"([^"]*)"/i) || m.match(/content\s*=\s*'([^']*)'/i);
      if (c && c[1].trim()) return c[1];
    }
  }
  return null;
}

export function titleFromHead(head, max = 120) {
  const t = metaContent(head, ["og:title", "twitter:title"]);
  if (t) return clean(t, max);
  const m = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return m ? clean(m[1], max) : null;
}

/**
 * リダイレクトを1段ずつ追い、行き先ごとに isSafeTarget を確かめて取りに行く。
 * opts＝{ userAgent, accept, timeoutMs, maxRedirects }
 * 戻り値 { res, finalUrl } か { res: null, reason }（bad_redirect / unsafe_redirect / too_many_redirects）
 */
export async function fetchSafe(url, { userAgent, accept, timeoutMs, maxRedirects }) {
  let cur = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(cur, {
      headers: { "User-Agent": userAgent, Accept: accept, "Accept-Language": "ja" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      try { await res.body?.cancel(); } catch (e) {}
      if (!loc) return { res: null, reason: "bad_redirect" };
      let next;
      try { next = new URL(loc, cur); } catch (e) { return { res: null, reason: "bad_redirect" }; }
      if (next.protocol === "http:") next.protocol = "https:";
      if (!isSafeTarget(next)) return { res: null, reason: "unsafe_redirect" };
      cur = next.toString();
      continue;
    }
    return { res, finalUrl: cur };
  }
  return { res: null, reason: "too_many_redirects" };
}
