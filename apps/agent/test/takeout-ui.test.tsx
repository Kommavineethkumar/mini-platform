// @vitest-environment happy-dom
// The export window in a real DOM: what is ticked is what goes, private things stay out, every way out, and the states between.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatInPage } from "../src/core/takeout/readBack";
import type { Conversation, Run } from "../src/core/types";
import { ExportChatDialog, TAKEOUT_KEY } from "../src/ui/takeout/ExportChat";
import { cuts } from "../src/ui/takeout/picture";
import { drawMath } from "../src/ui/takeout/math";

const AT = new Date(2026, 11, 16, 12).getTime();
const run = (id: string, text: string, o: object = {}) => ({ id, conversationId: "c1", status: "done", startedAt: AT, endedAt: AT, steps: [], sources: [], segments: [{ type: "text", text }], ...o }) as unknown as Run;
const chat = (o: object = {}) => ({ id: "c1", title: "Trip plan", createdAt: AT, updatedAt: AT, history: [], items: [
  { kind: "user", id: "m1", text: "Plan the trip", at: AT }, { kind: "run", id: "i1", runId: "r1", at: AT },
  { kind: "user", id: "m2", text: "The door code: 4711x. Mail priya@acme.test", at: AT }, { kind: "run", id: "i2", runId: "r2", at: AT }], ...o }) as unknown as Conversation;
const runs: Record<string, Run> = { r1: run("r1", "Go by **train**.", { steps: [{ id: "s1", kind: "tool", title: "Looked up trains", status: "ok" }] }), r2: run("r2", "Sent.") };

let root: HTMLElement, saved: { name: string; blob: Blob }[], said: string[];
type Call = { action: string; input: Record<string, unknown> };
function stub(conv: Conversation | undefined, o: { files?: (c: Call) => unknown; kept?: unknown } = {}) {
  const kv = new Map<string, unknown>(o.kept ? [[TAKEOUT_KEY, o.kept]] : []), calls: Call[] = [], opened: unknown[] = [], sent: unknown[] = [];
  const state: Record<string, unknown> = { conv: undefined, runs: {}, convs: conv ? [conv] : [] };
  const c = {
    state, set: (x: object) => Object.assign(state, x),
    store: { getConversation: vi.fn(async () => conv), getRun: async (id: string) => runs[id], kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v) } },
    mini: {
      context: { workspace: "w" }, ui: { toast: (t: string) => said.push(t), toastError: (t: string) => said.push(t), openView: (v: unknown) => opened.push(v) }, intents: { send: async (r: unknown) => { sent.push(r); return { ok: true }; } },
      cap: async (_: string, op: string, a: Call) => { if (op !== "invoke") return { status: "allowed" }; calls.push(a); const out = o.files?.(a); return out instanceof Error ? { status: "denied", error: { code: (out as Error & { code: string }).code, message: out.message } } : { status: "ok", output: out }; },
    },
  };
  return { c: c as never, state, kv, calls, opened, sent, getConversation: c.store.getConversation };
}
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const open = async (c: never, ask = { id: "c1" } as { id: string; item?: string }) => { const onClose = vi.fn(); await act(() => render(<ExportChatDialog c={c} ask={ask} onClose={onClose} />, root)); await settle(); return onClose; };
const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const named = (words: string, q = "button, [role=radio], [role=menuitem], label") => { const el = all(q).find((x) => x.textContent?.trim().startsWith(words)); if (!el) throw new Error(`no ${words}: ${all(q).map((x) => x.textContent).join(" | ")}`); return el; };
const press = async (words: string, ms = 60) => { await act(async () => { const el = named(words); (el.querySelector("input") ?? el).click(); }); await settle(ms); };
const preview = () => all(".tk-page > div").map((x) => x.shadowRoot?.innerHTML ?? "").join("");

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root); saved = []; said = [];
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => `blob:${blobs.push(b as Blob) - 1}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { const b = blobs[Number(this.getAttribute("href")?.slice(5))]; if (b) saved.push({ name: this.download, blob: b }); });
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe("the export window", () => {
  it("saves a web page that holds what the preview shows, with a password left out and said", async () => {
    const { c, state } = stub(chat()), closed = await open(c);
    expect(preview()).toContain("<strong>train</strong>");
    expect(preview()).not.toMatch(/4711x|href=/);
    expect(document.body.textContent).toContain("looks like a password or key");
    await press("Save web page", 120);
    const html = await saved[0]?.blob.text() ?? "";
    expect(saved[0]?.name).toBe("Trip plan.html");
    expect(html).not.toContain("4711x");
    expect(chatInPage(html)?.chat_messages).toHaveLength(4);
    expect(said).toEqual(["Saved as Trip plan.html"]);
    expect(closed).toHaveBeenCalled();
    expect(state.undoNote).toBeUndefined();
  });

  it("warns out loud when a secret would go, and hides an address and the person's own words on request", async () => {
    const { c } = stub(chat());
    await open(c);
    await press("Hide 1 password", 250);
    expect(all('[aria-live="assertive"]').map((x) => x.textContent).join()).toContain("will be in it");
    expect(preview()).toContain("4711x");
    await press("Hide 1 email address", 250);
    expect(preview()).not.toContain("priya@acme.test");
    await press("More options");
    const box = all("input").find((x) => (x as HTMLInputElement).placeholder.startsWith("Priya")) as HTMLInputElement;
    await act(() => { box.value = "Trip"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle(260);
    expect(preview()).not.toContain("Trip");
  });

  it("takes a part: ticked messages, a range, and nothing at all", async () => {
    const { c } = stub(chat());
    await open(c);
    await press("Choose");
    await press("Clear", 250);
    expect(document.body.textContent).toContain("No messages chosen");
    expect((named("Save web page") as HTMLButtonElement).disabled).toBe(true);
    await press("Only answers", 250);
    expect(document.body.textContent).toContain("2 of 4 messages");
    expect(preview()).not.toContain("Plan the trip");
    await press("From, to", 250);
    expect(document.body.textContent).toContain("4 messages");
    await press("Markdown");
    await press("What the agent did", 250);
    expect(document.querySelector(".tk-text")?.textContent).toContain("- [x] Looked up trains");
  });

  it("starts from one answer with what was asked for it, as a picture", async () => {
    const { c, kv } = stub(chat());
    await open(c, { id: "c1", item: "i2" });
    expect(document.body.textContent).toContain("Export this answer");
    expect(document.body.textContent).toContain("2 of 4 messages");
    expect(named("Picture").getAttribute("aria-checked")).toBe("true");
    // happy-dom draws nothing: the window says so instead of showing an empty box, and saving says what to do.
    expect(document.body.textContent).toContain("No preview here");
    await press("Save picture", 120);
    expect(document.querySelector(".tk-said")?.textContent).toContain("Could not draw the picture");
    expect(kv.size).toBe(0);
  });

  it("works by keyboard: starts on the kind of file, arrows choose, Escape closes the menu before the window", async () => {
    const { c } = stub(chat()), closed = await open(c);
    const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
    expect(document.activeElement?.textContent).toBe("Web page");
    await key("ArrowRight");
    expect(document.activeElement?.textContent).toBe("PDF");
    expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
    named("Send or keep").focus();
    await press("Send or keep");
    expect(all("[role=menuitem]").length).toBeGreaterThan(1);
    await key("Escape");
    expect(all("[role=menuitem]")).toHaveLength(0);
    expect(closed).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Send or keep");
    expect(all(".tk-page")[0]?.tabIndex).toBe(0);
    await key("Escape");
    expect(closed).toHaveBeenCalled();
  });

  it("copies with formatting, and stays open", async () => {
    const { c } = stub(chat()), closed = await open(c), items: Record<string, Blob>[] = [];
    vi.stubGlobal("ClipboardItem", class { constructor(public x: Record<string, Blob>) { items.push(x); } });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => {} } });
    await press("Copy");
    vi.unstubAllGlobals();
    expect(await items[0]?.["text/html"]?.text()).toContain("<strong>train</strong>");
    expect(await items[0]?.["text/plain"]?.text()).toContain("Go by train.");
    expect(document.querySelector(".tk-said")?.textContent).toBe("Copied with its formatting");
    expect(closed).not.toHaveBeenCalled();
  });

  it("keeps it in Files without writing over a file, makes the folder once, and can take it back", async () => {
    let folder = false;
    const fail = (code: string) => Object.assign(new Error("no"), { code });
    const { c, calls, state } = stub(chat(), { files: ({ action, input }) => {
      if (action === "files.folder.create.v1") { folder = true; return {}; }
      if (action !== "files.create.v1") return {};
      return !folder ? fail("not_found") : input.path === "Chats/Trip plan.html" ? fail("conflict") : { path: input.path, undo: { action: "files.trash.v1", input: { path: input.path } } };
    } });
    const closed = await open(c);
    await press("Send or keep");
    await press("Save in Files", 120);
    expect(calls.map((x) => x.input.path)).toEqual(["Chats/Trip plan.html", "Chats", "Chats/Trip plan.html", "Chats/Trip plan 2.html"]);
    const note = state.undoNote as { text: string; undo: () => Promise<string> };
    expect(note.text).toBe("Saved in Files as Chats/Trip plan 2.html");
    await note.undo();
    expect(calls.at(-1)).toMatchObject({ action: "files.trash.v1" });
    expect(closed).toHaveBeenCalled();
  });

  it("goes to Notes and to another app as Markdown, without what is hidden", async () => {
    const { c, opened, sent } = stub(chat());
    await open(c);
    await press("Send or keep");
    await press("Save to Notes", 120);
    expect(JSON.stringify(opened)).toContain("Go by **train**");
    expect(JSON.stringify(opened)).not.toContain("4711x");
    await press("Send or keep");
    await press("Send to…", 120);
    expect(JSON.stringify(sent)).toContain("Go by **train**");
    expect(JSON.stringify(sent)).not.toContain("4711x");
  });

  it("remembers how it looked, never what was in it", async () => {
    const { c, kv } = stub(chat(), { kept: { format: "markdown", look: "night", show: { times: true, nonsense: true } } });
    await open(c);
    expect(named("Markdown").getAttribute("aria-checked")).toBe("true");
    await press("Web page");
    expect(preview()).toContain("s-night");
    await press("Letter");
    expect(kv.get(TAKEOUT_KEY)).toEqual({ format: "page", look: "letter", show: { steps: false, sources: true, attached: false, times: true } });
  });

  it("says when a chat is empty, gone or can't be read, and tries again", async () => {
    await open(stub(chat({ items: [] })).c);
    expect(document.body.textContent).toContain("Nothing to export yet");
    await act(() => render(null, root));
    await open(stub(undefined).c);
    expect(document.body.textContent).toContain("no longer here");
    await act(() => render(null, root));
    const { c, getConversation } = stub(chat());
    getConversation.mockRejectedValueOnce(new Error("disk"));
    await open(c);
    expect(document.body.textContent).toContain("could not be read");
    await press("Try again");
    expect(document.body.textContent).toContain("4 messages");
  });
});

describe("pictures and maths", () => {
  it("cuts a long picture between two rows, never through one", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ y: i * 27, h: 27 }));
    const parts = cuts([{ y: 0, h: 2700, behind: true }, ...rows], 2700, 1000);
    expect(parts).toEqual([[0, 999], [999, 1998], [1998, 2700]]);
    expect(cuts([{ y: 0, h: 5000 }], 5000, 1000).at(-1)).toEqual([4000, 5000]);
  });
  it("draws maths and leaves money alone", () => {
    expect(drawMath("$a^2$", false)).toContain("<sup>2</sup>");
    expect(drawMath("$5 and $", false)).toBeUndefined();
  });
});
