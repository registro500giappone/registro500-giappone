/** API の返事の共通部品（JSON・キャッシュさせない） */
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
// 失敗の返事 { error: message }（引数の順は status が先＝これまでの photo.js と同じ）
export const fail = (status, message) => json({ error: message }, status);
