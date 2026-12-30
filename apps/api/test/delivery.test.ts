import { getEmailById, updateEmailStatus } from "@andersseen/database";
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import {
  DEV_PROJECT_ID,
  get,
  mintKey,
  queuedEmail,
  readJson,
  row,
  uniqueKey,
  withBindings,
} from "./helpers";

const SUBJECT = "Private subject";
const REPLY = "550 5.1.1 <recipient@example.com> does not exist";

/** The event Cloudflare published for a real email on 2026-12-30, with example values. */
function event(
  messageId: string,
  type: string,
  overrides: { recipient?: string; at?: string; delivery?: Record<string, unknown> } = {},
) {
  return {
    type: `cf.email.sending.message.${type}`,
    source: { zoneId: "z", domain: "andersseen.dev", type: "email.sending" },
    metadata: {
      accountId: "a",
      eventSubscriptionId: "s",
      eventSchemaVersion: 1,
      eventTimestamp: overrides.at ?? "2026-12-30T22:51:49.162Z",
    },
    payload: {
      eventId: crypto.randomUUID(),
      messageId,
      sender: "no-reply@andersseen.dev",
      recipient: overrides.recipient ?? "recipient@example.com",
      subject: SUBJECT,
      terminal: type !== "deferred",
      delivery: { status: type, provider: "gmail", deliveryTimeMs: 2713, ...overrides.delivery },
    },
  };
}

let n = 0;
async function receive(body: unknown, options: { attempts?: number; bindings?: Env } = {}) {
  const id = `delivery-${++n}`;
  const batch = createMessageBatch("andersend-delivery-events", [
    { id, timestamp: new Date(), attempts: options.attempts ?? 1, body },
  ]);
  const ctx = createExecutionContext();
  await worker.queue(batch, options.bindings ?? env, ctx);
  const result = await getQueueResult(batch, ctx);
  return {
    acked: result.explicitAcks.includes(id),
    retry: result.retryMessages.find((message: { msgId: string }) => message.msgId === id),
  };
}

async function sentEmail(overrides: Parameters<typeof queuedEmail>[0] = {}) {
  const { id } = await queuedEmail(overrides);
  const messageId = `<${uniqueKey("m")}@andersseen.dev>`;
  await updateEmailStatus(env.DB, id, { status: "sent", providerMessageId: messageId });
  return { id, messageId };
}

const delivery = async (id: string) =>
  (await getEmailById(env.DB, DEV_PROJECT_ID, id))?.delivery ?? null;

const EARLY = "2026-12-30T10:00:00.000Z";
const LATE = "2026-12-30T11:00:00.000Z";

afterEach(() => vi.restoreAllMocks());

describe("delivery events", () => {
  it("shows what the recipient's server did, without changing the status", async () => {
    const { id, messageId } = await sentEmail();
    expect(await delivery(id)).toBeNull();

    expect((await receive(event(messageId, "delivered"))).acked).toBe(true);

    const email = await getEmailById(env.DB, DEV_PROJECT_ID, id);
    expect(email?.status).toBe("sent");
    expect(email?.delivery).toEqual({
      summary: "delivered",
      recipients: [
        {
          field: "to",
          position: 0,
          result: "delivered",
          code: null,
          at: "2026-12-30T22:51:49.162Z",
        },
      ],
    });
  });

  it("answers it in the list, the email and the status a sender key can read", async () => {
    const { id, messageId } = await sentEmail();
    await receive(event(messageId, "bounced", { delivery: { smtpEnhancedStatusCode: "5.1.1" } }));

    const sender = await mintKey(["emails:send", "emails:status"]);
    const status = await readJson(await get(`/v1/emails/${id}/status`, env, sender));
    expect(status.delivery.summary).toBe("not_delivered");
    expect(status.delivery.recipients[0].code).toBe("5.1.1");
    expect(JSON.stringify(status)).not.toContain("recipient@example.com");
    const list = await readJson(await get("/v1/emails?pageSize=100"));
    expect(list.data.find((e: { id: string }) => e.id === id).delivery.summary).toBe(
      "not_delivered",
    );
  });

  it.each([
    // [first, second, kept]
    [["deferred", EARLY], ["delivered", LATE], "delivered"],
    [["delivered", LATE], ["deferred", EARLY], "delivered"],
    // Even a deferral dated later does not undo a final result.
    [["delivered", EARLY], ["deferred", LATE], "delivered"],
    // A final result wins over a deferral that arrived first with a later date.
    [["deferred", LATE], ["bounced", EARLY], "bounced"],
    [["delivered", EARLY], ["bounced", LATE], "bounced"],
    [["bounced", LATE], ["delivered", EARLY], "bounced"],
    [["complained", EARLY], ["delivered", LATE], "complained"],
    [["bounced", LATE], ["complained", EARLY], "complained"],
  ] as const)("%j then %j leaves %s", async (first, second, kept) => {
    const { id, messageId } = await sentEmail();
    for (const [type, at] of [first, second]) await receive(event(messageId, type, { at }));
    expect((await delivery(id))?.recipients.map(({ result }) => result)).toEqual([kept]);
  });

  it("changes nothing when the same event arrives again after a newer one", async () => {
    const { id, messageId } = await sentEmail();
    const first = event(messageId, "delivered", { at: EARLY });
    await receive(first);
    await receive(event(messageId, "bounced", { at: LATE }));
    const before = await delivery(id);
    expect((await receive(first)).acked).toBe(true);
    expect(await delivery(id)).toEqual(before);
  });

  it("keeps one result per recipient, matching addresses with a name or in capitals", async () => {
    const { id, messageId } = await sentEmail({
      to: ["Ana <Ana@Example.com>", "two@example.com"],
      cc: ["ana@example.com", "three@example.com"],
    });
    await receive(event(messageId, "delivered", { recipient: "ana@example.com" }));
    await receive(event(messageId, "bounced", { recipient: "three@example.com" }));
    expect(await delivery(id)).toMatchObject({
      summary: "partial",
      recipients: [
        { field: "to", position: 0, result: "delivered" },
        { field: "cc", position: 1, result: "bounced" },
      ],
    });
    // Three different addresses, so three results complete it.
    await receive(
      event(messageId, "delivered", { recipient: "three@example.com", at: "2026-12-31T00:00:00Z" }),
    );
    expect((await delivery(id))?.summary).toBe("partial");
    await receive(event(messageId, "delivered", { recipient: "two@example.com" }));
    expect((await delivery(id))?.summary).toBe("delivered");
  });

  it("looks for an email that is not known yet, and gives up after a few minutes", async () => {
    const unknown = event("<nobody@andersseen.dev>", "delivered");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const early = await receive(unknown);
    expect(early.acked).toBe(false);
    expect(early.retry).toBeDefined();
    expect(warn).not.toHaveBeenCalled();

    expect((await receive(unknown, { attempts: 6 })).acked).toBe(true);
    const logged = warn.mock.calls.flat().join("\n");
    expect(logged).toContain(unknown.payload.eventId);
    expect(logged).not.toContain("example.com");
  });

  it("applies an event that arrived before the identifier was stored", async () => {
    const { id } = await queuedEmail();
    const messageId = `<${uniqueKey("late")}@andersseen.dev>`;
    const early = event(messageId, "delivered");
    expect((await receive(early)).retry).toBeDefined();
    await updateEmailStatus(env.DB, id, { status: "sent", providerMessageId: messageId });
    await receive(early, { attempts: 2 });
    expect((await delivery(id))?.summary).toBe("delivered");
  });

  it("does not guess between two emails, nor for an address that is not in the email", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { id, messageId } = await sentEmail();
    expect(
      (await receive(event(messageId, "bounced", { recipient: "else@example.com" }))).acked,
    ).toBe(true);
    const twin = await queuedEmail();
    await updateEmailStatus(env.DB, twin.id, { status: "sent", providerMessageId: messageId });
    expect((await receive(event(messageId, "bounced"))).acked).toBe(true);
    expect(await delivery(id)).toBeNull();
    expect(await delivery(twin.id)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("drops the event of an email whose addresses were erased", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { id, messageId } = await sentEmail();
    await env.DB.prepare("UPDATE emails SET to_addresses = '[]' WHERE id = ?1").bind(id).run();
    expect((await receive(event(messageId, "complained"))).acked).toBe(true);
    expect(await delivery(id)).toBeNull();
  });

  it("never stores or logs the address, the subject or the server's reply", async () => {
    const lines: unknown[] = [];
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((line) => void lines.push(line));
    }
    const { id, messageId } = await sentEmail({ sensitive: true });
    await receive(
      event(messageId, "bounced", { delivery: { smtpStatusCode: 550, smtpResponse: REPLY } }),
    );
    // A reply where a code should be is not a code.
    await receive(
      event(messageId, "bounced", {
        at: "2026-12-31T00:00:00Z",
        delivery: { smtpEnhancedStatusCode: REPLY },
      }),
    );
    const stored = await row("SELECT * FROM email_deliveries WHERE email_id = ?1", id);
    const all = JSON.stringify([stored, lines]);
    expect(lines).toHaveLength(2);
    expect(all).toContain("550");
    for (const secret of [SUBJECT, "example.com", "does not exist"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("drops what is not a delivery event, and tries again when the database fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { id, messageId } = await sentEmail();
    for (const body of [null, {}, event(messageId, "opened")]) {
      expect((await receive(body)).acked).toBe(true);
    }
    const broken = new Proxy(env.DB, {
      get: () => () => {
        throw new Error("D1 unavailable for recipient@example.com");
      },
    });
    const failed = await receive(event(messageId, "delivered"), {
      bindings: withBindings({ DB: broken }),
    });
    expect(failed.retry).toBeDefined();
    expect(error.mock.calls.flat().join()).not.toContain("example.com");
    expect(await delivery(id)).toBeNull();
  });
});
