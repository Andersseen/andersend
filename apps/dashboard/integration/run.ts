/**
 * Real-stack integration: dashboard Worker handler (Access mode, throwaway signing keys) -> real
 * local API (`wrangler dev`, D1, queue, mock provider).
 *
 *   pnpm --filter @andersseen/dashboard test:integration
 *
 * Only the Access identity provider is simulated. Nothing here touches production, and a pass says
 * nothing about a real Access deployment.
 */
import { serializeScopes, type ApiScope } from "@andersseen/contracts";
import { generateApiKey, hashApiKey } from "@andersseen/database";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDashboardWorker } from "../worker/app";
import type { DashboardEnv } from "../worker/config";
import { AUDIENCE, ORIGIN, OWNER, TEAM, createTestAccess } from "../worker/test-identity";

const apiDir = path.resolve(import.meta.dirname, "../../api");
const q = (value: string) => `'${value.replace(/'/g, "''")}'`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

function wrangler(args: string[]) {
  const result = spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd: apiDir,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`wrangler ${args[0]} failed:\n${result.stderr}`);
}

function check(name: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) throw new Error(`integration check failed: ${name}`);
}

const OPERATOR_SCOPES: ApiScope[] = [
  "emails:send",
  "emails:read",
  "emails:content",
  "templates:read",
  "templates:write",
  "api-keys:read",
  "stats:read",
];

async function main() {
  const work = mkdtempSync(path.join(tmpdir(), "andersend-dashboard-"));
  const state = path.join(work, "state");
  const log: string[] = [];
  let api: ReturnType<typeof spawn> | undefined;
  try {
    wrangler(["d1", "migrations", "apply", "andersend-db", "--local", "--persist-to", state]);

    const now = new Date().toISOString();
    const keys: Record<string, string> = {};
    const sql = [
      `INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('proj_dash','Dash','dash',${q(now)},${q(now)});`,
    ];
    sql.push(
      `INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('proj_other','Other','other',${q(now)},${q(now)});`,
    );
    for (const [name, scopes, perHour, project] of [
      ["operator", OPERATOR_SCOPES, 3, "proj_dash"],
      ["sender", ["emails:send", "emails:status"] as ApiScope[], null, "proj_dash"],
      ["other", OPERATOR_SCOPES, null, "proj_other"],
    ] as const) {
      const { key, prefix } = generateApiKey();
      keys[name] = key;
      sql.push(
        `INSERT INTO api_keys (id, project_id, name, prefix, key_hash, scopes, limit_emails_per_hour, created_at) VALUES (${q(`key_${name}`)}, ${q(project)}, ${q(name)}, ${q(prefix)}, ${q(await hashApiKey(key))}, ${q(serializeScopes(scopes))}, ${perHour ?? "NULL"}, ${q(now)});`,
      );
    }
    writeFileSync(path.join(work, "seed.sql"), sql.join("\n"));
    const seed = path.join(work, "seed.sql");
    wrangler(["d1", "execute", "andersend-db", "--local", "--persist-to", state, "--file", seed]);

    const port = await freePort();
    api = spawn(
      "pnpm",
      [
        ...["exec", "wrangler", "dev", "--port", String(port), "--ip", "127.0.0.1"],
        ...["--inspector-port", String(await freePort()), "--persist-to", state],
        ...["--var", "EMAIL_PROVIDER:mock", "--var", "ENVIRONMENT:local"],
      ],
      { cwd: apiDir, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
    );
    api.stdout?.on("data", (data: Buffer) => log.push(data.toString()));
    api.stderr?.on("data", (data: Buffer) => log.push(data.toString()));
    const apiUrl = `http://127.0.0.1:${port}`;
    for (let attempt = 0; ; attempt++) {
      try {
        if ((await fetch(`${apiUrl}/health`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (attempt > 120) throw new Error("API did not start");
      await sleep(500);
    }

    const access = await createTestAccess();
    const token = await access.token();
    let upstreamCalls = 0;
    const worker = createDashboardWorker({
      keys: access.keys,
      fetch: (input, init) => {
        upstreamCalls++;
        return fetch(input, init);
      },
      log: (entry) => log.push(JSON.stringify(entry)),
    });
    const env = (key: string, several?: string): DashboardEnv => ({
      ACCESS_TEAM_DOMAIN: TEAM,
      ACCESS_AUD: AUDIENCE,
      ACCESS_OWNER_EMAILS: OWNER,
      DASHBOARD_ORIGIN: ORIGIN,
      ANDERSEND_API_URL: apiUrl,
      ANDERSEND_API_KEY: key,
      ANDERSEND_API_KEYS: several,
    });
    const call = async (
      route: string,
      options: { body?: unknown; key?: string; several?: string; anonymous?: boolean } = {},
    ) => {
      const headers = new Headers({ Origin: ORIGIN, "X-Andersend-Dashboard": "1" });
      if (!options.anonymous) headers.set("Cf-Access-Jwt-Assertion", token);
      if (options.body) headers.set("Content-Type", "application/json");
      const response = await worker.fetch(
        new Request(`${ORIGIN}/bff${route}`, {
          method: options.body ? "POST" : "GET",
          headers,
          body: options.body ? JSON.stringify(options.body) : undefined,
        }),
        env(options.key ?? keys["operator"]!, options.several),
      );
      const text = await response.text();
      return { status: response.status, text, body: JSON.parse(text), headers: response.headers };
    };

    check(
      "anonymous request is refused",
      (await call("/v1/stats", { anonymous: true })).status === 401,
    );
    check("...and never reaches the API", upstreamCalls === 0);
    check("owner reads statistics", (await call("/v1/stats")).status === 200);

    const plain = await call("/v1/emails", {
      body: { to: ["a@example.com"], subject: "Visible", text: "visible-body-123" },
    });
    check("owner sends an email", plain.status === 202);
    const secret = await call("/v1/emails", {
      body: {
        to: ["b@example.com"],
        subject: "otp-subject-999",
        text: "otp-body-999",
        sensitive: true,
      },
    });
    check("owner sends a sensitive email", secret.status === 202);

    const content = await call(`/v1/emails/${plain.body.id}/content`);
    check("non-sensitive content is readable", content.text.includes("visible-body-123"));
    const list = await call("/v1/emails");
    check("list carries no message body", !list.text.includes("visible-body-123"));
    let leaked = "";
    for (const route of ["", "/content", "/events"]) {
      leaked += (await call(`/v1/emails/${secret.body.id}${route}`)).text;
    }
    check(
      "sensitive subject and body are never returned",
      !/otp-(body|subject)-999/.test(leaked + list.text),
    );

    check("templates are listed", (await call("/v1/templates")).status === 200);
    const inventory = await call("/v1/api-keys");
    check("inventory lists every project key", inventory.body.data.length === 2);
    check(
      "inventory shows the operator's limit override",
      inventory.body.data.find((k: { name: string }) => k.name === "operator").sendLimits
        .emailsPerHour.limit === 3,
    );
    check(
      "inventory holds no key or hash",
      !inventory.text.includes(keys["operator"]!) && !/[a-f0-9]{64}/.test(inventory.text),
    );

    const several = `dash=${keys["operator"]},other=${keys["other"]}`;
    const inProject = (project: string, route: string) =>
      call(`/p/${project}${route}`, { several });
    const mine = await inProject("dash", `/v1/emails/${plain.body.id}`);
    check("a named project shows its own email", mine.status === 200);
    check(
      "another project does not see it",
      (await inProject("other", `/v1/emails/${plain.body.id}`)).status === 404 &&
        (await inProject("other", "/v1/emails")).body.data.length === 0,
    );
    check("no project is chosen by default", (await call("/v1/stats", { several })).status === 404);

    const third = await call("/v1/emails", {
      body: { to: ["c@example.com"], subject: "3", text: "3" },
    });
    check("third send is within the key's limit", third.status === 202);
    const fourth = await call("/v1/emails", {
      body: { to: ["d@example.com"], subject: "4", text: "4" },
    });
    check(
      "the API's sending limit applies to the dashboard",
      fourth.status === 429 && Number(fourth.headers.get("Retry-After")) > 0,
    );

    const scoped = await call("/v1/stats", { key: keys["sender"] });
    check(
      "API scopes still apply to the dashboard's key",
      scoped.body.error?.code === "api_forbidden",
    );
    const bad = await call("/v1/stats", { key: "and_nosuchky_AAAAAAAAAAAAAAAAAAAAAAAA" });
    check("a rejected key is not reported as a session problem", bad.status === 502);
    check(
      "logs hold no key or token",
      !log.join("").includes(token) && !log.join("").includes(keys["operator"]!),
    );
    console.log("Dashboard integration run passed.");
  } catch (error) {
    console.error(String(error));
    console.error("---- log tail ----\n" + log.join("").slice(-3000));
    process.exitCode = 1;
  } finally {
    // The whole group: `pnpm exec` does not forward signals to workerd.
    if (api?.pid) process.kill(-api.pid, "SIGTERM");
    await sleep(500);
    rmSync(work, { recursive: true, force: true });
  }
}

void main();
