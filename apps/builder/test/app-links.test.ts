// @vitest-environment happy-dom
// `mini.open`: a generated app asks Mini to open a website (docs/design/builder-app-capabilities.md, "Opening a website").
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { OPEN_PRESS_MS, OPEN_URL_MAX, type OpenAnswer, PREVIEW_OPEN_MESSAGE } from "../src/core/app/links";
import { changeSystemPrompt } from "../src/core/app/plan";
import { platformPromptLines } from "../src/core/app/platform";
import { briefSystemPrompt, systemPrompt } from "../src/core/app/prompt";
import { deriveCaps } from "../src/core/app/permissions";
import { appBootSource } from "../src/core/app/runtime";
import { RECORDS_PLAN_TEXT } from "../src/core/app/records";
import { surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { checkUses } from "../src/core/app/uses";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const URL_ = "https://shop.example/receipt?id=7";
const page = (script: string) => `<!doctype html><html><head><style>:root{--page:#fff}</style></head><body><button id="go">Open receipt</button><script>\n${script}\n</script></body></html>`;
const LINK = `document.getElementById("go").addEventListener("click", async () => {
  if (typeof mini !== "undefined" && mini.open) document.title = (await mini.open("${URL_}")) || "opened";
});`;
const draft = (html: string): Draft => ({
  ...draftOf("focus"),
  app: { html, header: { name: "Receipts", description: "Receipts.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} },
});
const errors = (script: string) => checkApp(page(script), { icon: "list" }).filter((p) => p.severity === "error");
const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

type Open = (address: unknown) => Promise<string>;
let win: Window;
beforeEach(() => { win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" }); });
afterEach(async () => { vi.useRealTimers(); await win.happyDOM.close(); });

/** A press as the browser reports one: only the browser can make an event trusted. */
function press(trusted = true, type = "click") {
  const e = new win.MouseEvent(type, { bubbles: true });
  Object.defineProperty(e, "isTrusted", { value: trusted });
  (win.document.getElementById("go") ?? win.document.body).dispatchEvent(e);
}
const activation = (isActive: boolean) => Object.defineProperty(win.navigator, "userActivation", { value: { isActive }, configurable: true });

/** The app's `mini.open` over a host whose shell answers `answer`. */
async function opener(answer: () => Promise<OpenAnswer> = async () => ({ ok: true, status: "opened" })) {
  new Function("window", appBootSource({ inbox: false, reminders: false, links: true }))(win);
  const asked: string[] = [];
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(f: (l: unknown, s: unknown, mini: { open: Open }) => void): Promise<void> } }).__mb;
  mb.kv({ cap: async () => ({ entries: [] }), open: (url: string) => { asked.push(url); return answer(); } });
  let open: Open = async () => "never started";
  await mb.start((_l, _s, mini) => { open = mini.open; });
  return { open, asked };
}

describe("mini.open in the page", () => {
  it("is there only for a script that uses it, and asks for no capability", () => {
    expect(surfacesOf(page(LINK)).links).toBe(true);
    expect(surfacesOf(page("document.title = 'x';"))).not.toHaveProperty("links");
    expect(surfacesOf(page("dialog.open = true; gemini.open(); x.mini.open();"))).not.toHaveProperty("links");
    expect(deriveCaps(page(LINK), [], []).caps).toEqual([]);
    expect(appBootSource({ inbox: false, reminders: false })).not.toContain(PREVIEW_OPEN_MESSAGE);
    expect(Object.keys(unzipStored(installPackage(draft(page(LINK))))).sort()).toEqual(["builder-source.json", "icon.svg", "manifest.json", "ui/index.html", "ui/tour.js"]);
  });

  it("opens after a press, once for each press", async () => {
    const { open, asked } = await opener();
    expect(await open(URL_)).toMatch(/only when you press/);
    press();
    expect(await open(URL_)).toBe("");
    expect(await open(URL_)).toMatch(/only when you press/);
    press();
    expect(await open("http://example.com")).toBe("");
    expect(asked).toEqual([URL_, "http://example.com/"]);
  });

  it("does not take a press the script made, an old press, or one the browser says is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { open, asked } = await opener();
    press(false);
    expect(await open(URL_)).toMatch(/only when you press/);
    press();
    vi.setSystemTime(Date.now() + OPEN_PRESS_MS + 1);
    expect(await open(URL_)).toMatch(/only when you press/);
    expect(asked).toEqual([]);
  });

  it("goes by the browser's own word on a press where it gives one", async () => {
    activation(false);
    const { open, asked } = await opener();
    press();
    expect(await open(URL_)).toMatch(/only when you press/);
    expect(asked).toEqual([]);
  });

  it.each([
    ["javascript:alert(1)", /https:/],
    ["file:///etc/passwd", /https:/],
    ["mailto:a@b.example", /https:/],
    ["mini://open?app=dev.mini.notes", /https:/],
    ["/settings", /full web address/],
    ["https://me:secret@shop.example/", /sign-in/],
    [`https://shop.example/${"a".repeat(OPEN_URL_MAX)}`, /too long/],
  ])("refuses %s", async (address, says) => {
    const { open, asked } = await opener();
    press();
    expect(await open(address)).toMatch(says);
    expect(asked).toEqual([]);
  });

  it("says nothing on Cancel, says what went wrong otherwise, and asks about one website at a time", async () => {
    let settle: (a: OpenAnswer) => void = () => {};
    const { open } = await opener(() => new Promise((r) => { settle = r; }));
    const ask = async (a: OpenAnswer) => { press(); const said = open(URL_); settle(a); return said; };
    expect(await ask({ ok: false, status: "cancelled", message: "Nothing was chosen." })).toBe("");
    expect(await ask({ ok: false, status: "none" })).toMatch(/Library/);
    expect(await ask({ ok: false, status: "error", message: "Mini is busy." })).toBe("Mini is busy.");
    press();
    const first = open(URL_);
    press();
    expect(await open(URL_)).toMatch(/already asking/);
    settle({ ok: true, status: "opened" });
    expect(await first).toBe("");
  });
});

describe("the installed page", () => {
  it("sends the shell's own open.url request, always asking, and hands the answer back", async () => {
    const shell = { postMessage: vi.fn() };
    const html = unzipStored(installPackage(draft(page(LINK))))["ui/index.html"] ?? "";
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const [boot, app] = scripts(html);
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch: async () => ({ ok: true, json: async () => ({ entries: [] }) }) };
    new Function(...Object.keys(env), boot ?? "")(...Object.values(env));
    new Function("window", "document", "__mb", app ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb);
    const tell = (data: Record<string, unknown>, source: unknown = shell) => win.dispatchEvent(new win.MessageEvent("message", { source: source as never, data: { mini: 1, ...data } }));
    tell({ type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1" });
    const sent = () => shell.postMessage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.type === "intent.send");
    await vi.waitFor(() => { press(); expect(sent()).toHaveLength(1); });
    expect(sent()[0]).toEqual({ mini: 1, type: "intent.send", id: expect.any(String), intent: "open.url", data: { url: URL_ }, choose: true });
    tell({ type: "intent.result", re: sent()[0]?.id, ok: true, status: "opened" }, win);
    await new Promise((r) => setTimeout(r, 5));
    expect(win.document.title).not.toBe("opened");
    tell({ type: "intent.result", re: sent()[0]?.id, ok: true, status: "opened" });
    await vi.waitFor(() => expect(win.document.title).toBe("opened"));
  });
});

describe("the preview and the smoke run", () => {
  it("open nothing: the app gets a plain sentence", async () => {
    for (const smoke of [undefined, "function(w,go){go}"]) {
      const doc = buildAppDoc(page(LINK), { theme: "light", ...(smoke ? { smoke } : {}) });
      expect(doc).toContain(PREVIEW_OPEN_MESSAGE);
      expect(doc).not.toContain("intent.send");
    }
    new Function("window", appBootSource({ inbox: false, reminders: false, links: true }))(win);
    let said = "";
    await (win as unknown as { __mb: { start(f: (l: unknown, s: unknown, mini: { open: Open }) => Promise<void>): Promise<void> } }).__mb.start(async (_l, _s, mini) => { said = await mini.open(URL_); });
    expect(said).toBe(PREVIEW_OPEN_MESSAGE);
  });
});

describe("what the models, the checks and the person are told", () => {
  it("teaches mini.open and no longer says websites cannot be opened", () => {
    expect(systemPrompt()).toContain('mini.open("https://');
    expect(platformPromptLines().join("\n")).toContain('- Websites: mini.open("https://');
    for (const text of [briefSystemPrompt(), changeSystemPrompt()]) expect(text).not.toContain("links to websites");
    expect(RECORDS_PLAN_TEXT).toContain("mini.open");
  });

  it("refuses mini.open in a job and in a tool, which run with no page and no press", () => {
    const code = `await mini.open("${URL_}"); return "ok";`;
    const said = (html: string) => checkApp(html, { icon: "list" }).filter((p) => p.severity === "error").map((p) => p.message).join("\n");
    expect(said(page(LINK).replace("<script>", `<script type="text/mini-job" id="a" data-title="A" data-daily="08:30">${code}</script><script>`))).toMatch(/The job "a" uses any mini call but/);
    expect(said(page(LINK).replace("<script>", `<script type="text/mini-tool" id="a" data-title="A">${code}</script><script>`))).toMatch(/The tool "a" uses any mini call but/);
  });

  it("passes a plain call, and points every other way out at mini.open", () => {
    expect(errors(LINK)).toEqual([]);
    for (const line of [`window.open("${URL_}");`, `location.href = "${URL_}";`, `a.href = "${URL_}";`]) {
      const found = errors(line);
      expect(found.map((p) => p.code)).toEqual(["html.navigate"]);
      expect(found[0]?.message).toContain("mini.open(");
    }
    expect(errors(`mini?.open("${URL_}");`).map((p) => p.code)).toEqual(["html.mini-call"]);
  });

  it("does not take a website the person opens for one the app calls", () => {
    const uses = [{ id: "net.fetch" as const, reason: "Rates.", hosts: ["api.example.com"] }];
    const script = `mini.net.fetch("https://api.example.com/v1"); mini.open("${URL_}");`;
    expect(checkUses(page(script), uses)).toEqual([]);
    expect(checkUses(page(`${script} go("https://other.example.com");`), uses)).toHaveLength(1);
  });

  it("tells the person before the app is added", () => {
    expect(surfaceNotes({ html: page(LINK) })).toEqual(["It can open websites in your browser when you press a link."]);
  });
});
