// #region doqs:worker
import { createAndersendClient } from "@andersseen/andersend";

export default {
  async fetch(request: Request, env: { ANDERSEND_API_KEY: string }): Promise<Response> {
    const { email, submissionId } = (await request.json()) as Record<string, string>;
    const andersend = createAndersendClient({ apiKey: env.ANDERSEND_API_KEY });
    const { id } = await andersend.send({
      to: "me@example.com",
      replyTo: email,
      subject: "New message from the contact form",
      text: "Open the inbox to answer.",
      idempotencyKey: `contact:${submissionId}`, // a double submit sends one email
    });
    return Response.json({ id }, { status: 202 });
  },
};
// #endregion doqs:worker
