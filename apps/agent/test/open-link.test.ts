// @vitest-environment happy-dom
// A link in an Agent answer, a source chip or a tool result opens in the Browser (in front); Shift opens it as a preview.
// Real DOM events on real anchors; the shell is a stub that records the intents.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";
import { installLinkOpen, linkClickOf } from "../src/ui/openLink";

type Sent = { intent: string; data: Record<string, unknown> };
let sent: Sent[];
let errors: string[];
let reply: () => Promise<unknown>;
let stop: () => void;
let conv: { id: string; archived?: boolean; lastRunId?: string } | undefined;

const c = () => ({
  mini: { intents: { send: (r: Sent) => { sent.push(r); return reply(); } }, ui: { toastError: (t: string) => void errors.push(t), toast: (t: string) => void errors.push(t) } },
  get state() { return { conv, runs: {} }; },
}) as never;

const mount = (html: string) => { document.body.innerHTML = html; };
const click = (el: Element, init: MouseEventInit = {}) => {
  const e = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
  el.dispatchEvent(e);
  return e;
};
const link = (scope = "md", href = "https://example.com/a") => { mount(`<div class="${scope}"><a href="${href}" target="_blank" rel="noopener noreferrer"><b>label</b></a></div>`); return document.querySelector("a") as HTMLElement; };

beforeEach(() => {
  sent = []; errors = []; conv = { id: "chat-1" };
  reply = async () => ({ ok: true, handler: "dev.mini.browser", status: "opened" });
  stop = installLinkOpen(c());
});
afterEach(() => { stop(); document.body.innerHTML = ""; });

describe("what a click does", () => {
  it("a plain click sends open.url, keeps the page from the system browser, and names the chat", async () => {
    const e = click(link());
    expect(e.defaultPrevented).toBe(true);
    expect(sent).toEqual([{ intent: "open.url", data: { url: "https://example.com/a", kinFrom: "chat-1" } }]);
  });
  it("a click on the text inside a link counts", () => {
    click(link().querySelector("b") as Element);
    expect(sent).toHaveLength(1);
  });
  it("a click that lands on the site icon inside a link counts, and so does Shift", () => {
    mount('<div class="md"><a class="answer-link" href="https://example.com/a" target="_blank" rel="noopener noreferrer"><img class="answer-link-icon" alt="" src="data:image/png;base64,AAAA">text</a></div>');
    const img = document.querySelector("img") as Element;
    let found: ReturnType<typeof linkClickOf> | undefined;
    img.addEventListener("click", (e) => { found = linkClickOf(e as MouseEvent); });
    click(img, { shiftKey: true });
    expect(found).toEqual({ url: "https://example.com/a", peek: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.data).toMatchObject({ url: "https://example.com/a", peek: true });
  });
  it("Shift-click asks for a preview", () => {
    click(link(), { shiftKey: true });
    expect(sent[0]?.data).toEqual({ url: "https://example.com/a", kinFrom: "chat-1", peek: true });
  });
  it.each(["sources", "result"])("links in %s count too", (scope) => {
    click(link(scope));
    expect(sent).toHaveLength(1);
  });
  it("leaves the chat out when the chat has no row to name (archived, or none)", async () => {
    conv = { id: "chat-1", archived: true };
    click(link());
    await new Promise((r) => setTimeout(r, 0));
    conv = undefined;
    click(link());
    expect(sent.map((s) => s.data)).toEqual([{ url: "https://example.com/a" }, { url: "https://example.com/a" }]);
  });
});

describe("what a click leaves alone", () => {
  it.each([["Ctrl", { ctrlKey: true }], ["Cmd", { metaKey: true }], ["Alt", { altKey: true }], ["middle button", { button: 1 }], ["right button", { button: 2 }]] as const)("%s-click still goes to the system browser", (_n, init) => {
    const e = click(link(), init);
    expect(e.defaultPrevented).toBe(false);
    expect(sent).toHaveLength(0);
  });
  it("a click something else already handled", () => {
    const a = link();
    a.addEventListener("click", (e) => e.preventDefault());
    click(a);
    expect(sent).toHaveLength(0);
  });
  it("a link outside answers, sources and results", () => {
    click(link("composer"));
    expect(sent).toHaveLength(0);
  });
  it.each(["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "mailto:a@b.c", "/relative", "#top", "https://x.example/a b", ""])("%j is not opened", (href) => {
    // Whatever the page does next is not under test: the last listener keeps the test DOM from navigating.
    let ours = true;
    const last = (e: Event) => { ours = e.defaultPrevented; e.preventDefault(); };
    document.addEventListener("click", last);
    try { click(link("md", href)); } finally { document.removeEventListener("click", last); }
    expect(sent).toHaveLength(0);
    expect(ours).toBe(false);
  });
  it("a click that is not on a link", () => {
    mount('<div class="md"><p>text</p></div>');
    click(document.querySelector("p") as Element);
    expect(sent).toHaveLength(0);
  });
});

describe("when it does not work", () => {
  it.each([
    ["no app can open it", { ok: false, handler: null, status: "none" }],
    ["it is denied", { ok: false, handler: null, status: "denied" }],
    ["the handler fails", { ok: false, handler: "dev.mini.browser", status: "error", error: { code: "x", message: "internal detail" } }],
  ])("%s: one plain toast, nothing else", async (_n, result) => {
    reply = async () => result;
    click(link());
    await vi.waitFor(() => expect(errors).toEqual(["Could not open that link."]));
  });
  it("a send that throws: the same toast", async () => {
    reply = async () => { throw new Error("socket closed"); };
    click(link());
    await vi.waitFor(() => expect(errors).toEqual(["Could not open that link."]));
  });
  it("the person cancels the chooser: nothing is said", async () => {
    reply = async () => ({ ok: false, handler: null, status: "cancelled" });
    click(link());
    await new Promise((r) => setTimeout(r, 10));
    expect(errors).toEqual([]);
  });
  it("opened or waiting for a decision: nothing is said", async () => {
    for (const status of ["ok", "opened", "pending"]) {
      reply = async () => ({ ok: status !== "pending", handler: "x", status });
      click(link());
    }
    await new Promise((r) => setTimeout(r, 10));
    expect(errors).toEqual([]);
  });
  it("a second click on the same link while the first send waits sends once; it can be sent again after", async () => {
    let release!: () => void;
    reply = () => new Promise((r) => { release = () => r({ ok: true, handler: "x", status: "opened" }); });
    const a = link();
    click(a); click(a);
    expect(sent).toHaveLength(1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    reply = async () => ({ ok: true, handler: "x", status: "opened" });
    click(a);
    expect(sent).toHaveLength(2);
  });
});

it("the stop function removes the listener", () => {
  const a = link();
  stop();
  const e = click(a);
  expect(e.defaultPrevented).toBe(false);
  expect(sent).toHaveLength(0);
  stop = installLinkOpen(c());
});

it("linkClickOf is pure: no event target, no link", () => {
  expect(linkClickOf(new MouseEvent("click"))).toBeNull();
});

it("main.tsx installs it once, right after the controller exists and before any view draws", () => {
  const main = readFileSync(fileURLToPath(new NodeURL("../src/main.tsx", import.meta.url)), "utf8");
  expect(main.match(/installLinkOpen\(c\)/g)).toHaveLength(1);
  expect(main.indexOf("new Controller(")).toBeLessThan(main.indexOf("installLinkOpen(c)"));
  expect(main.indexOf("installLinkOpen(c)")).toBeLessThan(main.indexOf("render(<Chat"));
});
