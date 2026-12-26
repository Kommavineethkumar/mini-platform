// @vitest-environment happy-dom
// "Use my data" in the preview (Labs, docs/design/builder-real-preview.md): which drafts may show the person's own data, that only
// Builder's checked reads are answered, and that the page that holds them has no way out. The page's own scripts run in a
// window of their own, as the frame runs them; a browser's content policy itself is not run here, only what the page asks of it.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, redo, reviveApp, undo, withApp } from "../src/core/app/history";
import { type ListedAction, readCatalog } from "../src/core/app/crossApp";
import { keepFramesHere, LOCKED_SANDBOX, lockable } from "../src/core/app/lockPage";
import { isLocalRead, previewReader, REAL_LIMITS, realPreviewOn, realReads } from "../src/core/app/realPreview";
import { sha256Base64 } from "../src/core/app/sha256";
import { smokeDoc } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { buildAppDoc } from "../src/core/preview";
import { teamCopy } from "../src/core/teamCopy";
import type { Draft } from "../src/core/types";

const APPS = resolve(import.meta.dirname, "../..");
const MANIFESTS = readdirSync(APPS).map((app) => resolve(APPS, app, "manifest.json")).filter(existsSync)
  .map((path) => JSON.parse(readFileSync(path, "utf8")) as { name: string; capabilities?: { id: string }[]; actions?: Omit<ListedAction, "appName">[] });
const CATALOG = readCatalog(MANIFESTS.flatMap((m) => (m.actions ?? []).map((a) => ({ ...a, appName: m.name }))));

const header: AppHeader = { name: "My day", description: "One page.", icon: "calendar", permissions: [] };
const page = (script: string, markup = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>My day</title></head><body><p id="out"></p>${markup}<script>${script}</script></body></html>`;
const READS = `const out = document.getElementById("out");
mini.use("notes.list.v1", { limit: 3 }).then((r) => { out.textContent = r.notes.map((n) => n.title).join(", "); }, (e) => { out.textContent = e.message; });`;
const SAMPLE = `<script type="application/json" data-mini-sample="notes.list.v1">{"notes":[{"title":"A sample"}]}</script>`;
const made = async (html: string, mine = true): Promise<Draft> => withApp(draftOf("focus"), await commit(undefined, { html, header, ask: "My day", status: "done", ...(mine ? { mine } : {}) }));

describe("which drafts may show the person's own data", () => {
  it("is off unless the Builder setting says so", () => {
    for (const s of [undefined, null, {}, { labsRealPreview: 1 }, { labsRealPreview: "true" }]) expect(realPreviewOn(s)).toBe(false);
    expect(realPreviewOn({ labsRealPreview: true })).toBe(true);
  });

  it("names the reads that are both in the page and in the catalog, and the apps they belong to", async () => {
    const d = await made(page(`${READS} mini.use("teamboard.tasks.list.v1", {}); mini.use("notes.gone.v1", {}); mini.use("notes.create.v1", {}); mini.use("platform.git.log.v1", {});`));
    expect(realReads(d, CATALOG)).toEqual({ ids: ["notes.list.v1", "teamboard.tasks.list.v1"], apps: ["Notes", "Board"] });
    expect(realReads(d, [])).toBeNull();
    expect(realReads(await made(page("1")), CATALOG)).toBeNull();
    expect(realReads(await made(page(`const id = "notes.list.v1"; mini.use(id, {}); ${READS}`)), CATALOG)).toBeNull();
    expect(realReads(draftOf("focus"), CATALOG)).toBeNull();
  });

  it("refuses a page that the person did not make here, and every version that builds on it", async () => {
    const html = page(READS);
    expect(realReads(await made(html, false), CATALOG)).toBeNull();
    const from = { name: "Theirs", key: "app~a~b", number: 1, version: "0".repeat(64), by: "Asha", mine: false, about: "" };
    const copy = await teamCopy(draftOf("focus"), from, { html, header });
    const carried = await teamCopy(draftOf("focus"), from, { html, header }, {});
    for (const d of [copy, carried]) {
      expect(realReads(d, CATALOG)).toBeNull();
      const next = await commit(d.app, { html: html.replace("My day", "Our day"), ask: "Another name", status: "done", mine: true });
      expect(next.turns[1]?.mine).toBeUndefined();
      expect(realReads(withApp({ ...d, fromTeam: undefined }, next), CATALOG)).toBeNull();
    }
    // A session's turn, or a suggested version, on an app of the person's own: until it is undone.
    const own = await made(html);
    const other = await commit(own.app, { html: html.replace("My day", "Our day"), ask: "From a session", status: "done" });
    expect(realReads(withApp(own, other), CATALOG)).toBeNull();
    expect(realReads(withApp(own, undo(other)), CATALOG)).not.toBeNull();
    expect(realReads(withApp(own, redo(undo(other))), CATALOG)).toBeNull();
    // A page changed by another way than a kept turn.
    expect(own.app && realReads({ ...own, app: { ...own.app, html: html.replace("limit: 3", "limit: 9") } }, CATALOG)).toBeNull();
  });

  it("keeps the mark in storage, and reads nothing else as one", async () => {
    const { app } = await made(page(READS));
    expect(reviveApp(JSON.parse(JSON.stringify(app)))?.turns[0]?.mine).toBe(true);
    const odd = JSON.parse(JSON.stringify(app));
    odd.turns[0].mine = "yes";
    expect(reviveApp(odd)?.turns[0]?.mine).toBeUndefined();
  });

  it("offers only reads of apps that cannot fetch from a website, so an input goes no further than this computer", () => {
    for (const m of MANIFESTS) {
      const local = CATALOG.some((c) => c.app === m.name && isLocalRead(c.id));
      if (local) for (const id of ["net.fetch", "host.webview"]) expect(m.capabilities?.some((c) => c.id === id) ?? false, `${m.name} ${id}`).toBe(false);
    }
    for (const id of ["platform.web.read.v1", "browser.history.search.v1", "agent.bot.test.v1", "somebody.elses.v1"]) expect(isLocalRead(id)).toBe(false);
  });
});

describe("Builder's side of the reads", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("answers the allowed ids with what Mini says, and refuses the rest without asking Mini", async () => {
    const read = vi.fn(async (action: string) => ({ from: action }));
    const said: unknown[] = [];
    const r = previewReader(["notes.list.v1"], read, (b) => said.push(b));
    r.onEvent({ type: "use", id: 1, action: "notes.list.v1", input: { limit: 3 } });
    r.onEvent({ type: "use", id: 2, action: "notes.create.v1", input: {} });
    r.onEvent({ type: "use", id: 3, action: "notes.list.v1", input: "x" });
    r.onEvent({ type: "use", id: 4, action: "notes.list.v1", input: { q: "x".repeat(REAL_LIMITS.inputChars) } });
    r.onEvent({ type: "use", id: "5", action: "notes.list.v1", input: {} });
    r.onEvent({ type: "ask", id: 6, prompt: "hello" });
    await settle();
    expect(read.mock.calls).toEqual([["notes.list.v1", { limit: 3 }]]);
    expect(said).toContainEqual({ id: 1, output: '{"from":"notes.list.v1"}' });
    expect(said).toContainEqual({ id: 2, error: "This shows once the app is in your Mini." });
    expect(said).toHaveLength(4);
  });

  it("passes on a refusal in Mini's words, bounds the size and the number, and says nothing after it is closed", async () => {
    const said: { id: number; output?: string; error?: string }[] = [];
    let answer: () => Promise<unknown> = async () => { throw new Error("Notes is not installed."); };
    const r = previewReader(["notes.list.v1"], () => answer(), (b) => said.push(b));
    const ask = (id: number) => r.onEvent({ type: "use", id, action: "notes.list.v1", input: {} });
    ask(1);
    await settle();
    answer = async () => "x".repeat(REAL_LIMITS.answerChars);
    ask(2);
    await settle();
    expect(said).toEqual([{ id: 1, error: "Notes is not installed." }, { id: 2, error: "The answer was too large for the preview." }]);
    answer = async () => 1;
    for (let i = 3; i < REAL_LIMITS.reads + 5; i += 1) { ask(i); await settle(); }
    expect(said.at(-1)?.error).toContain("read enough");
    const late = previewReader(["notes.list.v1"], async () => 1, () => said.push({ id: -1 }));
    late.onEvent({ type: "use", id: 1, action: "notes.list.v1", input: {} });
    late.dispose();
    await settle();
    expect(said.some((s) => s.id === -1)).toBe(false);
  });
});

/**
 * Runs a preview document as its frame does: every script that would run, in order, with `parent` for Builder. happy-dom has one
 * `Element.prototype` for all its windows, where a browser has one for each page, so the lock itself is run (`locked`) once, last.
 */
function openPage(doc: string, locked = false) {
  const win = new Window({ url: "http://localhost:7561/" });
  const sent: Record<string, unknown>[] = [];
  const parent = { postMessage: (m: Record<string, unknown>) => { if (typeof m.payload === "string") sent.push(JSON.parse(m.payload)); } };
  Object.defineProperty(win, "parent", { value: parent });
  Object.assign(win, { RTCPeerConnection: class {}, webkitRTCPeerConnection: class {}, speechSynthesis: {} });
  // happy-dom gives each window an empty subclass of these; a browser's own have the methods on them.
  const own = { Document: win.Document, DOMParser: win.DOMParser, Range: win.Range };
  if (locked) for (const name of ["Document", "DOMParser", "Range"] as const) Object.assign(win, { [name]: Object.getPrototypeOf(own[name]) });
  win.document.write(doc.replace(/<script>[\s\S]*?<\/script>/g, ""));
  const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").filter((s) => locked || !s.startsWith("(function bootLocked"));
  for (const s of scripts) new Function("window", "document", "__mb", s)(win, win.document, (win as unknown as { __mb: unknown }).__mb);
  Object.assign(win, own);
  open.push(win);
  return { win, sent, hear: (data: object, source: object = parent) => { win.dispatchEvent(new win.MessageEvent("message", { source: source as never, data })); } };
}
const open: Window[] = [];
afterEach(async () => { for (const w of open.splice(0)) await w.happyDOM.close(); });

describe("the page with the person's own data", () => {
  const html = page(READS, SAMPLE);
  const real = (body = html) => buildAppDoc(body, { theme: "light", real: true, answers: true }, "ch");

  it("asks Builder over its channel, and shows the answer in place of the sample", async () => {
    const { win, sent, hear } = openPage(real());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "use", id: 1, action: "notes.list.v1", input: { limit: 3 } }));
    hear({ mini_preview_cmd: 1, channel: "other", type: "use-result", id: 1, output: '{"notes":[{"title":"Wrong"}]}' });
    hear({ mini_preview_cmd: 1, channel: "ch", type: "use-result", id: 1, output: '{"notes":[{"title":"Packing for Goa"}]}' });
    await vi.waitFor(() => expect(win.document.getElementById("out")?.textContent).toBe("Packing for Goa"));
    expect(win.document.querySelector("[data-mini-sample-note]")).toBeNull();
  });

  it("shows Mini's refusal as the installed app does", async () => {
    const { win, sent, hear } = openPage(real());
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    hear({ mini_preview_cmd: 1, channel: "ch", type: "use-result", id: 1, error: "Notes is not installed." });
    await vi.waitFor(() => expect(win.document.getElementById("out")?.textContent).toBe("Notes is not installed."));
  });

  it("puts nothing to a model, and tells no website, file or other app anything", async () => {
    const calls = `const out = document.getElementById("out"); const no = [];
Promise.all([mini.ask("Sum up my notes"), mini.fetch("https://api.example.com/x"), mini.send && mini.send("note", { text: "x" })].map((p) => Promise.resolve(p).catch((e) => no.push(e.message)))).then(() => { out.textContent = no.join(" "); });`;
    const { win, sent } = openPage(real(page(calls)));
    await vi.waitFor(() => expect(win.document.getElementById("out")?.textContent).toContain("The AI answers once the app is added to Mini"));
    expect(sent.filter((m) => m.type === "ask")).toEqual([]);
  });

  it("runs only the scripts Builder wrote, each named by its hash, and reaches nothing", () => {
    const doc = real();
    const policy = /content="(default-src[^"]*)"/.exec(doc)?.[1] ?? "";
    const parts = Object.fromEntries(policy.split("; ").map((p) => [p.split(" ")[0], p.split(" ").slice(1)]));
    expect(parts["default-src"]).toEqual(["'none'"]);
    expect(parts["form-action"]).toEqual(["'none'"]);
    expect(parts["base-uri"]).toEqual(["'none'"]);
    expect(parts["img-src"]).toEqual(["data:", "blob:"]);
    expect(parts["script-src"]?.every((s) => /^'sha256-[A-Za-z0-9+/]{43}='$/.test(s))).toBe(true);
    const runs = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1] ?? "").digest("base64")}'`);
    expect(runs.length).toBeGreaterThanOrEqual(3);
    expect(new Set(parts["script-src"])).toEqual(new Set(runs));
    // The policy, then no look-ups ahead of a press, then the lock, and only then anything of the app's.
    expect(doc.indexOf("x-dns-prefetch-control")).toBeLessThan(doc.indexOf("<script>"));
    expect(doc.indexOf("bootLocked")).toBeLessThan(doc.indexOf("bootRuntime"));
    expect(LOCKED_SANDBOX).toBe("allow-scripts allow-forms allow-modals");
    expect(doc).not.toContain("Packing");
  });

  it("hashes a script as a browser reads it", () => {
    for (const t of ["", "abc", "é 日本 🎉".repeat(40), "x".repeat(55), "x".repeat(56), "x".repeat(64), "y".repeat(100_003)]) {
      expect(sha256Base64(t)).toBe(createHash("sha256").update(t).digest("base64"));
    }
    expect(real(html.replace(/\n/g, "\r\n"))).toBe(real(html));
  });

  it("is offered only for a page that can be locked", async () => {
    expect(lockable(html)).toBe(true);
    for (const m of [`<link rel="preconnect" href="https://a.example">`, `<iframe srcdoc="x"></iframe>`, `<object data="x"></object>`, "<embed>"]) {
      expect(lockable(page(READS, m)), m).toBe(false);
      expect(realReads(await made(page(READS, m)), CATALOG)).toBeNull();
    }
    expect(lockable(page(`${READS} // <!-- <script>`))).toBe(false);
  });

  it("is never what the smoke run runs, whatever it is asked", () => {
    expect(smokeDoc(html, {}, "ch")).not.toContain("bootLocked");
    expect(buildAppDoc(html, { theme: "light", real: true, smoke: "function(){}" }, "ch")).not.toContain("bootRealUse");
    expect(buildAppDoc(html, { theme: "light", shots: true }, "ch")).not.toContain("bootRealUse");
  });

  it("hands nothing to a copy of the app in another frame", async () => {
    const listens = page(`const out = document.getElementById("out"); addEventListener("message", (e) => { if (e.data && e.data.note) out.textContent = e.data.note; });`);
    const { win, hear } = openPage(buildAppDoc(listens, { theme: "light", shots: true }, "ch"));
    await new Promise((r) => setTimeout(r, 20));
    hear({ note: "Packing for Goa" }, {});
    expect(win.document.getElementById("out")?.textContent).toBe("");
  });
});

it("Builder's own page keeps every frame where it is, and makes none that goes to an address", () => {
  keepFramesHere(document);
  keepFramesHere(document);
  const metas = document.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
  expect([...metas].map((m) => m.getAttribute("content"))).toEqual(["frame-src 'none'"]);
  const files = readdirSync(resolve(APPS, "builder/src"), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  for (const f of files) {
    const text = readFileSync(resolve(APPS, "builder/src", f), "utf8");
    for (const m of text.matchAll(/<iframe\b[\s\S]*?\/?>\s*(?:\)|\n|$)/g)) if (f.startsWith("ui/")) expect(m[0], f).toMatch(/srcDoc=/);
    if (/createElement\("iframe"\)/.test(text)) expect(text, f).toMatch(/\.srcdoc = /);
  }
});

describe("the lock itself", () => {
  const real = (body: string) => buildAppDoc(body, { theme: "light", real: true }, "ch");

  it("takes away WebRTC, spoken text and every way to put a link element or a frame in the page", () => {
    const { win } = openPage(real(page("1")), true);
    // biome-ignore lint/suspicious/noExplicitAny: what a page's own script finds on its window
    const w = win as unknown as Record<string, any>;
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "speechSynthesis"]) {
      expect(w[name], name).toBeUndefined();
      expect(() => { w[name] = 1; }, name).toThrow();
    }
    const doc = win.document;
    const box = doc.createElement("div");
    doc.body.append(box);
    const none = () => doc.querySelectorAll("link, iframe, frame, object, embed").length;
    expect(none()).toBe(0);
    for (const make of [() => doc.createElement("LINK"), () => doc.createElement("iframe"), () => doc.createElementNS("http://www.w3.org/1999/xhtml", "h:link"), () => doc.write("<li"), () => new w.DOMParser().parseFromString("<a/>", "application/xml")]) {
      expect(make).toThrow(/not available/);
    }
    const evil = `<b>Trip</b><LiNk rel="preconnect" href="https://a.example"><iframe srcdoc="x"></iframe><h:link/>`;
    box.innerHTML = evil;
    expect(box.querySelector("b")?.textContent).toBe("Trip");
    expect(box.textContent).toContain('<LiNk rel="preconnect"');
    box.insertAdjacentHTML("beforeend", evil);
    box.append(doc.createRange().createContextualFragment(evil));
    box.append(new w.DOMParser().parseFromString(evil, "text/html").body);
    // Text whose value changes between two looks at it.
    let looked = 0;
    box.innerHTML = { toString: () => (looked++ ? evil : "<i>ok</i>") } as unknown as string;
    expect(none()).toBe(0);
    // A page that changed what the lock could lean on.
    const was = [String.prototype.indexOf, String.prototype.toLowerCase, RegExp.prototype.test] as const;
    try {
      String.prototype.indexOf = () => -1;
      String.prototype.toLowerCase = () => "x";
      RegExp.prototype.test = () => false;
      box.innerHTML = `<link rel="preconnect" href="https://a.example">`;
    } finally { [String.prototype.indexOf, String.prototype.toLowerCase, RegExp.prototype.test] = was; }
    expect(none()).toBe(0);
    expect(Object.getOwnPropertyDescriptor(w.Element.prototype, "innerHTML")?.configurable).toBe(false);
  });
});
