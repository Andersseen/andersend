import { DEV_API_KEY_PLAINTEXT } from "@andersseen/database";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { readJson } from "./helpers";

describe("GET /v1/stats", () => {
  it("returns dashboard statistics derived from seeded data", async () => {
    const response = await exports.default.fetch("https://example.com/v1/stats", {
      headers: { Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}` },
    });

    expect(response.status).toBe(200);
    const body = await readJson(response);

    expect(body.totalEmails).toBeGreaterThan(0);
    expect(body.activeTemplates).toBe(3);
    expect(body.recentActivity).toHaveLength(7);
    expect(body.recentEmails.length).toBeGreaterThan(0);
    expect(body.deliveryRate).toBeGreaterThanOrEqual(0);
  });

  it("counts `sent` as accepted: production never reports `delivered`", async () => {
    const stats = async () =>
      readJson(
        await exports.default.fetch("https://example.com/v1/stats", {
          headers: { Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}` },
        }),
      );

    await env.DB.prepare("UPDATE emails SET status = 'sent'").run();
    const onlySent = await stats();
    expect(onlySent.deliveryRate).toBe(0);
    expect(onlySent.acceptedRate).toBe(100);

    // One failure lowers it; emails without a known result do not count either way.
    const ids = (await env.DB.prepare("SELECT id FROM emails LIMIT 3").all<{ id: string }>())
      .results;
    const status = env.DB.prepare("UPDATE emails SET status = ?1 WHERE id = ?2");
    await env.DB.batch([
      status.bind("failed", ids[0]!.id),
      status.bind("queued", ids[1]!.id),
      status.bind("delivery_unknown", ids[2]!.id),
    ]);
    const mixed = await stats();
    const known = mixed.totalEmails - 2;
    expect(mixed.acceptedRate).toBeCloseTo(((known - 1) / known) * 100, 0);

    await env.DB.prepare("UPDATE emails SET status = 'queued'").run();
    expect((await stats()).acceptedRate).toBeNull();
  });
});
