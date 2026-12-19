/**
 * Real-stack integration test: packed SDK -> HTTP -> scoped auth -> sending limits -> D1
 * -> transactional outbox -> queue consumer -> mock provider -> sanitized status.
 *
 *   pnpm --filter @andersseen/api test:integration [path/to/andersseen-andersend-x.y.z.tgz]
 *
 * It starts the actual Worker with `wrangler dev` (local D1 + local Queue, mock provider, persisted
 * in a temporary directory), installs the SDK TARBALL into an isolated consumer project and runs
 * it. Nothing here touches production, the network beyond localhost, or any real mail provider.
 */
import { generateApiKey, hashApiKey } from "@andersseen/database";
import { serializeScopes } from "@andersseen/contracts";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const apiDir = path.resolve(import.meta.dirname, "..");
const sdkDir = path.resolve(apiDir, "../../packages/sdk");

function resolveTarball(): string {
  const explicit = process.argv.slice(2).find((a) => a.endsWith(".tgz"));
  if (explicit) return path.resolve(explicit);
  const dir = path.join(sdkDir, "artifacts");
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".tgz")) : [];
  if (found.length !== 1) {
    throw new Error("pass a tarball, or run `pnpm --filter @andersseen/andersend pack:artifact`");
  }
  return path.join(dir, found[0]!);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** Counting forwarder; `delayMs` holds the RESPONSE (the request is forwarded immediately). */
function startProxy(target: string, delayMs: number, stats: { posts: number }) {
  const server = http.createServer((req, res) => {
    if (req.url === "/__stats") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(stats));
      return;
    }
    if (req.method === "POST") stats.posts++;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      let upstream: Response;
      try {
        upstream = await fetch(`${target}${req.url}`, {
          method: req.method,
          headers: Object.fromEntries(
            Object.entries(req.headers).filter(([k]) => !["host", "connection"].includes(k)) as [
              string,
              string,
            ][],
          ),
          body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks),
        });
      } catch (error) {
        console.error("proxy upstream failure:", error);
        res.writeHead(502).end();
        return;
      }
      const body = Buffer.from(await upstream.arrayBuffer());
      setTimeout(() => {
        const headers = Object.fromEntries(upstream.headers);
        // fetch() already decoded the body: these describe the wire format, not what we send.
        for (const h of ["content-encoding", "content-length", "transfer-encoding"])
          delete headers[h];
        res.writeHead(upstream.status, headers);
        res.end(body);
      }, delayMs);
    });
  });
  return new Promise<{ url: string; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
        close: () => server.close(),
      }),
    ),
  );
}

/** Async variant: the harness event loop (proxies, worker log pipes) must keep running. */
function runAsync(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("close", (code) =>
      code === 0
        ? resolve(out)
        : reject(new Error(`${cmd} ${args.join(" ")} failed:\n${out}\n${err}`)),
    );
  });
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const result = spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

async function main() {
  const tarball = resolveTarball();
  const work = mkdtempSync(path.join(tmpdir(), "andersend-integration-"));
  const state = path.join(work, "state");
  let worker: ChildProcess | undefined;
  const proxies: { close: () => void }[] = [];
  const log: string[] = [];
  try {
    // 1. Schema: every real migration, applied to a fresh local D1.
    run(
      "pnpm",
      [
        "exec",
        "wrangler",
        "d1",
        "migrations",
        "apply",
        "andersend-db",
        "--local",
        "--persist-to",
        state,
      ],
      apiDir,
    );

    // 2. Project + scoped keys (only prefix + hash are stored, exactly like `api-key:create`).
    const now = new Date().toISOString();
    const specs = {
      sender: { scopes: ["emails:send", "emails:status"] as const },
      admin: { scopes: ["emails:send", "emails:status", "emails:read", "emails:content"] as const },
      statusOnly: { scopes: ["emails:status"] as const },
      limited: { scopes: ["emails:send", "emails:status"] as const, perHour: 2 },
    };
    const keys: Record<string, string> = {};
    const sql = [
      `INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('proj_integration','Integration','integration',${q(now)},${q(now)});`,
    ];
    for (const [name, spec] of Object.entries(specs)) {
      const { key, prefix } = generateApiKey();
      keys[name] = key;
      sql.push(
        `INSERT INTO api_keys (id, project_id, name, prefix, key_hash, scopes, limit_emails_per_hour, created_at) VALUES (${q(`key_${name}`)}, 'proj_integration', ${q(name)}, ${q(prefix)}, ${q(await hashApiKey(key))}, ${q(serializeScopes([...spec.scopes] as never))}, ${"perHour" in spec ? spec.perHour : "NULL"}, ${q(now)});`,
      );
    }
    writeFileSync(path.join(work, "seed.sql"), sql.join("\n"));
    run(
      "pnpm",
      [
        "exec",
        "wrangler",
        "d1",
        "execute",
        "andersend-db",
        "--local",
        "--persist-to",
        state,
        "--file",
        path.join(work, "seed.sql"),
      ],
      apiDir,
    );

    // 3. The actual Worker (fetch + queue consumer), mock provider.
    const port = await freePort();
    worker = spawn(
      "pnpm",
      [
        "exec",
        "wrangler",
        "dev",
        "--port",
        String(port),
        "--ip",
        "127.0.0.1",
        "--inspector-port",
        String(await freePort()),
        "--persist-to",
        state,
        "--var",
        "EMAIL_PROVIDER:mock",
        "--var",
        "ENVIRONMENT:local",
        "--var",
        "SEND_LIMIT_REQUESTS_PER_MINUTE:1000",
        "--var",
        "SEND_LIMIT_EMAILS_PER_HOUR:1000",
        "--var",
        "SEND_LIMIT_EMAILS_PER_DAY:1000",
        "--var",
        "SEND_LIMIT_PROJECT_EMAILS_PER_DAY:1000",
      ],
      { cwd: apiDir, env: { ...process.env, NO_COLOR: "1", WRANGLER_SEND_METRICS: "false" } },
    );
    worker.stdout?.on("data", (d: Buffer) => log.push(d.toString()));
    worker.stderr?.on("data", (d: Buffer) => log.push(d.toString()));
    const apiUrl = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${apiUrl}/health`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (i > 120) throw new Error("API did not start");
      await sleep(500);
    }

    // 4. Counting proxy (no-retry evidence) and a slow one (lost response -> timeout).
    const stats = { posts: 0 };
    const proxy = await startProxy(apiUrl, 0, stats);
    const slow = await startProxy(apiUrl, 1500, { posts: 0 });
    proxies.push(proxy, slow);

    // 5. Install the PACKED SDK into an isolated consumer and run it.
    const consumer = path.join(work, "consumer");
    cpSync(path.join(apiDir, "integration"), consumer, { recursive: true });
    for (const f of ["run.ts"]) rmSync(path.join(consumer, f), { force: true });
    writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    // Hermetic npm: its own cache, so a developer's global npm config cannot affect the result.
    run("npm", ["install", tarball, "--no-audit", "--no-fund", "--loglevel=error"], consumer, {
      ...process.env,
      npm_config_cache: path.join(work, "npm-cache"),
      npm_config_update_notifier: "false",
    });
    const output = await runAsync(process.execPath, ["consumer.mjs"], consumer, {
      ...process.env,
      INTEGRATION_CONFIG: JSON.stringify({
        apiUrl: proxy.url,
        proxyUrl: proxy.url,
        slowUrl: slow.url,
        keys,
      }),
    });
    const result = JSON.parse(output.trim().split("\n").pop()!) as Record<string, string>;

    // 6. What actually landed in D1 (persistence, outbox, idempotency, no secrets at rest).
    // The Worker (and its queue/maintenance writers) still holds the same SQLite file, so a
    // second process can get SQLITE_BUSY on slow runners. Retry only on that lock error.
    const runLocked = (args: string[]) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return run("pnpm", args, apiDir);
        } catch (error) {
          const locked = /SQLITE_BUSY|database is locked/i.test(String(error));
          if (!locked || attempt >= 10) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * attempt);
        }
      }
    };
    const d1 = (command: string) => {
      const out = runLocked([
        "exec",
        "wrangler",
        "d1",
        "execute",
        "andersend-db",
        "--local",
        "--persist-to",
        state,
        "--json",
        "--command",
        command,
      ]);
      return (
        JSON.parse(out.slice(out.indexOf("["))) as { results: Record<string, unknown>[] }[]
      )[0]!.results;
    };
    const check = (name: string, ok: boolean) => {
      console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
      if (!ok) throw new Error(`integration check failed: ${name}`);
    };
    const one = (sqlText: string) => d1(sqlText)[0] ?? {};
    check(
      "one logical email per idempotency key (portfolio:sub-1)",
      one("SELECT COUNT(*) n FROM emails WHERE idempotency_key='portfolio:sub-1'").n === 1,
    );
    check(
      "timed-out request + retry produced exactly one email",
      one("SELECT COUNT(*) n FROM emails WHERE idempotency_key='portfolio:timeout-1'").n === 1,
    );
    check(
      "limited key accepted exactly its allowance",
      one("SELECT COUNT(*) n FROM emails WHERE idempotency_key LIKE 'lim:%'").n === 2,
    );
    check(
      "every accepted email has a dispatched outbox row",
      one(
        "SELECT COUNT(*) n FROM emails e WHERE e.project_id='proj_integration' AND NOT EXISTS (SELECT 1 FROM email_dispatches d WHERE d.email_id=e.id AND d.status='dispatched')",
      ).n === 0,
    );
    check(
      "sensitive content erased after delivery settled",
      (
        one(
          `SELECT content_state s, html, text, subject FROM emails WHERE id=${q(result.sensitive!)}`,
        ) as Record<string, unknown>
      ).s === "purged",
    );
    check(
      "counters hold internal ids only (no raw key / address)",
      !JSON.stringify(d1("SELECT scope FROM send_allowance_counters")).match(/and_|@/),
    );
    check(
      "exactly one provider-bound send for the failing address",
      one(
        `SELECT COUNT(*) n FROM email_events WHERE email_id=${q(result.failed!)} AND type='failed'`,
      ).n === 1,
    );
    console.log("Integration run passed.", JSON.stringify(result));
  } catch (error) {
    console.error(String(error));
    console.error("---- worker log (tail) ----\n" + log.join("").slice(-3000));
    process.exitCode = 1;
  } finally {
    for (const p of proxies) p.close();
    worker?.kill("SIGTERM");
    await sleep(300);
    rmSync(work, { recursive: true, force: true });
  }
}

void main();
