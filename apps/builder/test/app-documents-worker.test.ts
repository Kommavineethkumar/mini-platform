// @vitest-environment happy-dom
// An Office file is read in a worker of its own (ui/filetext/src/show/office.ts), which ends with the window, with the file and with the
// time there is for it; and Builder's preview is handed the script that shows documents (core/preview.ts, ui/documents.ts).
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { show } from "../../../ui/filetext/src/show/index";
import { fileViewer } from "../src/core/app/fileView";
import { buildAppDoc } from "../src/core/preview";
import { zipFiles } from "../src/core/zip";

const GIF = new TextEncoder().encode("GIF89a, then the rest");
const docx = (text: string) => zipFiles({ "word/document.xml": `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>` });
let near: (() => void)[] = [], started: Fake[] = [];
class Near { constructor(private fn: (seen: unknown[]) => void) {} observe(target: Element) { near.push(() => this.fn([{ target, isIntersecting: true }])); } unobserve() {} disconnect() {} }
/** A worker that says what the test has it say. */
class Fake extends EventTarget {
  ended = 0; asked: Record<string, unknown>[] = [];
  constructor() { super(); started.push(this); }
  postMessage(m: Record<string, unknown>) { this.asked.push(m); }
  terminate() { this.ended++; }
  tell(data: unknown) { this.dispatchEvent(new MessageEvent("message", { data })); }
}
beforeEach(() => { vi.stubGlobal("IntersectionObserver", Near); vi.stubGlobal("Worker", Fake); vi.stubGlobal("MINI_OFFICE_WORKER", "0"); });
afterEach(() => { near = []; started = []; document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("an Office file, read away from the page", () => {
  function open(bytes = docx("On the page")) {
    const into = document.createElement("div");
    document.body.append(into);
    const said: string[] = [];
    const shown = show({ name: "a.docx", bytes, into, fail: (w) => said.push(w) });
    return { into, shown, said, text: () => into.querySelector(".paper")?.textContent };
  }
  const first = async () => { await vi.waitFor(() => expect(started[0]?.asked.length).toBe(1)); return started[0]!; };

  it("is drawn from what the worker read, and the worker is ended when there is nothing more to ask it", async () => {
    const v = open(), w = await first();
    w.tell({ is: "here" });
    w.tell({ is: "read", kind: "word", cut: false, parts: [{ is: "text", text: "<b>From the worker</b>" }] });
    await vi.waitFor(() => expect(v.text()).toContain("<b>From the worker</b>"));
    expect(v.into.querySelector("b")).toBeNull();
    expect(w.ended).toBeGreaterThan(0);
    expect(v.said).toEqual([]);
  });

  it("asks for a picture when it comes near, and ends the worker with the window", async () => {
    const v = open(), w = await first();
    w.tell({ is: "here" });
    w.tell({ is: "read", kind: "word", cut: false, parts: [{ is: "picture", alt: "The desk", at: 0 }] });
    await vi.waitFor(() => expect(near.length).toBe(1));
    expect(w.ended).toBe(0);
    near[0]!();
    await vi.waitFor(() => expect(w.asked[1]).toEqual({ picture: 0 }));
    w.tell({ is: "picture", at: 0, bytes: GIF });
    await vi.waitFor(() => expect(v.into.querySelector("img")?.src).toMatch(/^blob:/));
    v.shown.end();
    expect(w.ended).toBeGreaterThan(0);
  });

  it("is ended when the window closes before it is read", async () => {
    const v = open(), w = await first();
    v.shown.end();
    expect(w.ended).toBeGreaterThan(0);
    w.tell({ is: "read", kind: "word", cut: false, parts: [{ is: "text", text: "Late" }] });
    await new Promise((r) => setTimeout(r, 20));
    expect(v.into.childNodes.length).toBe(0);
    expect(v.said).toEqual([]);
  });

  it("is ended after twenty seconds without an answer, and says so", async () => {
    vi.useFakeTimers();
    const v = open();
    await vi.advanceTimersByTimeAsync(10);
    started[0]!.tell({ is: "here" });
    await vi.advanceTimersByTimeAsync(19_000);
    expect([started[0]!.ended, v.said.length]).toEqual([0, 0]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(started[0]!.ended).toBeGreaterThan(0);
    expect(v.said.length).toBe(1);
  });

  it("is not read again by the page when the worker broke on it, only when no worker ever started", async () => {
    const broke = open(), w = await first();
    w.tell({ is: "here" });
    w.dispatchEvent(new Event("error", { cancelable: true }));
    await vi.waitFor(() => expect(broke.said[0]).toMatch(/damaged/));
    started = [];
    const never = open();
    (await first()).dispatchEvent(new Event("error", { cancelable: true }));
    await vi.waitFor(() => expect(never.text()).toContain("On the page"));
    expect(never.said).toEqual([]);
  });
});

describe("documents in Builder's preview", () => {
  const app = (fields: string) => `<!doctype html><html lang="en"><head><title>Bills</title></head><body><main></main><script type="application/json" data-mini-tables>{"bills":{"one":"bill","title":"what","fields":{"what":"text!"${fields}}}}</script><script>mini.table("bills");</script></body></html>`;
  const FILES = app(',"paper":"file"'), WORKER = "worker-src blob:";

  it("lets a worker start only in an app with files, never in the smoke run or with the person's own data", () => {
    expect(buildAppDoc(FILES, { theme: "light", documents: true })).toContain(WORKER);
    expect(buildAppDoc(FILES, { theme: "light" })).not.toContain(WORKER);
    expect(buildAppDoc(app(""), { theme: "light", documents: true })).not.toContain(WORKER);
    expect(buildAppDoc(FILES, { theme: "light", documents: true, real: true })).not.toContain(WORKER);
    expect(buildAppDoc(FILES, { theme: "light", documents: true, smoke: "() => 0" })).not.toContain(WORKER);
  });

  it("is asked for when a document is opened, and once more after it could not be had", async () => {
    const win = new Window(), shown: string[] = [];
    let root: ShadowRoot | null = null, asked = 0;
    const attach = win.Element.prototype.attachShadow;
    win.Element.prototype.attachShadow = function (this: never, init: never) { root = attach.call(this, init) as never; return root as never; };
    Object.assign(win, { miniDocumentsFrom: async () => { if (!asked++) throw new Error("no"); return { show: ({ name }: { name: string }) => { shown.push(name); return { end() {} }; } }; } });
    const view = fileViewer(win.document as unknown as Document, async () => "data:application/pdf;base64,JVBERg==");
    const paper = { id: "a", name: "Bill.pdf", type: "application/pdf", size: 4 };
    view(paper);
    await vi.waitFor(() => expect(asked).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(shown).toEqual([]);
    view(paper);
    await vi.waitFor(() => expect(shown).toEqual(["Bill.pdf"]));
    expect(win.document.querySelector("script")).toBeNull();
  });
});

describe("Mini's script for documents, fetched by Builder", () => {
  it("is fetched once, is only ever a script of a fair size, and is asked for again after a failure", async () => {
    const { documentsScript } = await import("../src/ui/documents");
    const js = { headers: { "content-type": "text/javascript" } }, answers = [new Response("<p>", { headers: { "content-type": "text/html" } }), new Response("no", { status: 404, ...js }), new Response("a".repeat(8_000_001), js), new Response("show()", js)];
    const get = vi.fn(async () => answers.shift()!);
    vi.stubGlobal("fetch", get);
    expect([await documentsScript(), await documentsScript(), await documentsScript()]).toEqual(["", "", ""]);
    expect([await documentsScript(), await documentsScript()]).toEqual(["show()", "show()"]);
    expect(get).toHaveBeenCalledTimes(4);
  });
});
