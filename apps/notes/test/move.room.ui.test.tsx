// @vitest-environment happy-dom
// "Move words to another note" (labs) in a team's notes: through the room's own save, on top of what a teammate wrote, never out of the
// room; one Undo; a teammate's change that Undo leaves alone; and not offered to someone who may only read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, own: { list: vi.fn(async () => [{ id: "n_mine", text: "Only mine", title: "Only mine", kind: "note", pinned: false, createdAt: 1, updatedAt: 1 }]), create: vi.fn(), update: vi.fn(), get: vi.fn(), remove: vi.fn(), trash: async () => [], search: async () => [], revisions: async () => [] } }));
vi.mock("../src/api", () => ({ api: mocks.own, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: { labsMovePart: true }, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import "../src/move/MovePanel";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(async () => { await act(async () => { render(null, host); }); rooms.splice(0).forEach((r) => { r.close(); }); vi.clearAllMocks(); });

const DAY = "Monday\n\n## Food\n- bread\n- [ ] milk\n\n## Places\n- park", PLAN = "Plan\n\nStart early.";
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(role: CollabRole = "member") {
  const net = sharedNotes();
  net.portal.set("n_day", note("n_day", DAY)); net.portal.set("n_plan", note("n_plan", PLAN));
  const scope = noteScope(role), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await press([...host.querySelectorAll(".item")].find((x) => x.querySelector(".title")?.textContent === "Monday"));
  return { net, device };
}
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(20); };
const button = (words: string, within: ParentNode | null = document) => [...(within?.querySelectorAll("button") ?? [])].find((b) => b.textContent === words);
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const line = () => document.querySelector(".move-line p")?.textContent;
const ask = async (words: string) => {
  const at = box().value.indexOf(words) + 1;
  box().focus(); box().setSelectionRange(at, at);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await tick();
};
const toPlan = async () => {
  const find = document.querySelector<HTMLInputElement>(".move-find input") as HTMLInputElement;
  // Only this room's notes are offered.
  expect([...document.querySelectorAll(".move-title")].map((t) => t.textContent)).toEqual(["Plan", "New note “Food”"]);
  await act(async () => { find.value = "plan"; find.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick();
};
const FOOD = "## Food\n- bread\n- [ ] milk";

describe("a team's notes", () => {
  it("moves through the room, on top of a teammate's newer text, and one Undo takes back both", async () => {
    const { net } = await open();
    await ask("Food"); await toPlan();
    await act(async () => { net.teammate("n_plan", (t) => `${t}\nBring a coat.`); }); await tick();
    await press(button("Move"));
    await vi.waitFor(() => expect(net.text("n_day")).toBe(DAY.replace(FOOD, "## [[Plan|Food]]")));
    expect(net.text("n_plan")).toBe(`${PLAN}\nBring a coat.\n\n${FOOD}`); expect(line()).toBe("Moved to “Plan”.");
    await press(button("Undo", document.querySelector(".move-line")));
    await vi.waitFor(() => expect(net.text("n_plan")).toBe(`${PLAN}\nBring a coat.`));
    expect(net.text("n_day")).toBe(DAY); expect(box().value).toBe(DAY);
    // Nothing went near this person's own notes.
    for (const call of [mocks.own.create, mocks.own.update, mocks.own.remove, mocks.own.get]) expect(call).not.toHaveBeenCalled();
  });

  it("makes the new note in the room, and Undo takes it away again", async () => {
    const { net } = await open();
    await ask("Food"); await press(document.querySelector(".move-new")); await press(button("Move"));
    await vi.waitFor(() => expect(net.text("n_day")).toContain("## [[Food]]"));
    const made = Object.keys(net.portal.entries).find((id) => net.text(id)?.startsWith("# Food\n\n- bread"));
    expect(made).toBeTruthy(); expect(mocks.own.create).not.toHaveBeenCalled();
    await press(button("Undo", document.querySelector(".move-line")));
    await vi.waitFor(() => expect(net.text("n_day")).toBe(DAY)); expect(net.text(made ?? "")).toBeUndefined();
  });

  it("Undo leaves both alone when a teammate wrote in either since", async () => {
    const { net } = await open();
    await ask("Food"); await toPlan(); await press(button("Move"));
    await vi.waitFor(() => expect(net.text("n_day")).toContain("[[Plan|Food]]"));
    await act(async () => { net.teammate("n_day", (t) => `${t}\n- lake`); }); await tick(30);
    await press(button("Undo", document.querySelector(".move-line")));
    expect(line()).toMatch(/^Nothing was undone\. “Monday” changed since/);
    expect(net.text("n_plan")).toContain(FOOD); expect(net.text("n_day")).toMatch(/- lake$/);
  });

  it("a teammate writes here between the two saves: what they wrote stays, and only the part leaves", async () => {
    const { net } = await open();
    await ask("Food"); await toPlan();
    const done = new Promise<void>((r) => setTimeout(r, 0));
    await act(async () => { button("Move")?.click(); net.teammate("n_day", (t) => t.replace("- park", "- park\n- lake")); await done; }); await tick(60);
    const [day, plan] = [net.text("n_day") ?? "", net.text("n_plan") ?? ""];
    expect(day).toContain("- lake"); expect(`${day}\n${plan}`).toContain("- [ ] milk");
    if (line()?.startsWith("Moved")) { expect(day).not.toContain("- [ ] milk"); expect(plan).toContain(FOOD); }
  });

  it("view only: no button, no key, no row in More", async () => {
    await open("viewer"); await ask("Food");
    expect(document.querySelector(".move-panel, .format-bar, .move-line")).toBeNull();
    await press(host.querySelector('.editor .bar [aria-label="More"]'));
    expect(document.querySelector('[role="menu"]')).not.toBeNull(); expect(document.body.textContent).not.toContain("Move words");
  });
});
