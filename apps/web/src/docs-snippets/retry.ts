// #region doqs:retry
import {
  AndersendProviderError,
  AndersendRateLimitError,
  type createAndersendClient,
} from "@andersseen/andersend";

type Client = ReturnType<typeof createAndersendClient>;
type Message = Parameters<Client["send"]>[0] & { idempotencyKey: string };

export async function sendWithRetry(andersend: Client, message: Message) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await andersend.send(message);
    } catch (error) {
      const temporary =
        error instanceof AndersendRateLimitError || error instanceof AndersendProviderError;
      if (!temporary || !error.retryable || attempt === 3) throw error;

      const seconds =
        error instanceof AndersendRateLimitError && error.retryAfterSeconds !== undefined
          ? error.retryAfterSeconds
          : 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
}
// #endregion doqs:retry
