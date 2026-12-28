// @vitest-environment happy-dom
// Writing in a team note while a teammate writes in it too, in the real view: the SDK's rooms on one portal, two people.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, shown: null as { key: string; title: string } | null, did: [] as string[] }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    shared: { show: (i: { key: string; title: string } | null) => { mocks.shown = i; }, did: (w: string) => { mocks.did.push(`${mocks.shown?.key}: ${w}`); }, onOpen: () => () => {} },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: {}, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { enter, leave } from "./focus";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(() => { render(null, host); rooms.splice(0).forEach((r) => { r.close(); }); vi.clearAllMocks(); mocks.did.length = 0; });

const PLAN = "Plan\n\nFood\n- bread\n\nPlaces\n- park";
const tick = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Notes open on this device, in a team space where `n_a` says `text`. */
async function open(text = PLAN, role: CollabRole = "member") {
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", text));
  net.portal.set("n_b", note("n_b", "Other note"));
  const scope = noteScope(role), device = net.device(scope);
  mocks.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; },
  } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); });
  await tick();
  await openRow(text.split("\n")[0] ?? "");
  return { net, device };
}
const openRow = async (title: string) => {
  const row = [...host.querySelectorAll<HTMLElement>(".item")].find((x) => x.querySelector(".title")?.textContent === title);
  if (!row) throw new Error(`no row ${title}`);
  await act(async () => { row.click(); });
  await tick();
};
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no text box"); return ta; };
/** The person types `words` at the end of the line that starts with `line` (the caret stays behind them). */
const typeAfter = async (line: string, words: string) => {
  const ta = box();
  await act(async () => {
    ta.focus(); enter(ta);
    const at = ta.value.indexOf(line) + line.length;
    ta.value = ta.value.slice(0, at) + words + ta.value.slice(at);
    ta.setSelectionRange(at + words.length, at + words.length);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = (key: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }); return act(async () => { box().dispatchEvent(e); }).then(() => e); };
const textBefore = () => box().value.slice(0, box().selectionStart);
const banner = () => host.querySelector('[data-testid="conflict-banner"]');
const saved = async (net: Awaited<ReturnType<typeof open>>["net"], text: string) => { await vi.waitFor(() => expect(net.text("n_a")).toBe(text), { timeout: 3000 }); await tick(); };

describe("a team note two people write in", () => {
  it("shows a teammate's edit elsewhere while I type, keeps my caret at my words, and saves both", async () => {
    const { net } = await open();
    await typeAfter("- park", ", noon");
    net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- cheese"));
    await tick();
    const both = "Plan\n\nFood\n- bread\n- cheese\n\nPlaces\n- park, noon";
    expect(box().value).toBe(both);
    expect(textBefore()).toBe(both);
    expect(banner()).toBeNull();
    await typeAfter("- park, noon", " or later");
    await saved(net, `${both} or later`);
    expect(banner()).toBeNull();
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
  });

  it("tells the team that I edited it once it is saved, and not of what a teammate did", async () => {
    const { net } = await open();
    net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- cheese"));
    await tick();
    expect(mocks.shown).toEqual({ key: "n_a", title: "Plan" });
    expect(mocks.did).toEqual([]);
    await typeAfter("- park", ", noon");
    expect(mocks.did).toEqual([]);
    await saved(net, "Plan\n\nFood\n- bread\n- cheese\n\nPlaces\n- park, noon");
    expect(mocks.did).toEqual(["n_a: edited the text"]);
  });

  it("keeps a selection, and a caret when nothing of mine waits", async () => {
    const { net } = await open();
    const ta = box();
    ta.focus();
    ta.setSelectionRange(PLAN.indexOf("Places"), PLAN.indexOf("Places") + 6);
    net.teammate("n_a", (t) => `New title\n${t}`);
    await tick();
    expect(box().value).toBe(`New title\n${PLAN}`);
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("Places");
  });

  it("keeps the line being typed in where it is on screen", async () => {
    const { net } = await open();
    const ta = box();
    ta.focus();
    // No layout here: every line is 20 high, as the hidden copy the view measures with would say.
    const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) { return ((this.parentElement?.firstChild?.textContent ?? "").split("\n").length - 1) * 20; });
    Object.defineProperty(ta, "clientHeight", { configurable: true, value: 100 });
    const at = PLAN.indexOf("- park");
    ta.setSelectionRange(at, at); ta.scrollTop = 60;
    net.teammate("n_a", (t) => `One\nTwo\nThree\n${t}`);
    await tick();
    expect(box().scrollTop).toBe(120);
    top.mockRestore();
  });

  it("asks only when both changed the same words, with both versions there", async () => {
    const { net } = await open();
    await typeAfter("- bread", " and butter");
    net.teammate("n_a", (t) => t.replace("- bread", "- bread and jam"));
    await tick();
    expect(banner()?.textContent).toContain("Their version: Plan");
    expect(box().value).toContain("- bread and butter");
    expect(net.text("n_a")).toContain("- bread and jam");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Keep mine")?.click(); });
    await saved(net, PLAN.replace("- bread", "- bread and butter"));
    // From there on, edits in different places meet again without a question.
    await typeAfter("- park", "!");
    net.teammate("n_a", (t) => t.replace("Plan", "Our plan"));
    await saved(net, PLAN.replace("- bread", "- bread and butter").replace("Plan", "Our plan").replace("- park", "- park!"));
    expect(banner()).toBeNull();
  });

  it("a save that meets a newer version goes again by itself, without an error", async () => {
    const { net, device } = await open();
    let go = () => {};
    device.sends = () => new Promise<void>((r) => { go = r; });
    await typeAfter("- park", " at ten");
    await act(async () => { leave(box()); });
    await tick();
    // It is on its way when a teammate's version gets there first.
    net.portal.set("n_a", note("n_a", PLAN.replace("- bread", "- rice")));
    device.sends = null; go();
    await saved(net, PLAN.replace("- bread", "- rice").replace("- park", "- park at ten"));
    expect(box().value).toBe(net.text("n_a"));
    expect(host.textContent).not.toContain("Not saved");
    expect(banner()).toBeNull();
  });

  it("offline and back: both people's edits are there", async () => {
    const { net, device } = await open();
    device.offline();
    await typeAfter("- park", " (rain: museum)");
    await act(async () => { leave(box()); });
    await tick(30);
    net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- plums"));
    device.back();
    await saved(net, PLAN.replace("- bread", "- bread\n- plums").replace("- park", "- park (rain: museum)"));
    expect(box().value).toBe(net.text("n_a"));
    expect(banner()).toBeNull();
  });

  it("asks when a closed note's offline edit could not be laid together, once it is opened", async () => {
    const { net, device } = await open();
    device.offline();
    await typeAfter("- park", " by bus");
    await act(async () => { leave(box()); });
    await tick(30);
    await openRow("Other note");
    net.teammate("n_a", (t) => t.replace("- park", "- park on foot"));
    device.back();
    await vi.waitFor(() => expect(host.textContent).toContain("Open it to choose which version to keep."), { timeout: 3000 });
    await openRow("Plan");
    expect(banner()?.textContent).toContain("- park on foot");
    expect(box().value).toContain("- park by bus");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Keep both")?.click(); });
    await vi.waitFor(() => expect(net.text("n_a")).toContain("- park by bus"));
    expect(net.text("n_a")).toContain("- park on foot");
    await tick();
    // Chosen: it does not ask again.
    await openRow("Other note"); await openRow("Plan");
    expect(banner()).toBeNull();
  });

  /** A teammate takes the note off the team, by deleting it or by moving it to another workspace. */
  const takenOff = async (net: Awaited<ReturnType<typeof open>>["net"], id: string) => {
    const theirs = await createCollabRoom<Note>(net.device(noteScope("member", "asha")).host, "notes", { presenceMs: 0 });
    rooms.push(theirs);
    await theirs.remove(id);
  };

  it.each(["Keep mine", "Accept deletion"])("the open note is gone when I am back: asks what to do with my offline words (%s)", async (choice) => {
    const { net, device } = await open();
    device.offline();
    await typeAfter("- park", " by bus");
    await act(async () => { leave(box()); });
    await tick(30);
    await takenOff(net, "n_a");
    device.back();
    await vi.waitFor(() => expect(banner()?.textContent).toContain("deleted this note while you had unsaved changes"), { timeout: 3000 });
    await tick(30);
    expect(banner()).not.toBeNull();
    expect(box().value).toContain("- park by bus");
    await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === choice)?.click(); });
    await tick(30);
    expect(banner()).toBeNull();
    expect(net.text("n_a")).toBeUndefined();
    const kept = Object.values(net.portal.entries).filter((e) => String((e?.value as Note | undefined)?.text).includes("- park by bus"));
    expect(kept).toHaveLength(choice === "Keep mine" ? 1 : 0);
    // Whatever was chosen, the other notes open.
    await openRow("Other note");
    expect(box().value).toBe("Other note");
  });

  it("a closed note is gone when I am back: my offline words are kept as a new note, and it says so", async () => {
    const { net, device } = await open();
    device.offline();
    await typeAfter("- park", " by bus");
    await act(async () => { leave(box()); });
    await tick(30);
    await openRow("Other note");
    await takenOff(net, "n_a");
    device.back();
    await vi.waitFor(() => expect(host.textContent).toContain("Your version was kept as a new note."), { timeout: 3000 });
    await openRow("Plan");
    expect(box().value).toContain("- park by bus");
  });

  it("does not touch the text box in the middle of a word an input method is writing", async () => {
    const { net } = await open();
    const ta = box();
    await act(async () => { ta.focus(); ta.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await typeAfter("- park", " に");
    net.teammate("n_a", (t) => t.replace("- bread", "- rice"));
    await tick();
    expect(ta.value).toBe(PLAN.replace("- park", "- park に"));
    ta.value = PLAN.replace("- park", "- park 日本");
    await act(async () => { ta.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await saved(net, PLAN.replace("- bread", "- rice").replace("- park", "- park 日本"));
    expect(box().value).toBe(net.text("n_a"));
  });

  it("undo takes back my edit and leaves the teammate's; redo puts mine back", async () => {
    const { net } = await open();
    await typeAfter("- park", " at ten");
    // Until someone else's edit goes in, the text box's own undo is left alone.
    expect((await press("z", { ctrlKey: true })).defaultPrevented).toBe(false);
    net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- cheese"));
    await tick();
    const theirs = PLAN.replace("- bread", "- bread\n- cheese");
    expect((await press("z", { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(box().value).toBe(theirs);
    await press("z", { ctrlKey: true });
    expect(box().value).toBe(theirs);
    await press("Z", { ctrlKey: true, shiftKey: true });
    expect(box().value).toBe(theirs.replace("- park", "- park at ten"));
    await saved(net, theirs.replace("- park", "- park at ten"));
  });

  it("a very long note stays quick", async () => {
    const long = Array.from({ length: 1500 }, (_, i) => `Line ${i} of a long list of things`).join("\n");
    const { net } = await open(long);
    await typeAfter("Line 1400 of a long list of things", " (mine)");
    net.teammate("n_a", (t) => t.replace("Line 7 of", "Line seven of").replace("Line 1490 of", "Line 1490, of"));
    const from = performance.now();
    await tick();
    expect(performance.now() - from).toBeLessThan(1000);
    const both = long.replace("Line 7 of", "Line seven of").replace("Line 1490 of", "Line 1490, of").replace("Line 1400 of a long list of things", "Line 1400 of a long list of things (mine)");
    expect(box().value).toBe(both);
    await saved(net, both);
  });

  it("a viewer sees the edits arrive, keeps their place, and sends nothing", async () => {
    const { net, device } = await open(PLAN, "viewer");
    await showWords(host);
    const ta = box();
    ta.focus();
    ta.setSelectionRange(PLAN.length, PLAN.length);
    net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- cheese"));
    await tick();
    expect(box().value).toBe(PLAN.replace("- bread", "- bread\n- cheese"));
    expect(textBefore()).toBe(box().value);
    expect(device.h.requests.filter((r) => r.path.includes("/ops") && r.method === "POST")).toEqual([]);
  });
});
