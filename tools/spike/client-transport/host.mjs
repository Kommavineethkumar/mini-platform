// SPIKE ONLY. Starts one real `mini serve` on a throwaway profile and, for the "server" role, its Relay
// gateway behind a stand-in connector (fake-cloudflared.sh), so nothing leaves this machine.
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const PUBLIC_HOST = "mini-spike.trycloudflare.com";
export const PUBLIC_URL = `https://${PUBLIC_HOST}`;
const CLOUDFLARED_VERSION = "2026.11.0"; // crates/mini-host/src/relay/bootstrap.rs VERSION

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (what, fn, ms = 20000, step = 100) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(step); }
};
export const freePort = () => new Promise((ok, no) => {
  const s = createServer(); s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

/** One host on a fresh profile. `env` adds to the host's environment; `publicUrl` is what its stand-in connector announces. */
export async function startHost({ binary, packagesDir, apps = [], env = {}, publicUrl = PUBLIC_URL }) {
  const workDir = mkdtempSync(join(tmpdir(), "mini-spike-"));
  const profile = join(workDir, "profile"); mkdirSync(profile, { recursive: true });
  const fakeDir = join(profile, "bin", `cloudflared-${CLOUDFLARED_VERSION}`); mkdirSync(fakeDir, { recursive: true });
  copyFileSync(join(here, "fake-cloudflared.sh"), join(fakeDir, "cloudflared")); chmodSync(join(fakeDir, "cloudflared"), 0o755);
  writeFileSync(join(fakeDir, "public-url"), publicUrl);
  const port = await freePort();
  let log = "";
  const proc = spawn(binary, ["serve", "--dev", "--port", String(port), "--profile", profile], {
    env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: workDir, MINI_LOG_DIR: join(workDir, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => { log += d; }); proc.stderr.on("data", (d) => { log += d; });
  await until("mini serve to start", () => { if (proc.exitCode !== null) throw new Error(`mini serve exited early:\n${log.slice(-1500)}`); return /Mini host running/.test(log); }, 30000);
  const local = `http://127.0.0.1:${port}`;
  const shellToken = (await (await fetch(`${local}/api/v1/dev/shell-token`)).json()).token;
  const owner = async (method, path, body, { allow = [] } = {}) => {
    const r = await fetch(local + path, { method, headers: { Authorization: `Bearer ${shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok && !allow.includes(r.status)) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return { status: r.status, json };
  };
  for (const id of apps) {
    const { json: r } = await owner("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packagesDir, `${id}.minipkg`) } });
    if (r.status === "review") await owner("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  }
  const host = {
    local, port, shellToken, owner, workDir, gatewayPort: 0, log: () => log,
    /** Start the Relay gateway on loopback (on `port`, or a free one). Returns its port; the public address is `publicUrl`. */
    async startRelay(port) {
      const gatewayPort = port ?? await freePort();
      const { json: snap } = await owner("GET", "/api/v1/relay");
      await owner("PUT", "/api/v1/relay", { ...snap.config, mode: "quick", originPort: gatewayPort });
      await owner("POST", "/api/v1/relay/start", {}, { allow: [400] });
      await until("the relay gateway to run", async () => {
        const s = (await owner("GET", "/api/v1/relay")).json.status;
        if (s.state === "error") throw new Error(`relay error: ${s.error ?? ""}`);
        return s.state === "running" && s.url === publicUrl;
      }, 30000, 200);
      host.gatewayPort = gatewayPort; return gatewayPort;
    },
    /** A one-use pairing code, as the owner would read it off the server's screen. */
    async pair(scope = "full") { return (await owner("POST", "/api/v1/relay/pair", { scope })).json; },
    async stop() {
      if (proc.exitCode === null) { proc.kill("SIGTERM"); await Promise.race([new Promise((r) => proc.once("exit", r)), sleep(4000)]); if (proc.exitCode === null) proc.kill("SIGKILL"); }
      rmSync(workDir, { recursive: true, force: true });
    },
  };
  return host;
}
