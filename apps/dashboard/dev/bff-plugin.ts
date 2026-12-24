/**
 * Runs the real Worker handler inside `vite dev`, so local development goes through the same
 * backend boundary as production. Local mode only, and only for connections from this machine.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { loadEnv, type Plugin } from "vite";

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const WORKER_ENTRY = fileURLToPath(new URL("../worker/app.ts", import.meta.url));

async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (name.startsWith(":") || value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // The handler enforces the real limit; this only stops unbounded buffering.
    if (size > 2_000_000) break;
    chunks.push(chunk as Buffer);
  }
  const method = req.method ?? "GET";
  return new Request(`http://${req.headers.host}${req.url}`, {
    method,
    headers,
    body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
  });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

export function dashboardBffDev(): Plugin {
  return {
    name: "andersend-dashboard-bff",
    apply: "serve",
    configureServer(server) {
      // No VITE_ prefix: these stay on the server and are never exposed to client code.
      const file = loadEnv(server.config.mode, server.config.root, "ANDERSEND_");
      const env = {
        DASHBOARD_AUTH_MODE: "local",
        ANDERSEND_API_URL: file["ANDERSEND_API_URL"] ?? "http://localhost:8787",
        ANDERSEND_API_KEY: file["ANDERSEND_API_KEY"] ?? "and_dev_local",
        ANDERSEND_API_KEYS: file["ANDERSEND_API_KEYS"],
      };
      let worker: ReturnType<typeof import("../worker/app").createDashboardWorker> | undefined;

      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/bff/")) return next();
        if (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? "")) {
          res.statusCode = 403;
          return res.end();
        }
        void (async () => {
          // Not `ssrLoadModule`: Analog only compiles the Angular program, so it would leave the
          // Worker's types in place. `tsx` loads it as plain server code.
          worker ??= (
            (await tsImport(WORKER_ENTRY, import.meta.url)) as typeof import("../worker/app")
          ).createDashboardWorker();
          await send(res, await worker.fetch(await toRequest(req), env));
        })().catch(next);
      });
    },
  };
}
