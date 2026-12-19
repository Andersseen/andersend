import {
  AndersendRateLimitError,
  AndersendSendError,
  createAndersendClient,
} from "@andersseen/andersend";

interface Env {
  ANDERSEND_API_KEY: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const andersend = createAndersendClient({ apiKey: env.ANDERSEND_API_KEY });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/send") {
        const result = await andersend.send({
          to: "user@example.com",
          subject: url.searchParams.get("subject") ?? "Code",
          text: "123456",
          sensitive: true,
          expiresInSeconds: 600,
          idempotencyKey: "worker:1",
        });
        return Response.json(result, { status: 202 });
      }
      if (url.pathname === "/status") {
        return Response.json(await andersend.emails.getStatus(url.searchParams.get("id") ?? ""));
      }
      return new Response("not found", { status: 404 });
    } catch (error) {
      if (error instanceof AndersendSendError) {
        return Response.json(
          {
            name: error.name,
            code: error.code,
            retryable: error.retryable,
            retryAfterSeconds:
              error instanceof AndersendRateLimitError ? (error.retryAfterSeconds ?? null) : null,
          },
          { status: 500 },
        );
      }
      throw error;
    }
  },
};
