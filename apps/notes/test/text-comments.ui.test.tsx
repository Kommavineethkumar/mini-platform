// @vitest-environment happy-dom
// "Comments on the text" (labs) in the real view: two people with the same team note open, each with Notes of their own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, settings: {} as Record<string, unknown>, toast: vi.fn(), toastError: vi.fn(), invoke: vi.fn(), cap: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: async () => [{ id: "n_mine", text: "My own note", pinned: false, createdAt: 1, updatedAt: 1, title: "My own note", tags: [], links: [] }], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; }, get settings() { return mocks.settings; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, cap: mocks.cap, invoke: mocks.invoke,
    ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { COMMENTS_ROOM, problemWith, type ThreadValue } from "../src/comments/model";
import { FakeRoom, Shared } from "./fake-comments";
import { enter } from "./focus";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const PLAN = "Plan\n\nWe leave on Friday at nine.\n\n- bread and cheese\n- the red balloon";
const tick = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
type Net = ReturnType<typeof sharedNotes>;
let ends: (() => void)[] = [];
beforeEach(() => { mocks.settings = { labsNoteComments: true }; mocks.cap.mockResolvedValue({ actions: [] }); mocks.invoke.mockResolvedValue({ status: "ok", output: {} }); });
afterEach(() => { ends.forEach((f) => { f(); }); ends = []; vi.clearAllMocks(); document.body.replaceChildren(); });

/** One person with Notes open on a device of their own. `mini.collab` is theirs while something of theirs is done. */
class Person {
  host = document.createElement("div");
  comments: FakeRoom | null = null;
  asked: string[] = [];
  private collab: MiniCollab;
  constructor(net: Net, readonly shared: Shared, readonly name: string, readonly role: CollabRole = "member", personal = false) {
    document.body.append(this.host);
    const scope = noteScope(role, name), device = net.device(scope);
    const at = personal ? { ...scope, kind: "personal" } : scope;
    this.collab = {
      scope: () => at, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
      room: async (what: string, opts: object) => {
        this.asked.push(what);
        if (what === COMMENTS_ROOM) { const r = new FakeRoom(shared, scope, problemWith); r.readOnly = role === "viewer"; this.comments = r; return r; }
        const r = await createCollabRoom<Note>(device.host, what, { ...opts, presenceMs: 0 });
        ends.push(() => r.close());
        return r;
      },
    } as unknown as MiniCollab;
    ends.push(() => render(null, this.host));
  }
  async do(what: () => void | Promise<void>) { mocks.collab = this.collab; await act(async () => { await what(); }); await tick(); }
  async open(title = "Plan") { await this.do(() => render(<App />, this.host)); await this.row(title); }
  row(title: string) {
    return this.do(() => { const r = [...this.host.querySelectorAll<HTMLElement>(".item")].find((x) => x.querySelector(".title")?.textContent === title); if (!r) throw new Error(`no row ${title}`); r.click(); });
  }
  get text() { const ta = this.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no text box"); return ta; }
  get panel() { return this.host.querySelector<HTMLElement>(".note-comments"); }
  get count() { return this.host.querySelector(".nc-count")?.textContent ?? null; }
  /** The words marked in the note as it stands on this person's screen. */
  get marked() {
    const layer = this.host.querySelector(".comment-layer .find-sheet")?.textContent ?? "", all = painted.get("note-comment") ?? [], here = painted.get("note-comment-here") ?? [];
    return layer ? [...all, ...here].filter((r) => this.host.contains(r.startContainer)).map((r) => r.toString()).sort() : [];
  }
  box(label: string) { const el = this.panel?.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`); if (!el) throw new Error(`no box ${label}`); return el; }
  select(words: string) { return this.do(() => { const ta = this.text, at = ta.value.indexOf(words); ta.focus(); enter(ta); ta.setSelectionRange(at, at + words.length); }); }
  async write(label: string, words: string) { await this.do(() => { const el = this.box(label); el.focus(); el.value = words; el.setSelectionRange(words.length, words.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  key(el: Element, key: string, more: KeyboardEventInit = {}) { return this.do(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); }); }
  press(words: string, within: ParentNode | null = this.host) {
    return this.do(() => { const b = [...(within ?? document).querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === words); if (!b) throw new Error(`no button ${words}`); b.click(); });
  }
  /** Choose words in the note, write about them, post. */
  async comment(on: string, words: string) { await this.select(on); await this.key(this.text, "N", { code: "KeyN", altKey: true, shiftKey: true }); await this.write("Your comment", words); await this.press("Post comment"); }
  /** Type in the note: the text becomes `to(text)`, the caret behind what changed. */
  type(to: (t: string) => string, caret: number) { return this.do(() => { const ta = this.text; ta.focus(); enter(ta); ta.value = to(ta.value); ta.setSelectionRange(caret, caret); ta.dispatchEvent(new Event("input", { bubbles: true })); }); }
}

/** What the page paints: happy-dom has no highlights of its own. */
const painted = new Map<string, Range[]>();
class FakeHighlight { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } }
beforeEach(() => {
  painted.clear();
  vi.stubGlobal("Highlight", FakeHighlight);
  vi.stubGlobal("CSS", { ...globalThis.CSS, escape: (s: string) => s, highlights: { set: (k: string, h: FakeHighlight) => painted.set(k, h.ranges), delete: (k: string) => painted.delete(k) } });
  return () => vi.unstubAllGlobals();
});

function team() {
  const net = sharedNotes(), shared = new Shared();
  net.portal.set("n_a", note("n_a", PLAN));
  net.portal.set("n_b", note("n_b", "Other note\n\nbread and cheese"));
  return { net, shared };
}
async function two(role: CollabRole = "member") {
  const { net, shared } = team(), asha = new Person(net, shared, "Asha"), priya = new Person(net, shared, "Priya", role);
  await asha.open(); await priya.open();
  return { net, shared, asha, priya };
}
const quotes = (p: Person, list: string) => [...(p.panel?.querySelectorAll(`ul[aria-label="${list}"] .nc-quote`) ?? [])].map((x) => x.textContent);
const PLACED = "Comments on the text", REMOVED = "Comments on text that was removed";

describe("comments on the text of a team note", () => {
  it("one that is written and not sent is told to Mini, so that quitting asks first and the page is not dropped, also with another note open", async () => {
    const told: boolean[] = [];
    vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; on?: boolean }) => { if (m?.type === "unsaved") told.push(!!m.on); } } as never);
    try {
      const { net, shared } = team(), asha = new Person(net, shared, "Asha");
      await asha.open();
      await asha.select("the red balloon"); await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
      expect(told).toEqual([]);
      await asha.write("Your comment", "Is it paid for?");
      expect(told).toEqual([true]);
      await asha.row("Other note");
      expect(told).toEqual([true]);
      await asha.row("Plan");
      await asha.press("Post comment");
      expect(told).toEqual([true, false]);
    } finally { vi.restoreAllMocks(); }
  });
  it("with the format bar on, Comment is in that bar and nothing else stands by the chosen words", async () => {
    mocks.settings = { labsNoteComments: true, labsFormat: true };
    const { asha } = await two();
    await asha.key(asha.text, "ArrowRight", { shiftKey: true });
    await asha.select("the red balloon"); await asha.do(() => { document.dispatchEvent(new Event("selectionchange")); }); await tick(260);
    const bars = () => [...document.querySelectorAll(".nc-bubble, .format-bar")];
    expect(bars().map((b) => b.getAttribute("aria-label"))).toEqual(["Format"]);
    await asha.press("Comment", bars()[0]);
    expect(asha.box("Your comment")).toBeTruthy();
    expect(asha.panel?.textContent).toContain("the red balloon");
    expect(bars()).toEqual([]);
  });
  it.each([[false, "Chosen words"], [true, "Format"]])("with Reword on and the format bar %s, Comment comes first in the one bar", async (labsFormat, name) => {
    mocks.settings = { labsNoteComments: true, labsReword: true, labsFormat };
    const { asha } = await two();
    await asha.key(asha.text, "ArrowRight", { shiftKey: true });
    await asha.select("the red balloon"); await asha.do(() => { document.dispatchEvent(new Event("selectionchange")); }); await tick(260);
    const bars = () => [...document.querySelectorAll(".nc-bubble, .format-bar")];
    expect(bars().map((b) => b.getAttribute("aria-label"))).toEqual([name]);
    expect([...(bars()[0]?.querySelectorAll(".format-more") ?? [])].map((b) => b.textContent)).toEqual(labsFormat ? ["Comment"] : ["Comment", "Suggest a change", "Reword", "Find support for this"]);
    await asha.press("Comment", bars()[0]);
    expect(asha.box("Your comment")).toBeTruthy();
    expect(bars()).toEqual([]);
  });
  it("one person comments, the other sees the words marked, answers and resolves; the note's text holds none of it", async () => {
    const { net, shared, asha, priya } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    expect(shared.entries.size).toBe(1);
    expect(net.text("n_a")).toBe(PLAN);
    expect(asha.text.value).toBe(PLAN);
    expect(asha.panel?.textContent).toContain("Is it paid for?");
    // Priya's panel is closed: the count and the mark are all there is.
    expect(priya.count).toBe("1 comment");
    expect(priya.panel).toBeNull();
    expect(priya.host.querySelector(".comment-layer")).not.toBeNull();
    await priya.press("1 comment");
    expect(quotes(priya, PLACED)).toEqual(["the red balloon"]);
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    expect(priya.marked).toEqual(["the red balloon"]);
    await priya.write("Your reply", "Yes, since Monday");
    await priya.key(priya.box("Your reply"), "Enter", { ctrlKey: true });
    expect(asha.panel?.textContent).toContain("Yes, since Monday");
    expect(asha.panel?.textContent).toContain("Priya");
    await priya.press("Resolve");
    expect(asha.count).toBeNull();
    expect(asha.panel?.textContent).toContain("Resolved by Priya");
    await asha.press("Reopen");
    expect(priya.count).toBe("1 comment");
    expect([...shared.entries.keys()].map((k) => k[0]).sort()).toEqual(["r", "s", "t"]);
  });

  it("the caret stays where it is while a teammate comments", async () => {
    const { asha, priya } = await two();
    await priya.type((t) => t.replace("nine.", "nine. Bring"), PLAN.indexOf("nine.") + 11);
    const caret = priya.text.selectionStart;
    await asha.comment("bread and cheese", "And plums?");
    expect(document.activeElement).not.toBe(null);
    expect(priya.text.selectionStart).toBe(caret);
    expect(priya.text.value).toContain("nine. Bring");
  });

  it("stays on its words while a teammate writes above it, and inside it", async () => {
    const { net, asha, priya } = await two();
    await asha.comment("bread and cheese", "Enough for six?");
    await act(async () => net.teammate("n_a", (t) => `Read me first\n\n${t}`));
    await tick(400);
    expect(quotes(priya, PLACED)).toEqual([]);
    await priya.press("1 comment");
    expect(quotes(priya, PLACED)).toEqual(["bread and cheese"]);
    expect(asha.panel?.textContent).not.toContain("were edited");
    await act(async () => net.teammate("n_a", (t) => t.replace("bread and cheese", "bread and a lot of cheese")));
    await tick(400);
    expect(quotes(asha, PLACED)).toEqual(["bread and cheese"]);
    expect(asha.panel?.textContent).toContain("These words were edited after the comment.");
    // One page, two people: what is painted is of whoever was drawn last.
    expect([...asha.marked, ...priya.marked]).toEqual(["bread and a lot of cheese"]);
  });

  it("is kept under the words it was about when they are removed, and goes back to them when they return", async () => {
    const { net, asha } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    await act(async () => net.teammate("n_a", (t) => t.replace("\n- the red balloon", "")));
    await tick(400);
    expect(asha.panel?.textContent).toContain("On text that was removed");
    expect(quotes(asha, REMOVED)).toEqual(["the red balloon"]);
    expect(asha.panel?.textContent).toContain("Is it paid for?");
    expect(asha.marked).toEqual([]);
    expect(asha.count).toBe("1 comment");
    await act(async () => net.teammate("n_a", () => PLAN));
    await tick(400);
    expect(quotes(asha, REMOVED)).toEqual([]);
    expect(quotes(asha, PLACED)).toEqual(["the red balloon"]);
  });

  it("the marks' copy of the text keeps up with typing, and the caret is left alone", async () => {
    const { net, shared } = team(), asha = new Person(net, shared, "Asha");
    await asha.open();
    await asha.comment("the red balloon", "Is it paid for?");
    await asha.press("Close comments");
    // Ranges move with their text by themselves in a browser; happy-dom's do not, so what is looked at is the copy.
    for (let i = 0; i < 4; i++) {
      await asha.type((t) => `x${t}`, i + 1);
      expect(asha.text.selectionStart).toBe(i + 1);
      expect(asha.host.querySelector(".comment-layer .find-sheet")?.textContent).toBe(asha.text.value);
    }
    await tick(200);
    expect(asha.marked).toEqual(["the red balloon"]);
  });

  it("belongs to its own note, and goes from the screen when that note is deleted", async () => {
    const { net, asha, priya } = await two();
    await asha.comment("bread and cheese", "Enough?");
    await asha.row("Other note");
    expect(asha.count).toBeNull();
    expect(quotes(asha, PLACED)).toEqual([]);
    await priya.press("1 comment");
    const r = net.device(noteScope("member", "Sam"));
    const room = await createCollabRoom<Note>(r.host, "notes", { presenceMs: 0 });
    ends.push(() => room.close());
    await act(async () => { await room.remove("n_a"); });
    await tick(400);
    expect(priya.panel).toBeNull();
    expect(priya.count).toBeNull();
    expect(priya.host.querySelector(".comment-layer")).toBeNull();
  });
});

describe("who may do what", () => {
  it("a viewer reads, and is offered nothing to write with", async () => {
    const { shared, asha, priya } = await two("viewer");
    await asha.comment("the red balloon", "Is it paid for?");
    await priya.press("1 comment");
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    expect(priya.panel?.textContent).toContain("Is it paid for?");
    expect(priya.panel?.textContent).toContain("You can read comments here, but not write them.");
    expect(priya.panel?.querySelector("textarea")).toBeNull();
    expect([...(priya.panel?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).not.toEqual(expect.arrayContaining(["Resolve", "Delete", "Comment on the chosen words"]));
    await showWords(priya.host);
    await priya.select("bread and cheese");
    await tick(260);
    expect(document.querySelector(".nc-bubble")).toBeNull();
    await priya.key(priya.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    expect(priya.panel?.querySelector("textarea")).toBeNull();
    expect(shared.entries.size).toBe(1);
  });

  it("a refused write keeps the words, and they can be sent again", async () => {
    const { shared, asha } = await two();
    await asha.select("the red balloon");
    await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    await asha.write("Your comment", "Is it paid for?");
    if (asha.comments) asha.comments.fail = Object.assign(new Error("full"), { collabCode: "collab_too_large" });
    await asha.press("Post comment");
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining("no room"));
    expect(asha.box("Your comment").value).toBe("Is it paid for?");
    // Another note and back: still there.
    await asha.row("Other note"); await asha.row("Plan");
    expect(asha.box("Your comment").value).toBe("Is it paid for?");
    if (asha.comments) asha.comments.fail = null;
    await asha.press("Post comment");
    expect(shared.entries.size).toBe(1);
    // The same for a reply.
    if (asha.comments) asha.comments.fail = new Error("no");
    await asha.write("Your reply", "Asked again");
    await asha.press("Reply");
    expect(asha.box("Your reply").value).toBe("Asked again");
    expect(shared.entries.size).toBe(1);
  });

  it("Reply, and what is let go of, leave the keyboard in the comments", async () => {
    const { shared, asha } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    const press = async (words: string) => { [...(asha.panel?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === words)?.focus(); await asha.press(words, asha.panel); };
    await asha.write("Your reply", "Yes");
    await press("Reply");
    expect(shared.entries.size).toBe(2);
    expect(document.activeElement).toBe(asha.box("Your reply"));
    await asha.do(() => { asha.comments?.kept.push({ id: "r.aaaaaaaaaa.bbbbbbbbbb", op: "set", value: { t: "reply", text: "Held back" }, code: "collab_forbidden", at: 1 }); asha.comments?.emit("unsent"); });
    expect(asha.panel?.textContent).toContain("Held back");
    await press("Let it go"); await tick(60);
    expect(asha.panel?.textContent).not.toContain("Held back");
    expect(document.activeElement).toBe(asha.panel?.querySelector("h2"));
  });
  it("only one's own words can be deleted; replies stay when the first comment goes", async () => {
    const { shared, asha, priya } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    await priya.press("1 comment");
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    expect(priya.panel?.querySelector('[aria-label="Delete"]')).toBeNull();
    await priya.write("Your reply", "Yes"); await priya.press("Reply");
    await asha.press("Delete", asha.panel);
    await asha.press("Delete", document.querySelector('[role="dialog"], [role="alertdialog"]')?.querySelector("button.danger")?.parentElement ?? null);
    expect(priya.panel?.textContent).not.toContain("Is it paid for?");
    expect(priya.panel?.textContent).toContain("Asha deleted the first comment.");
    expect(priya.panel?.textContent).toContain("Yes");
    expect(shared.entries.size).toBe(2);
  });

  it("one's own words can be changed, by nobody else, and read as edited to both", async () => {
    const { shared, asha, priya } = await two();
    await asha.comment("the red balloon", "Is it payed for?");
    await priya.press("1 comment");
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    expect(priya.panel?.querySelector('[aria-label="Edit"]')).toBeNull();
    await priya.write("Your reply", "Yes"); await priya.press("Reply");
    await asha.press("Edit", asha.panel);
    expect(asha.box("Your words").value).toBe("Is it payed for?");
    expect(document.activeElement).toBe(asha.box("Your words"));
    // Escape leaves everything as it was, and the panel open.
    await asha.write("Your words", "No");
    await asha.key(asha.box("Your words"), "Escape");
    expect(asha.panel?.textContent).toContain("Is it payed for?");
    expect((document.activeElement as HTMLElement | null)?.getAttribute("aria-label")).toBe("Edit");
    await asha.press("Edit", asha.panel);
    await asha.write("Your words", "  ");
    expect([...(asha.panel?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Save")?.disabled).toBe(true);
    await asha.write("Your words", "Is it paid for?");
    await asha.press("Save", asha.panel);
    for (const p of [asha, priya]) {
      const said = [...(p.panel?.querySelectorAll(".nc-said") ?? [])].map((x) => x.textContent ?? "");
      expect(said[0]).toContain("Is it paid for?"); expect(said[0]).toContain("edited");
      expect(said[1]).toContain("Yes"); expect(said[1]).not.toContain("edited");
    }
    // Somebody who may only read now is offered to change nothing.
    await asha.do(() => { if (asha.comments) { asha.comments.readOnly = true; asha.comments.emit("access"); } });
    expect(asha.panel?.querySelector('[aria-label="Edit"]')).toBeNull();
    // Nothing the check of a Notes from before this turns away.
    const { edited: _, added: __, ...before } = ([...shared.entries.values()][0]?.value ?? {}) as ThreadValue;
    expect(before).toMatchObject({ t: "thread", v: 1, note: "n_a", text: "Is it paid for?", by: { id: "usr_asha" } });
  });

  it("a refused change keeps what was typed, and one of a comment deleted meanwhile brings nothing back", async () => {
    const { shared, asha } = await two();
    await asha.comment("the red balloon", "Is it payed for?");
    await asha.press("Edit", asha.panel);
    await asha.write("Your words", "Is it paid for?");
    if (asha.comments) asha.comments.fail = new Error("no");
    await asha.press("Save", asha.panel);
    expect(asha.box("Your words").value).toBe("Is it paid for?");
    if (asha.comments) asha.comments.fail = null;
    const box = asha.box("Your words");
    // Gone from the room, and not yet from the screen.
    shared.entries.clear();
    await asha.key(box, "Enter", { ctrlKey: true });
    expect(mocks.toastError).toHaveBeenLastCalledWith("It was deleted meanwhile, so it was not changed.");
    expect(shared.entries.size).toBe(0);
  });

  it("words being written stay to be copied when their writer may only read from now on, and can be sent again after", async () => {
    const { asha } = await two();
    const may = (yes: boolean) => asha.do(() => { if (asha.comments) { asha.comments.readOnly = !yes; asha.comments.emit("access"); } });
    const button = (words: string) => [...(asha.panel?.querySelectorAll("button") ?? [])].find((b) => b.textContent === words);
    await asha.comment("the red balloon", "Is it paid for?");
    await asha.write("Your reply", "I can ask at the shop");
    await asha.press("Edit", asha.panel);
    await asha.write("Your words", "Is it paid for already?");
    await may(false);
    expect(asha.box("Your reply").value).toBe("I can ask at the shop");
    expect(asha.box("Your words").value).toBe("Is it paid for already?");
    expect(asha.panel?.textContent).toContain("You can only read here now, so this can't be sent. Copy your words if you still need them.");
    expect(button("Reply")?.disabled).toBe(true); expect(button("Save")?.disabled).toBe(true); expect(button("Resolve")).toBeUndefined();
    await may(true);
    expect(asha.panel?.textContent).not.toContain("You can only read here now");
    await asha.press("Save", asha.panel); await asha.press("Reply", asha.panel);
    expect(asha.panel?.textContent).toContain("I can ask at the shop"); expect(asha.panel?.textContent).toContain("Is it paid for already?");
    // The same for a new comment.
    await asha.select("bread and cheese"); await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true }); await asha.write("Your comment", "And butter");
    await may(false);
    expect(asha.box("Your comment").value).toBe("And butter"); expect(button("Post comment")?.disabled).toBe(true);
  });

  it("a reply being written stays when a teammate resolves the comment, and goes out once it is opened again", async () => {
    const { shared, asha, priya } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    await asha.write("Your reply", "I can ask at the shop");
    await priya.press("1 comment");
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    await priya.press("Resolve", priya.panel);
    expect(asha.box("Your reply").value).toBe("I can ask at the shop");
    expect(asha.panel?.textContent).toContain("This was resolved before you sent your reply. Copy your words if you still need them.");
    await asha.press("Reopen", asha.panel); await asha.press("Reply", asha.panel);
    expect([...shared.entries.values()].map((e) => (e.value as { text?: string }).text)).toContain("I can ask at the shop");
  });

  it("Reply and Resolve stand on one row", async () => {
    const { asha } = await two();
    await asha.comment("the red balloon", "Is it paid for?");
    const row = [...(asha.panel?.querySelectorAll(".nc-acts") ?? [])].map((r) => [...r.querySelectorAll("button")].map((b) => b.textContent));
    expect(row).toEqual([["Resolve", "Reply"]]);
  });

  it("offline: what is written waits, says so, and is sent when back", async () => {
    const { shared, asha, priya } = await two();
    await act(async () => asha.comments?.setStatus("offline"));
    await asha.comment("the red balloon", "Is it paid for?");
    expect(asha.panel?.textContent).toContain("You are offline.");
    expect(asha.panel?.textContent).toContain("Not sent yet");
    expect(priya.count).toBeNull();
    await act(async () => asha.comments?.setStatus("live"));
    await tick();
    expect(shared.entries.size).toBe(1);
    expect(priya.count).toBe("1 comment");
  });
});

describe("naming a teammate", () => {
  it("@ offers who has written here and the team as Board has it, and the one named sees it is for them", async () => {
    mocks.cap.mockResolvedValue({ actions: [{ id: "teamboard.project.people.v1" }] });
    mocks.invoke.mockResolvedValue({ status: "ok", output: { people: [{ id: "usr_priya", name: "Priya" }, { id: "usr_asha", name: "Asha" }, { id: "usr_sam", name: "Sam" }] } });
    const { shared, asha, priya } = await two();
    await asha.select("the red balloon");
    await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    await asha.write("Your comment", "Ask @");
    const names = () => [...(asha.panel?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.textContent);
    expect(names()).toEqual(["Priya", "Sam"]);
    await asha.write("Your comment", "Ask @pr");
    expect(names()).toEqual(["Priya"]);
    // Escape puts the list away, not the comment.
    await asha.key(asha.box("Your comment"), "Escape");
    expect(names()).toEqual([]);
    await asha.write("Your comment", "Ask ");
    await asha.write("Your comment", "Ask @p");
    await asha.key(asha.box("Your comment"), "Enter");
    expect(asha.box("Your comment").value).toBe("Ask @Priya ");
    await asha.press("Post comment");
    const sent = [...shared.entries.values()][0]?.value as ThreadValue;
    expect(sent).toMatchObject({ text: "Ask @{user:usr_priya}", to: [{ id: "usr_priya", name: "Priya" }] });
    expect(asha.count).toBe("1 comment");
    expect(priya.count).toBe("1 comment, 1 for you");
    await priya.press("1 comment, 1 for you");
    expect(priya.panel?.querySelector(".nc-tag")?.textContent).toBe("For you");
    await priya.do(() => priya.panel?.querySelector<HTMLElement>(".nc-head")?.click());
    expect(priya.panel?.querySelector(".nc-name[data-me]")?.textContent).toBe("@Priya");
    await priya.write("Your reply", "On it"); await priya.press("Reply");
    expect(priya.count).toBe("1 comment");
  });
});

describe("the ways in", () => {
  it("offers Comment by the chosen words, and not while typing", async () => {
    const { asha } = await two();
    await asha.select("the red balloon");
    await tick(260);
    await asha.press("Comment", document.querySelector(".nc-bubble"));
    expect(asha.panel?.querySelector(".nc-new .nc-quote")?.textContent).toBe("the red balloon");
    expect(document.activeElement).toBe(asha.box("Your comment"));
    await asha.key(asha.box("Your comment"), "Escape");
    expect(asha.panel?.querySelector(".nc-new")).toBeNull();
    expect(document.activeElement).toBe(asha.text);
    await asha.select("bread");
    await tick(260);
    expect(document.querySelector(".nc-bubble")).not.toBeNull();
    await asha.type((t) => t.replace("bread", "rolls"), PLAN.indexOf("bread") + 5);
    expect(document.querySelector(".nc-bubble")).toBeNull();
  });

  it("says what to do when no words are chosen, and steps through with F7", async () => {
    const { asha } = await two();
    await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    expect(mocks.toast).toHaveBeenCalledWith("Choose the words in the note first.");
    await asha.comment("the red balloon", "Second"); await asha.comment("on Friday", "First");
    const on = () => asha.panel?.querySelector("[data-on] .nc-quote")?.textContent;
    expect(on()).toBe("on Friday");
    await asha.key(asha.text, "F7");
    expect(on()).toBe("the red balloon");
    await asha.key(asha.text, "F7", { shiftKey: true });
    expect(on()).toBe("on Friday");
  });

  it("with the switch off nothing is shown, listened for or opened", async () => {
    mocks.settings = {};
    const { net, shared } = team(), asha = new Person(net, shared, "Asha");
    shared.set("t.0011223344556677", { t: "thread", v: 1, note: "n_a", about: { quote: "bread and cheese", before: "- ", after: "\n", at: 36, alone: true }, text: "Enough?", by: { id: "usr_priya", name: "Priya" }, at: 5 }, "usr_priya");
    await asha.open();
    expect(asha.asked).not.toContain(COMMENTS_ROOM);
    expect(asha.count).toBeNull();
    await asha.select("bread and cheese");
    await tick(260);
    await asha.key(asha.text, "N", { code: "KeyN", altKey: true, shiftKey: true });
    expect(asha.panel).toBeNull();
    expect(document.querySelector(".nc-bubble")).toBeNull();
    expect(asha.host.querySelector(".comment-layer")).toBeNull();
    await asha.press("More");
    expect(document.body.textContent).not.toContain("Comments on the text");
  });

  it("a personal note has none", async () => {
    const { net, shared } = team(), asha = new Person(net, shared, "Asha", "member", true);
    await asha.open("My own note");
    expect(asha.asked).not.toContain(COMMENTS_ROOM);
    await asha.press("More");
    expect(document.body.textContent).not.toContain("Comments on the text");
  });
});
