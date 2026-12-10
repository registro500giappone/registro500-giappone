/**
 * 給油レシートとメーターの写真を読む — POST /api/fuel-read
 *
 * 給油の記録（/my-fuel）から { image } を1枚ずつ送ってくる。image は端末で長辺1000px程度に
 * 縮めた JPEG の base64（data: の頭は付いていてもよい）。
 * 返すのは レシートの取引日・給油量・合計金額・油種 と メーターの走行距離 だけ。
 *
 * 守る線:
 *   - ログイン中で、車を登録しているオーナー（または管理人）からの要求だけ受ける
 *   - 1人1日（直近24時間）20回まで。数えるために fuel_read_log へ「誰がいつ」だけを残す
 *     （車の確認・数える・足すは DB の関数 fuel_read_take() が本人のトークンでまとめて行う＝秘密キーを使わない。
 *      回数の上限 20 も関数の中にある）
 *   - 写真は読むだけで保存しない（レシートに氏名・カード番号の一部・店の住所が写るため）
 *   - 読み取りは Gemini の有料枠のキー（送った写真は学習に使われない）
 *   - 読めた値は画面の確認欄に入れるだけ。保存するかはオーナーが決める
 *
 * 必要な環境変数: SUPABASE_URL / GEMINI_API_KEY（SUPABASE_PUBLISHABLE_KEY は無ければ config.js と同じ公開キー）
 */

import { json } from "../_lib/http.js";
import { sbBase, bearer } from "../_lib/sb.js";

const MODEL = "gemini-3.5-flash-lite"; // 2026-11-04 実物6枚＋メーター15台で選んだ（-latest は使わない＝中身が勝手に替わる）
const PUBLISHABLE = "sb_publishable_YMQjADUCrD6BytxvcMm-lQ_7n8LMEAt";
const MAX_B64 = 2 * 1024 * 1024; // 縮めた写真なら 200KB 前後
const TIMEOUT_MS = 20000;

// レシートとメーターは1枚に一緒でも、どちらか片方だけの写真でもよい（2026-11-04 ユーザー指示＝1枚に収まらないことがある）
const PROMPT = `この写真には、給油レシートと車のオドメーター（走行距離計）の両方、またはどちらか片方だけが写っています。次をJSONで返してください。写っていない・読めない項目は必ず null（推測で埋めない）。

date: レシート上部の取引日（YYYY-MM-DD。下端の印字日ではない）
liters: 給油量（数値）
total_yen: 合計金額（「合計」の行・数値。広告の金額は拾わない）
fuel: regular / premium / diesel のどれか（スーパーマグナム等の銘柄名はハイオク=premium）
odometer_km: メーターの本体の距離計の数字（整数。トリップメーターの短い数字ではない。針で隠れた桁は推測せず null）`;

// AI の返事を、画面に入れてよい形だけに絞る（形の合わない値は null）
export function cleanReading(r) {
  if (Array.isArray(r)) r = r[0];
  if (!r || typeof r !== "object") r = {};
  const num = (v) => {
    const n = typeof v === "string" ? Number(v.replace(/[,，\s円Lℓkm]/gi, "")) : Number(v);
    return v == null || v === "" || !Number.isFinite(n) ? null : n;
  };
  let date = typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
  if (date && Number.isNaN(Date.parse(date + "T00:00:00Z"))) date = null;
  let liters = num(r.liters);
  if (liters != null && (liters <= 0 || liters > 60)) liters = null;
  if (liters != null) liters = Math.round(liters * 100) / 100;
  let total = num(r.total_yen);
  if (total != null && (total < 0 || total > 1000000)) total = null;
  if (total != null) total = Math.round(total);
  const fuel = ["regular", "premium", "diesel"].includes(r.fuel) ? r.fuel : null;
  let odo = num(r.odometer_km);
  if (odo != null && (odo < 0 || odo > 999999 || !Number.isInteger(odo))) odo = null;
  return { date, liters, total_yen: total, fuel, odometer_km: odo };
}

export async function onRequestPost({ request, env }) {
  if (!env.SUPABASE_URL || !env.GEMINI_API_KEY) {
    console.error("環境変数が未設定です");
    return json({ success: false }, 500);
  }

  let image;
  try {
    image = String((await request.json()).image || "").replace(/^data:image\/jpeg;base64,/, "");
  } catch (e) {
    return json({ success: false }, 400);
  }
  if (!image || image.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    return json({ success: false, reason: "bad_image" }, 400);
  }

  // 本人の確認と1日の回数（直近24時間・20回まで）を DB の関数1回で。
  // 車の確認（管理人は代理入力で車が無くても通す）→ロック→数える→足す＝読み取りに失敗しても1回に数える
  const token = bearer(request);
  if (!token) return json({ success: false }, 401);
  try {
    const key = env.SUPABASE_PUBLISHABLE_KEY || PUBLISHABLE;
    const res = await fetch(`${sbBase(env)}/rest/v1/rpc/fuel_read_take`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (res.status === 401) return json({ success: false }, 401);
    if (!res.ok) throw new Error(`fuel_read_take HTTP ${res.status}`);
    const took = await res.json();
    if (took === "no_auth") return json({ success: false }, 401);
    if (took === "no_car") return json({ success: false }, 403);
    if (took === "limit") return json({ success: false, reason: "daily_limit" }, 429);
    if (took !== "ok") throw new Error(`fuel_read_take ${took}`);
  } catch (e) {
    console.error("回数の確認エラー:", e);
    return json({ success: false }, 502);
  }

  // 読む
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: "image/jpeg", data: image } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("Gemini HTTP", res.status, (await res.text()).slice(0, 300));
      return json({ success: true, reading: null, reason: `ai_${res.status}` });
    }
    const out = await res.json();
    const text = out?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) {}
    return json({ success: true, reading: cleanReading(parsed) });
  } catch (e) {
    console.error("読み取りエラー:", e);
    return json({ success: true, reading: null, reason: "ai_failed" });
  }
}
