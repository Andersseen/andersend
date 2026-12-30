// #region doqs:http
export async function send(messageId: string) {
  const response = await fetch("https://api.mail.andersseen.dev/v1/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env["ANDERSEND_API_KEY"]}`,
      "Content-Type": "application/json",
      "Idempotency-Key": messageId, // one per message, the same on every retry
    },
    body: JSON.stringify({
      from: "Acme <no-reply@example.com>",
      to: ["user@example.com"],
      subject: "Hello",
      text: "Plain-text body",
    }),
  });
  if (!response.ok) throw new Error(`Andersend answered ${response.status}`);
  return (await response.json()) as { id: string; status: string };
}
// #endregion doqs:http
