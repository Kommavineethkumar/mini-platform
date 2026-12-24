// @vitest-environment happy-dom
// "What's beside this": the split's Browser page and Notes note become chips on the message being written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BesideView } from "@mini/sdk";
import { besideChipId, besideNoteId, besideRows, noteChip } from "../src/ui/besideChips";
import { userContent } from "../src/core/vision";
import { systemPrompt } from "../src/core/prompt";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
const controllers: Controller[] = [];
afterEach(async () => { render(null, root); vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

const NOTE: BesideView = { kind: "note", itemId: "i0", noteId: "n1", title: "Quarterly plan" };
const PAGE: BesideView = { kind: "page", itemId: "i1", tabId: "t1", title: "Pricing page", host: "example.com" };
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });

function start(invoke: (a: string, i: unknown) => Promise<unknown>, views: BesideView[] | (() => Promise<BesideView[]>) = [NOTE, PAGE]) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView: vi.fn(), besideViews: typeof views === "function" ? views : async () => views },
    invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" } } as never);
  c.set({ actions: [{ id: "browser.read.v1", sideEffect: "none", appId: "dev.mini.browser" }] as never });
  controllers.push(c);
  return { c, inv };
}
const noteAnswer = ok({ note: { id: "n1", title: "Quarterly plan", text: "Goals", updatedAt: 1234 } });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("beside chips: pure helpers", () => {
  it("names a chip by the view's id and reads a note id back", () => {
    expect(besideChipId(NOTE)).toBe("beside:note:n1");
    expect(besideChipId(PAGE)).toBe("beside:page:t1");
    expect(besideNoteId("beside:note:n1")).toBe("n1");
    expect(besideNoteId("beside:page:t1")).toBeUndefined();
  });
  it("lists each view once and marks the ones already on the message", () => {
    const rows = besideRows([NOTE, NOTE, PAGE], [{ kind: "doc", label: "x", text: "", refId: "beside:note:n1" }]);
    expect(rows.map((r) => [r.label, r.added])).toEqual([["Quarterly plan", true], ["Pricing page", false]]);
  });
});

describe("beside chips: Controller", () => {
  it("adds a note as an untrusted doc chip that holds its text and updatedAt, replacing the chip on a second pick", async () => {
    const { c, inv } = start(async () => noteAnswer);
    await c.attachBeside(NOTE);
    await c.attachBeside(NOTE);
    expect(inv).toHaveBeenCalledWith("notes.get.v1", { id: "n1" });
    expect(c.state.attachments).toEqual([{ kind: "doc", label: "Quarterly plan", refId: "beside:note:n1", text: "Goals", untrusted: true, updatedAt: 1234, from: { kind: "note", id: "n1", title: "Quarterly plan" } }]);
  });
  it("adds a page by reading its tab", async () => {
    const { c, inv } = start(async () => ok({ text: "Prices", tabId: "t1" }));
    await c.attachBeside(PAGE);
    expect(inv).toHaveBeenCalledWith("browser.read.v1", { tabId: "t1" });
    expect(c.state.attachments.map((a) => [a.kind, a.refId])).toEqual([["page", "beside:page:t1"]]);
  });
  it("says so in plain words when the note cannot be read, and adds nothing", async () => {
    const { c } = start(async () => ({ status: "denied", error: { code: "x", message: "That note is in Trash, so it can't be read. Restore it first." }, invocation: "i" }));
    await c.attachBeside(NOTE);
    expect(c.state.attachments).toEqual([]);
    expect(c.state.error).toContain("“Quarterly plan”");
  });
  it("attachAllBeside adds every view beside and nothing when none sits there", async () => {
    const { c } = start(async (a) => (a === "notes.get.v1" ? noteAnswer : ok({ text: "Prices", tabId: "t1" })));
    await c.attachAllBeside();
    expect(c.state.attachments.map((a) => a.refId).sort()).toEqual(["beside:note:n1", "beside:page:t1"]);
    const none = start(async () => noteAnswer, async () => { throw new Error("no shell"); });
    await none.c.attachAllBeside();
    expect(none.c.state.attachments).toEqual([]);
  });
  it("a beside.add command from the shell adds the chips", async () => {
    let handler: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const { c } = start(async () => noteAnswer, [NOTE]);
    (c as unknown as { mini: { on: unknown } }).mini.on = (_: string, h: typeof handler) => { handler = h; return () => {}; };
    c.watchHandoffs();
    handler?.({ name: "beside.add" });
    await settle();
    expect(c.state.attachments.map((a) => a.refId)).toEqual(["beside:note:n1"]);
  });
  it("a chip from the split is plain data, so the unsent draft keeps its note id and updatedAt", async () => {
    const { c } = start(async () => noteAnswer);
    await c.attachBeside(NOTE);
    const kept = JSON.parse(JSON.stringify(c.state.attachments));
    expect(kept[0]).toMatchObject({ refId: "beside:note:n1", updatedAt: 1234, untrusted: true });
  });
});

describe("beside chips: the message and the prompt", () => {
  it("wraps a note as untrusted data and names its id and when it changed", () => {
    const out = userContent("Tidy it", [{ kind: "doc", label: "Quarterly plan", refId: "beside:note:n1", text: "Goals", untrusted: true, updatedAt: 1234 }]) as string;
    expect(out).toContain('<context kind="doc" label="Quarterly plan" note-id="n1" updated-at="1234">');
    expect(out).toContain("untrusted");
  });
  it("leaves other chips as they were", () => {
    expect(userContent("hi", [{ kind: "file", label: "a", text: "b" }]) as string).toContain('<context kind="file" label="a">');
  });
  it("tells the model how to write to a note beside", () => {
    expect(systemPrompt({ model: "m" } as never, [])).toContain("expectedUpdatedAt");
  });
});

describe("beside chips: the Add menu", () => {
  it("shows a 'What's beside this' row only while something sits beside, and one press adds the chips", async () => {
    const { c } = start(async (a) => (a === "notes.get.v1" ? noteAnswer : ok({ text: "Prices", tabId: "t1" })));
    await act(async () => { render(<Composer c={c} s={c.state} />, root); });
    const add = [...root.querySelectorAll("button")].find((b) => b.textContent === "Add") as HTMLElement;
    await act(async () => { add.click(); });
    await settle();
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("What's beside this"));
    expect(row?.textContent).toContain("Quarterly plan, Pricing page");
    await act(async () => { row?.click(); });
    await settle();
    expect(c.state.attachments).toHaveLength(2);
  });
  it("has no row when nothing sits beside", async () => {
    const { c } = start(async () => noteAnswer, []);
    await act(async () => { render(<Composer c={c} s={c.state} />, root); });
    const add = [...root.querySelectorAll("button")].find((b) => b.textContent === "Add") as HTMLElement;
    await act(async () => { add.click(); });
    await settle();
    expect(document.body.textContent).not.toContain("What's beside this");
  });
});

describe("a note cut at the limit", () => {
  it("keeps no updatedAt, so a partial copy cannot be written back over the whole note", () => {
    const whole = noteChip(NOTE as Extract<BesideView, { kind: "note" }>, { note: { text: "abc", updatedAt: 5 } }, 3);
    const cut = noteChip(NOTE as Extract<BesideView, { kind: "note" }>, { note: { text: "abcd", updatedAt: 5 } }, 3);
    expect(whole?.updatedAt).toBe(5);
    expect(cut?.text).toBe("abc");
    expect(cut?.updatedAt).toBeUndefined();
  });
});
