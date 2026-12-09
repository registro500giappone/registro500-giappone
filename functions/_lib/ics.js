/**
 * カレンダー購読（ICS）を作る純粋な部品（500・312・Scorpione で同じ中身）。通信も環境変数も使わない。
 * RFC 5545：行末は CRLF・1行は 75 オクテットまで（超えたら折り返し＝次の行は半角スペースで始める）・
 * TEXT は \ ; , と改行をエスケープする。催しは終日（DTSTART;VALUE=DATE・DTEND は最終日の翌日）。
 * 個人を特定するもの（メール・本名・ハンドルネーム）は受け取らない＝入れようがない。
 */
export const CRLF = "\r\n";
const enc = new TextEncoder();

/** TEXT 値のエスケープ（制御文字は落とし、改行は \n にする） */
export function escText(s) {
  return String(s ?? "")
    .replace(/\r\n|\r|\n/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/** 1行を 75 オクテット以内に折り返す（UTF-8 の文字の途中では切らない）。戻り値は CRLF 区切り（末尾の CRLF なし） */
export function foldLine(line) {
  const out = [];
  let cur = "", curLen = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (curLen + n > limit) {
      out.push(cur);
      cur = " "; curLen = 1; limit = 75;   // 継ぎ足しの先頭の半角スペースも 1 オクテットに数える
    }
    cur += ch; curLen += n;
  }
  out.push(cur);
  return out.join(CRLF);
}

const pad = n => String(n).padStart(2, "0");

/** 'YYYY-MM-DD' に n 日足す（日付だけの計算＝時差の影響を受けない） */
export function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const JST = 9 * 3600 * 1000;
/** timestamptz（ISO 文字列）→ 日本時間の 'YYYY-MM-DD'。解釈できなければ null */
export function jstDateOf(iso) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t + JST).toISOString().slice(0, 10);
}
/** timestamptz → 日本時間の 'HH:MM'。0:00 ちょうど（＝時刻の入力なし）は null */
export function jstTimeOf(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const hm = new Date(t + JST).toISOString().slice(11, 16);
  return hm === "00:00" ? null : hm;
}

const ymdCompact = ymd => ymd.replace(/-/g, "");
const stamp = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/**
 * ICS 本体を作る。
 * calName＝カレンダー名（「Registro312 参加予定」など）／domain＝UID の後ろ（'registro312.com'）／now＝Date
 * events＝[{ id, name, start:'YYYY-MM-DD', end?:'YYYY-MM-DD', location?, url?, timeText?, status?:'cancelled', watch?:boolean, fav?:boolean }]
 *   start が日付でないものは捨てる。end が start より前なら start だけの 1 日にする。
 */
export function buildIcs({ calName, domain, events, now = new Date() }) {
  const L = [];
  const add = l => L.push(foldLine(l));
  add("BEGIN:VCALENDAR");
  add("VERSION:2.0");
  add(`PRODID:-//${domain}//Event Calendar//JA`);
  add("CALSCALE:GREGORIAN");
  add("METHOD:PUBLISH");
  add(`X-WR-CALNAME:${escText(calName)}`);
  add("X-WR-TIMEZONE:Asia/Tokyo");
  add("REFRESH-INTERVAL;VALUE=DURATION:PT6H");
  add("X-PUBLISHED-TTL:PT6H");
  const list = (events || []).filter(e => e && /^\d{4}-\d{2}-\d{2}$/.test(e.start || ""))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : String(a.id) < String(b.id) ? -1 : 1));
  for (const e of list) {
    const last = e.end && /^\d{4}-\d{2}-\d{2}$/.test(e.end) && e.end >= e.start ? e.end : e.start;
    const desc = [e.timeText ? String(e.timeText).trim() : "", e.url || ""].filter(Boolean).join("\n");
    add("BEGIN:VEVENT");
    add(`UID:${e.id}@${domain}`);
    add(`DTSTAMP:${stamp(now)}`);
    add(`DTSTART;VALUE=DATE:${ymdCompact(e.start)}`);
    add(`DTEND;VALUE=DATE:${ymdCompact(addDays(last, 1))}`);
    add(`SUMMARY:${escText((e.fav ? "☆ " : "") + (e.watch ? "見学：" : "") + e.name)}`);
    if (e.location) add(`LOCATION:${escText(e.location)}`);
    if (e.url) add(`URL:${String(e.url).replace(/[\r\n]/g, "")}`);
    if (desc) add(`DESCRIPTION:${escText(desc)}`);
    if (e.status === "cancelled") add("STATUS:CANCELLED");
    add("END:VEVENT");
  }
  add("END:VCALENDAR");
  return L.join(CRLF) + CRLF;
}
