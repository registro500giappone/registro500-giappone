/** Supabase への問い合わせの共通部品（500）— 本人の確認と、秘密キーで読むときの見出し */

// 管理人（代理入力で、自分の車が無くても通す相手）
export const ADMIN_EMAIL = "registro500giappone@gmail.com";

/** 環境変数 SUPABASE_URL（末尾の / を外す） */
export const sbBase = (env) => env.SUPABASE_URL.replace(/\/$/, "");

/** 秘密キーで読み書きするときの見出し */
export const svcHeaders = (env) => ({ apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` });

/** Authorization ヘッダーの Bearer トークン（無ければ null） */
export function bearer(request) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return token || null;
}

/**
 * トークンの持ち主。戻り値 { ok:true, user } か { ok:false, status }
 *   status＝401（Auth が 4xx で断った・id が無い）／502（Auth が 5xx・つながらない）
 * key＝apikey（省略時は秘密キー。sister-assert は公開キーを渡す）
 */
export async function whoami(base, token, key) {
  try {
    const res = await fetch(`${base}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      if (res.status < 500) return { ok: false, status: 401 };
      throw new Error(`Auth HTTP ${res.status} / ${await res.text()}`);
    }
    const user = await res.json();
    return user && user.id ? { ok: true, user } : { ok: false, status: 401 };
  } catch (e) {
    console.error("Auth 確認エラー:", e);
    return { ok: false, status: 502 };
  }
}

/**
 * 本人の確認（ログイン中で、車を登録しているオーナー）。車は owner_user_id か owner_email で探す。
 * admin＝true なら管理人は自分の車が無くても通す（/my-maintenance・/my-fuel の代理入力）
 * 戻り値 { ok:true, user } か { ok:false, status:401|403|502 }。呼ぶ側が status を返す。
 */
export async function ownerOrAdmin(env, token, { admin = false } = {}) {
  const base = sbBase(env);
  const who = await whoami(base, token, env.SUPABASE_SECRET_KEY);
  if (!who.ok) return who;
  const user = who.user;
  const email = String(user.email || "").toLowerCase();
  if (admin && email === ADMIN_EMAIL) return who;
  try {
    const filter = email
      ? `or=(owner_user_id.eq.${user.id},owner_email.ilike.${encodeURIComponent(email)})`
      : `owner_user_id=eq.${user.id}`;
    const cRes = await fetch(`${base}/rest/v1/cars?select=document_id&${filter}&limit=1`, { headers: svcHeaders(env) });
    if (!cRes.ok) throw new Error(`cars HTTP ${cRes.status}`);
    if (!(await cRes.json()).length) return { ok: false, status: 403 };
  } catch (e) {
    console.error("車の確認エラー:", e);
    return { ok: false, status: 502 };
  }
  return who;
}
