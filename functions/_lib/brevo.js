/** Brevo でメールを1通送る共通部品（500）。mail＝Brevo の本文そのまま（sender・to・subject・textContent など） */
export async function sendBrevo(apiKey, mail) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify(mail),
  });
  if (!res.ok) throw new Error(`Brevo HTTP ${res.status} / ${await res.text()}`);
}
