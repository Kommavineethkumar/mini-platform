// Code help through a real Mini host: `host.service` in the workspace's folder, the SDK's helper over its socket, and the real
// TypeScript program. Only runs when told where the host is and where the Editor is packed:
//
//   node tools/pack-apps.mjs --apps editor --out /tmp/pk
//   MINI_E2E_BINARY=target/debug/mini MINI_E2E_PACKAGES=/tmp/pk pnpm --filter @mini-app/editor test realHost
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { MiniApiError } from "../../../../sdk/js/src/errors";
import { createCodeClient } from "../../src/code/client";
import { hostPrograms } from "../../src/code/programs";
import { SERVERS } from "../../src/code/servers";
import type { Json } from "./host";
import { programAt, until } from "./program";

const binary = process.env.MINI_E2E_BINARY, packages = process.env.MINI_E2E_PACKAGES, ts = programAt("typescript-language-server");
type Host = { url: string; shellToken: string; workspace: string; install(id: string): Promise<unknown>; close(): Promise<void> };
let host: Host | undefined, token = "";
vi.mock("@mini/sdk", () => ({ mini: {
  cap: async (id: string, op: string, args: object) => {
    const r = await fetch(`${host?.url}/api/v1/cap/${id}/${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(args) });
    const body = await r.json() as Json;
    if (!r.ok) throw new MiniApiError(body.error?.code ?? body.code, body.error?.message ?? body.message, r.status, body.error?.detail ?? body.detail);
    return body.result ?? body;
  },
  wsUrl: (path: string) => `${host?.url.replace("http", "ws")}${path}?token=${token}`,
} }));
afterAll(async () => { await host?.close(); });

it.skipIf(!binary || !packages || !ts)("starts in the folder, answers over the socket, and is ended", async () => {
  process.env.PATH = `${dirname(ts ?? "")}${delimiter}${process.env.PATH}`;
  const lib = await import(/* @vite-ignore */ resolve(import.meta.dirname, "../../../../tools/e2e/lib.mjs")) as { startRealHost(binary: string, packages: string): Promise<Host> };
  const h = await lib.startRealHost(resolve(binary ?? ""), resolve(packages ?? ""));
  host = h;
  await h.install("dev.mini.editor");
  token = (await (await fetch(`${h.url}/api/v1/apps/dev.mini.editor/token`, { method: "POST", headers: { Authorization: `Bearer ${h.shellToken}`, "content-type": "application/json" }, body: "{}" })).json() as { token: string }).token;
  mkdirSync(join(h.workspace, "web/src"), { recursive: true });
  writeFileSync(join(h.workspace, "web/tsconfig.json"), "{\"compilerOptions\":{\"strict\":true}}");
  writeFileSync(join(h.workspace, "web/src/a.ts"), "export const n: number = 1;\n");

  const places = await hostPrograms.find();
  expect([...places.keys()]).toEqual(SERVERS.flatMap((s) => s.commands.map((c) => c.command)));
  expect(places.get("typescript-language-server")).toBe(ts);
  const [server] = SERVERS, [command] = server?.commands ?? [];
  if (!server || !command) throw new Error("No server");
  const program = hostPrograms.launch("code-typescript-test", command), launched = await program.start();
  if (!launched.ok) throw new Error(launched.message);
  expect(existsSync(join(launched.root, "web/src/a.ts"))).toBe(true);
  const client = createCodeClient({ transport: program.transport, root: launched.root, server, logTail: () => program.logTail() });
  client.open("web/src/a.ts", "typescript", "export const n: number = \"é😀\";\n");
  const [bad] = await until(() => { const d = client.diagnostics("web/src/a.ts"); return d.length ? d : null; }, 30_000, "a mistake");
  expect(bad).toMatchObject({ code: "2322", range: { from: { line: 0, col: 13 } } });
  expect(await client.hover("web/src/a.ts", { line: 0, col: 13 })).toMatchObject({ parts: [{ kind: "code", text: "const n: number" }] });

  // Four at a time: the fifth says so in words.
  const more = ["b", "c", "d"].map((x) => hostPrograms.launch(`code-${x}`, command));
  for (const p of more) expect((await p.start()).ok).toBe(true);
  const fifth = await hostPrograms.launch("code-e", command).start();
  expect(fifth).toMatchObject({ ok: false, missing: false, message: expect.stringContaining("four are running") });
  await client.dispose();
  for (const p of [program, ...more]) await p.stop();
  const gone = await hostPrograms.launch("code-x", { command: "gopls", args: [] }).start();
  if (!programAt("gopls")) expect(gone).toMatchObject({ ok: false, missing: true });
}, 90_000);
