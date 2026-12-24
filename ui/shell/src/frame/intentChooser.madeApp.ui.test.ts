// @vitest-environment happy-dom
// An app made in Builder that adds to the person's other apps (docs/design/builder-app-sends.md), from its button to Mini's own
// dialog and back: the page that Builder's package holds runs in a window of its own, its messages go through the shell's own
// parser and `onIntentSend`, and the real chooser is on screen. With MINI_E2E_BINARY (and the built packages) the last part runs
// against a real Mini with Board and Notes, in the person's own workspace: what is confirmed is read back from those apps.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { draftOf } from "../../../../apps/builder/src/core/blueprints";
import { installPackage } from "../../../../apps/builder/src/core/package";
import type { Draft } from "../../../../apps/builder/src/core/types";
import { type InstalledPage, openInstalledPage } from "../../../../apps/builder/test/installedPage";
import { bootstrap } from "../api/client";
import { parseAppMessage } from "../state/bridgeMsg";
import { apps } from "../state/store";
import { must } from "../testSupport";
import type { FrameCtx } from "./bridge";
import { IntentChooser, intentAsk, onIntentSend } from "./IntentChooser";

const APP = "com.example.followups", BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes";
const page = `<!doctype html><html><head><title>Follow ups</title></head><body><ul id="list"></ul><p id="says"></p>
<script type="application/json" data-mini-tables>{"calls":{"one":"call","title":"who","fields":{"who":"text!","task":"text","note":"text"}}}</script>
<script>
const calls = mini.table("calls"), says = document.getElementById("says");
if (!calls.all().length) calls.add({ who: "Call Asha" });
function button(o, field, label, kind, item) {
  const b = document.createElement("button"); b.textContent = o[field] || label; b.disabled = !!o[field];
  b.addEventListener("click", async () => { const out = await mini.send(kind, item); if (out.sent) calls.update(o.id, { [field]: "Added to " + out.to }); says.textContent = out.text || (out.sent ? "" : "Nothing was sent."); });
  return b;
}
function draw() { document.getElementById("list").replaceChildren(...calls.all().flatMap((o) => [button(o, "task", "Add to my tasks", "task", { title: o.who, notes: "About the lease.", due: "2026-12-28" }), button(o, "note", "Save as a note", "note", { title: o.who, text: "About the lease." })])); }
calls.onChange(draw); draw();
</script></body></html>`;
const made = installPackage({
  ...draftOf("focus"), id: APP, name: "Follow ups", surfaces: ["main"],
  app: { html: page, header: { name: "Follow ups", description: "People to call.", icon: "list", permissions: ["storage.kv"] }, turns: [], head: -1, snapshots: {} },
} as Draft);

/** `fetch` with no page origin, as an app served by its own Mini has it (tools/e2e/two-people.ts has the same). */
const plainFetch = (url: string, init: RequestInit = {}) => new Promise<Response>((ok, no) => {
  const q = request(url, { method: init.method ?? "GET", headers: init.headers as Record<string, string> }, (r) => {
    const parts: Buffer[] = [];
    r.on("data", (d: Buffer) => parts.push(d));
    r.on("end", () => ok(new Response(r.statusCode === 204 ? null : new Uint8Array(Buffer.concat(parts)), { status: r.statusCode ?? 500, headers: { "content-type": "application/json" } })));
  });
  q.on("error", no);
  if (init.body) q.write(init.body as string);
  q.end();
});

let root: HTMLElement, open: InstalledPage | undefined;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
  apps.value = [{ id: APP, manifest: { name: "Follow ups" } }] as never;
});
afterEach(async () => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  apps.value = [];
  localStorage.clear();
  vi.unstubAllGlobals();
  await open?.close();
});

/** Opens the app's own page as an installed app's frame, talking to the shell. */
async function openApp(hostUrl: string, token: string, context: unknown, get: typeof plainFetch) {
  const seen: Record<string, unknown>[] = [];
  const shell = { postMessage: (data: Record<string, unknown>) => {
    const msg = parseAppMessage({ data, source: shell, origin: "null" }, shell);
    if (msg?.type !== "intent.send") return;
    seen.push(data);
    void onIntentSend({ itemId: "item-1", appId: APP, win: { postMessage: hear } } as unknown as FrameCtx, msg);
  } };
  const hear = (data: Record<string, unknown>) => open?.hear(data);
  const app = openInstalledPage(made, `${hostUrl}/apps/${APP}/ui/index.html`, shell, get);
  open = app;
  app.hear({ mini: 1, type: "init", hostUrl, token, app: { id: APP, version: "1.0.0" }, context });
  await vi.waitFor(() => expect(app.button("Add to my tasks")).toBeDefined());
  return { ...app, seen, says: () => app.text("says") };
}
const dialog = async () => { await vi.waitFor(() => expect(root.querySelector(".ic")).not.toBeNull()); return root; };
const inDialog = (text: string) => act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".ic-foot button")].find((b) => b.textContent === text), text).click(); });
const always = () => act(async () => { must(root.querySelector<HTMLElement>('.ic-foot [role="switch"]')).click(); });
const closed = () => vi.waitFor(() => expect(root.querySelector(".ic")).toBeNull());

const TASK: IntentHandler = { id: `${BOARD}/teamboard.task.create.v1`, appId: BOARD, appName: "Board", title: "Add to the team board", intent: "create.task", kind: "action", action: "teamboard.task.create.v1", icon: "/i.svg" };

describe("a made app's button", () => {
  const delivered: Record<string, unknown>[] = [];
  let handlers: IntentHandler[], settings: Record<string, unknown>;
  const HOST = "http://127.0.0.1:7561";
  beforeEach(async () => {
    delivered.length = 0;
    handlers = [TASK];
    settings = {};
    (window as unknown as { __MINI__?: unknown }).__MINI__ = { hostUrl: HOST, token: "shell-token" };
    await bootstrap();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const answer = (json: unknown) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
      if (url.includes("/api/v1/intents?")) return answer({ handlers });
      if (url.endsWith("/api/v1/intents/deliver")) { delivered.push(JSON.parse(String(init.body))); return answer({ ok: true, status: "ok", handler: TASK.id }); }
      if (url.includes("/settings")) return answer(settings);
      throw new Error(`Unexpected request to ${url}`);
    }));
  });
  const kv = async () => new Response(JSON.stringify({ entries: [] }));

  it("shows Mini's dialog with the app's name and the task, and adds it only when the person confirms", async () => {
    const app = await openApp(HOST, "app-token", null, kv);
    app.press("Add to my tasks");
    const says = (await dialog()).textContent;
    for (const part of ["From Follow ups", "Call Asha", "About the lease.", "Board"]) expect(says).toContain(part);
    expect(delivered).toEqual([]);
    await inDialog("Cancel");
    await closed();
    await vi.waitFor(() => expect(app.says()).toBe("Nothing was sent."));
    expect(delivered).toEqual([]);

    app.press("Add to my tasks");
    await dialog();
    await inDialog("Send");
    await vi.waitFor(() => expect(app.button("Added to Board")).toBeDefined());
    expect(delivered).toEqual([{ from: APP, intent: "create.task", data: { title: "Call Asha", notes: "About the lease.", due: "2026-12-28", back: { view: "main", params: {} } }, handler: TASK.id }]);
  });

  it("asks although one app takes it and the person chose Always use this before, and a script's own press asks nothing", async () => {
    settings = { "intents.defaults": { "create.task": TASK.id } };
    const app = await openApp(HOST, "app-token", null, kv);
    app.press("Add to my tasks", false);
    await vi.waitFor(() => expect(app.says()).toBe("Something is sent only when you press a button for it."));
    expect(app.seen).toEqual([]);
    app.press("Add to my tasks");
    await dialog();
    expect(delivered).toEqual([]);
    await inDialog("Cancel");
    await closed();
    expect(delivered).toEqual([]);
  });

  it("says so when no app takes it", async () => {
    handlers = [];
    const app = await openApp(HOST, "app-token", null, kv);
    app.press("Save as a note");
    await vi.waitFor(() => expect(app.says()).toBe("No app in Mini takes notes yet. Get one in the Library."));
    expect(root.querySelector(".ic")).toBeNull();
  });
});

describe.skipIf(!process.env.MINI_E2E_BINARY)("a made app's button, on a real Mini", () => {
  let tmp: string, proc: ChildProcess;
  afterEach(async () => {
    await new Promise<void>((done) => { if (proc.exitCode !== null) return done(); proc.once("exit", () => done()); proc.kill("SIGTERM"); });
    rmSync(tmp, { recursive: true, force: true });
  });

  it("puts the task in Board and the note in Notes once each is confirmed, and nothing on Cancel or by itself", async () => {
    tmp = mkdtempSync(join(tmpdir(), "mini-made-app-"));
    mkdirSync(join(tmp, "work"));
    const port = await new Promise<number>((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port: p } = s.address() as { port: number }; s.close(() => ok(p)); }); });
    const url = `http://127.0.0.1:${port}`, repo = resolve(import.meta.dirname, "../../../..");
    let said = "";
    proc = spawn(resolve(repo, must(process.env.MINI_E2E_BINARY)), ["serve", "--dev", "--port", String(port), "--profile", join(tmp, "profile")], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: tmp, MINI_LOG_DIR: join(tmp, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [proc.stdout, proc.stderr]) s?.on("data", (d) => { said += d; });
    await vi.waitFor(() => expect(said).toContain("Mini host running"), { timeout: 30_000 });
    const shell = ((await (await plainFetch(`${url}/api/v1/dev/shell-token`)).json()) as { token: string }).token;
    // biome-ignore lint/suspicious/noExplicitAny: the host's answers, read field by field
    const call = async (method: string, path: string, body?: unknown): Promise<any> => {
      const r = await plainFetch(`${url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const text = await r.text();
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return JSON.parse(text);
    };
    const ws = await call("POST", "/local/workspaces", { name: "Home", folder: join(tmp, "work") });
    await call("PUT", "/contexts/active", { workspace: ws.id });
    writeFileSync(join(tmp, "followups.minipkg"), made);
    for (const path of [join(repo, "packages/.local", `${BOARD}.minipkg`), join(repo, "packages/.local", `${NOTES}.minipkg`), join(tmp, "followups.minipkg")]) {
      const r = await call("POST", "/apps/install", { source: { kind: "file", path } });
      if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c: { autoGranted?: boolean }) => !c.autoGranted).map((c: { id: string }) => c.id) });
    }
    const ask = async (action: string, input: unknown = {}) => (await call("POST", "/actions/invoke", { action, input })).output;
    // A new board of one's own starts with a few example tasks.
    const tasks = async () => ((await ask("teamboard.tasks.list.v1")).tasks as { title: string; due?: string; notes?: string }[]).filter((t) => t.title === "Call Asha");
    const notes = async () => JSON.stringify((await ask("notes.list.v1", { limit: 50 })).notes);

    (window as unknown as { __MINI__?: unknown }).__MINI__ = { hostUrl: url, token: shell };
    await bootstrap();
    vi.stubGlobal("fetch", plainFetch);
    const context = { workspace: ws.id };
    const { token } = await call("POST", `/apps/${APP}/token`, { instance: "view-1", context });
    const app = await openApp(url, token, context, plainFetch);

    app.press("Add to my tasks");
    expect((await dialog()).textContent).toContain("From Follow ups");
    await inDialog("Cancel");
    await closed();
    await vi.waitFor(() => expect(app.says()).toBe("Nothing was sent."));
    expect(await tasks()).toEqual([]);

    app.press("Save as a note");
    expect((await dialog()).textContent).toContain("Notes");
    expect(await notes()).not.toContain("Call Asha");
    // "Always use this" for notes is remembered here, and the next note still asks.
    await always();
    await inDialog("Send");
    await vi.waitFor(() => expect(app.button("Added to Notes")).toBeDefined(), { timeout: 10_000 });
    expect(await notes()).toContain("Call Asha");
    expect(JSON.stringify(await call("GET", "/settings"))).toContain("notes.create.v1");

    app.press("Add to my tasks");
    await dialog();
    expect(await tasks()).toEqual([]);
    await inDialog("Send");
    await vi.waitFor(() => expect(app.button("Added to Board")).toBeDefined(), { timeout: 10_000 });
    expect(await tasks()).toMatchObject([{ title: "Call Asha", due: "2026-12-28" }]);
  }, 90_000);
});
