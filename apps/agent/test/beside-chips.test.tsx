// @vitest-environment happy-dom
// "What's beside this": the split's Browser page, Notes note and whatever another app has open become chips on the message being written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BesideView } from "@mini/sdk";
import { besideChipId, besideNoteId, besideRows, noteChip } from "../src/ui/besideChips";
import { userContent } from "../src/core/vision";
import { attachedRules, systemPrompt } from "../src/core/prompt";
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
    const beside = userContent("Shorten it", [{ kind: "doc", label: "Quarterly plan", text: "One", refId: "beside:note:n1", updatedAt: 5 }]);
    expect(attachedRules([{ role: "user", content: beside }])).toContain("expectedUpdatedAt");
    // A chat with nothing attached does not carry the words.
    expect(attachedRules([{ role: "user", content: "Shorten it" }])).toBe("");
    expect(systemPrompt({ model: "m" } as never, [])).not.toContain("expectedUpdatedAt");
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
    expect(row?.textContent).toContain("Note: Quarterly plan, Page: Pricing page");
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

describe("a task, an event, an app, a PDF or a file beside", () => {
  type Item = Extract<BesideView, { kind: "item" }>["item"];
  const view = (item: Item, itemId = "i5"): BesideView => ({ kind: "item", itemId, title: item.title ?? "", item });
  const TASK = view({ kind: "task", id: "t_1", title: "Call the plumber" }), EVENT = view({ kind: "event", id: "e1", day: "2026-12-28", title: "Design review" });
  const APP = view({ kind: "app", id: "p1", title: "Plant diary" }), PDF = view({ kind: "document", path: "papers/lease.pdf", title: "Lease" }), FILE = view({ kind: "file", path: "src/plan.md", title: "plan.md" });
  const HERE = [
    ["teamboard.task.get.v1", "teamboard"], ["schedule.event.get.v1", "schedule"], ["builder.apps.list.v1", "builder"], ["files.read.v1", "files"], ["reader.text.v1", "reader"],
  ].map(([id, app]) => ({ id, appId: `dev.mini.${app}`, sideEffect: "none" }));
  const answers: Record<string, unknown> = {
    "teamboard.task.get.v1": { id: "t_1", title: "Call the plumber", column: "Doing", columnId: "c2", assignee: null, due: "2026-12-26", labels: ["home"], updatedAt: 1, notes: "n".repeat(700), done: false },
    "schedule.event.get.v1": { id: "e1@2026-12-28", title: "Design review", day: "2026-12-28", start: "2026-12-28T10:00", end: "2026-12-28T11:00", people: ["Asha"], notes: "Bring the sketches" },
    "builder.apps.list.v1": { apps: [{ draftId: "p2", name: "Other" }, { draftId: "p1", name: "Plant diary", about: "When each plant was watered", version: 3 }] },
    "files.read.v1": { path: "src/plan.md", text: "# Plan" },
    "reader.text.v1": { path: "papers/lease.pdf", title: "Lease", pages: [{ page: 1, text: "The rent is due monthly." }], totalPages: 1 },
  };
  const here = (views: BesideView[] = [], invoke = async (a: string): Promise<unknown> => ok(answers[a]), actions: unknown[] = HERE) => {
    const x = start(invoke, views);
    x.c.set({ actions: actions as never });
    return x;
  };

  it("names each by its kind, in the order given, and offers neither a board nor a file that may hold a key", () => {
    const rows = besideRows([TASK, view({ kind: "board", id: "b1", title: "Sketch" }), EVENT, view({ kind: "file", path: "certs/site.pem", title: "site.pem" }), PDF, FILE, APP], []);
    expect(rows.map((r) => `${r.what}: ${r.label}`)).toEqual(["Task: Call the plumber", "Event: Design review", "PDF: Lease", "File: plan.md", "App: Plant diary"]);
  });

  it("reads nothing before the press", async () => {
    const { c, inv } = here([TASK, FILE]);
    expect(await c.besideViews()).toHaveLength(2);
    expect(inv).not.toHaveBeenCalled();
  });

  it("puts a task on the message by its id, with all its notes, as its '@' pick would be", async () => {
    const { c, inv } = here();
    await c.attachBeside(TASK);
    expect(inv.mock.calls).toEqual([["teamboard.task.get.v1", { id: "t_1" }]]);
    const [chip] = c.state.attachments;
    expect(chip).toMatchObject({ kind: "doc", label: "Call the plumber", refId: "pick:task:t_1", untrusted: true, from: { kind: "task", id: "t_1", place: { workspace: "w" } } });
    expect(chip?.text).toContain("Column: Doing");
    expect(chip?.text).toContain("n".repeat(700));
    expect(chip?.text).not.toContain("Finished");
    expect(chip?.text).not.toContain("cut short");
    expect(besideRows([TASK], c.state.attachments)[0]?.added).toBe(true);
  });

  it("puts an event on the message by its id and day, and an app by its id", async () => {
    const { c, inv } = here();
    await c.attachBeside(EVENT);
    await c.attachBeside(APP);
    expect(inv.mock.calls).toEqual([["schedule.event.get.v1", { id: "e1@2026-12-28" }], ["builder.apps.list.v1", {}]]);
    expect(c.state.attachments.map((a) => [a.label, a.refId])).toEqual([["Design review", "pick:event:e1:2026-12-28"], ["Plant diary", "pick:app:p1"]]);
    expect(c.state.attachments[0]?.text).toContain("Time: 10:00 to 11:00");
    expect(c.state.attachments[1]?.text).toContain("version 3");
  });

  it("puts a file and a PDF on the message by their path, and does not offer them again", async () => {
    const { c, inv } = here();
    await c.attachBeside(FILE);
    await c.attachBeside(PDF);
    expect(inv.mock.calls.map(([a, i]) => [a, (i as { path: string }).path])).toEqual([["files.read.v1", "src/plan.md"], ["reader.text.v1", "papers/lease.pdf"]]);
    expect(c.state.attachments.map((a) => a.label)).toEqual(["plan.md", "lease.pdf"]);
    expect(besideRows([FILE, PDF], c.state.attachments).map((r) => r.added)).toEqual([true, true]);
    await c.attachAllBeside();
    expect(inv).toHaveBeenCalledTimes(2);
  });

  it("reads a PDF where only the Reader is there, and says plainly when nothing reads files", async () => {
    const reader = here([], undefined, HERE.filter((a) => a.id.startsWith("reader.")));
    await reader.c.attachBeside(PDF);
    expect(reader.c.state.attachments.map((a) => a.label)).toEqual(["lease.pdf"]);
    const none = here([], undefined, []);
    await none.c.attachBeside(FILE);
    expect(none.c.state.error).toBe("Could not read “plan.md”: no app here can read files.");
    expect(none.inv).not.toHaveBeenCalled();
  });

  it("says one sentence when the app is off, refuses, waits, throws or answers something else, and adds nothing", async () => {
    const say = async (v: BesideView, invoke: (a: string) => Promise<unknown>, actions: unknown[] = HERE) => { const { c } = here([], invoke, actions); await c.attachBeside(v); expect(c.state.attachments).toEqual([]); return c.state.error; };
    expect(await say(TASK, async () => ok({}), [])).toBe("Could not read “Call the plumber”: The Board is not here.");
    expect(await say(TASK, async () => ({ status: "denied", error: { code: "x", message: "You said no." }, invocation: "i" }))).toBe("Could not read “Call the plumber”: You said no.");
    expect(await say(EVENT, async () => ({ status: "pending", invocation: "i" }))).toBe("Waiting for an answer to read “Design review”.");
    expect(await say(EVENT, async () => { throw new Error("raw words"); })).toBe("Could not read “Design review”. It may be gone, or Schedule did not answer.");
    expect(await say(APP, async () => ok({ apps: [{ draftId: "p2", name: "Plant diary" }] }))).toBe("Could not read “Plant diary”. It may be gone, or Builder did not answer.");
    for (const bad of [null, "x", [], { id: 5 }, { id: "t_2", title: "Another" }]) expect(await say(TASK, async () => ok(bad))).toContain("It may be gone");
  });

  it("marks an event that only the person can see, when Schedule gives its words, and never takes a busy block", async () => {
    const event = (o: object) => async () => ok({ ...(answers["schedule.event.get.v1"] as object), ...o });
    const mine = here([], event({ private: true })).c;
    await mine.attachBeside(EVENT);
    expect(mine.state.attachments).toMatchObject([{ private: true, untrusted: true }]);
    const busy = here([], event({ private: true, busy: true })).c;
    await busy.attachBeside(EVENT);
    expect(busy.state.attachments).toEqual([]);
  });

  it("asks only the app a thing belongs to, whatever other apps call their actions", async () => {
    const { c, inv } = here([], undefined, [{ id: "teamboard.task.get.v1", appId: "com.example.other", sideEffect: "none" }]);
    await c.attachBeside(TASK);
    expect(inv).not.toHaveBeenCalled();
    expect(c.state.error).toBe("Could not read “Call the plumber”: The Board is not here.");
  });
});
