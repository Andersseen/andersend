// #region doqs:send
import { createAndersendClient } from "@andersseen/andersend";

const andersend = createAndersendClient({
  apiKey: process.env["ANDERSEND_API_KEY"]!, // a server-side secret
  defaultFrom: "Acme <no-reply@example.com>",
});

export async function welcome(user: { id: string; email: string }) {
  const { id } = await andersend.send({
    to: user.email,
    subject: "Welcome to Acme",
    text: "Thanks for signing up.",
    idempotencyKey: `welcome:${user.id}`, // the same on every retry
  });
  return id; // accepted and queued, not delivered yet
}
// #endregion doqs:send

// #region doqs:status
export async function outcome(id: string) {
  const { status, errorCode } = await andersend.emails.getStatus(id);
  if (status === "failed") console.warn("not sent", errorCode);
  return status;
}
// #endregion doqs:status

// #region doqs:sensitive
export async function signInCode(user: { email: string }, code: string, challengeId: string) {
  await andersend.send({
    to: user.email,
    subject: "Your sign-in code",
    text: `Your code is ${code}. It expires in 10 minutes.`,
    sensitive: true,
    expiresInSeconds: 600, // never longer than the code itself
    idempotencyKey: `login-code:${challengeId}`,
  });
}
// #endregion doqs:sensitive
