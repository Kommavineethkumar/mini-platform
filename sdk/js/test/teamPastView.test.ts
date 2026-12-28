// @vitest-environment happy-dom
// The window over an app that shares records with who changed what, and the way back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apart, pastValue, pastWindow, type PastTeam } from "../src/teamPastView";
import type { PastChange } from "../src/teamPast";
import type { RecordValue, TeamState } from "../src/teamRecords";

const WORDS = { deals: { one: "deal", many: "deals", title: "name", fields: [{ name: "name", type: "text" }, { name: "stage", type: "text" }, { name: "value", type: "number" }] } };
let root: ShadowRoot | null = null;
const attach = Element.prototype.attachShadow;
beforeEach(() => { Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) { root = attach.call(this, { ...init, mode: "open" }); return root; }; });
afterEach(() => { Element.prototype.attachShadow = attach; document.body.replaceChildren(); root = null; vi.useRealTimers(); });

const at = Date.now() - 60_000;
const ben = (seq: number, o: Partial<PastChange> = {}): PastChange => ({ table: "deals", id: "a", seq, kind: "edit", mine: false, by: { id: "ben", name: "Ben" }, began: at + seq, at: at + seq, before: null, after: null, ...o });

function setup(records: Record<string, RecordValue>, rows: PastChange[], o: { state?: Partial<TeamState>; may?: (what: string) => boolean; words?: unknown } = {}) {
  let state = { past: true, readOnly: false, offline: false, ...o.state } as TeamState;
  const now = new Map(Object.entries(records)), subs = new Set<() => void>(), tell = () => { for (const f of subs) f(); };
  const past = {
    read: vi.fn(async (q: { id?: string; gone?: boolean }) => ({ days: 90, changes: rows.filter((r) => (q.id === undefined || r.id === q.id) && (!q.gone || r.kind === "gone")).sort((x, y) => y.seq - x.seq) })),
    putBack: vi.fn(async (_t: string, puts: { id: string; value: RecordValue }[]) => { for (const p of puts) now.set(p.id, p.value); return { done: puts.map((p) => p.id), left: [] as string[] }; }),
    forget: vi.fn(async () => {}),
  };
  const team = {
    state: () => state, onState: (f: () => void) => { subs.add(f); return () => subs.delete(f); }, past, may: o.may ?? (() => true), me: () => ({ id: "asha", name: "Asha" }),
    records: () => [...now].map(([id, value]) => ({ table: "deals", id, value })), store: () => ({ subscribe: () => () => {} }),
  } as unknown as PastTeam;
  const did = vi.fn(), win = pastWindow(document, team, { words: (o.words ?? WORDS) as never, tables: ["deals"], did });
  return { win, past, did, now, rows, to: (s: Partial<TeamState>) => { state = { ...state, ...s }; tell(); } };
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const text = () => root?.querySelector("dialog")?.textContent ?? "";
const buttons = () => [...(root?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
const press = async (name: string) => {
  const b = [...(root?.querySelectorAll("button") ?? [])].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
  if (!b) throw new Error(`No "${name}" among ${buttons().join(", ")}`);
  const e = new MouseEvent("click", { bubbles: true });
  Object.defineProperty(e, "isTrusted", { value: true });
  b.dispatchEvent(e);
  await settle();
};

describe("the past of a record", () => {
  const edits = [
    ben(1, { kind: "add", after: { name: "Acme", stage: "New" } }), ben(2, { before: { name: "Acme", stage: "New" }, after: { name: "Acme", stage: "Talking", value: 5 } }),
    ben(3, { by: { id: "priya", name: "Priya" }, before: { name: "Acme", stage: "Talking", value: 5 }, after: { name: "Acme", stage: "Won", value: 5 } }),
  ];
  it("says who changed what, and puts back only what nobody changed since", async () => {
    const s = setup({ a: { name: "Acme", stage: "Won", value: 5 } }, edits);
    s.win.open({ table: "deals", id: "a" }); await settle();
    expect(text()).toContain("Priya changed it");
    expect(text()).toContain("Stage: was Talking→, now Won");
    expect(text()).toContain("Ben added it");
    const puts = [...(root?.querySelectorAll("[data-key^='put ']") ?? [])] as HTMLButtonElement[];
    expect(puts).toHaveLength(2);
    const e = new MouseEvent("click"); Object.defineProperty(e, "isTrusted", { value: true }); puts[1]?.dispatchEvent(e); await settle();
    expect(text()).toContain("As it was before Ben's change");
    expect(text()).toContain("Priya changed it since, so it stays as it is now.");
    expect([...(root?.querySelectorAll("input") ?? [])].map((i) => i.checked)).toEqual([false, true]);
    await press("Put back");
    expect(s.past.putBack).toHaveBeenCalledWith("deals", [{ id: "a", value: { name: "Acme", stage: "Won" }, base: { name: "Acme", stage: "Won", value: 5 } }]);
    expect(s.did).toHaveBeenCalledWith("deals", 1);
    expect(root?.querySelector(".say")?.textContent).toBe("Put back.");
  });
  it("says that one was moved by hand or pinned, with nothing to put back", async () => {
    const was = { name: "Acme", stage: "New" }, moved = { ...was, "~:at": "k" }, pinned = { ...moved, "~:pin": true };
    const s = setup({ a: pinned }, [ben(1, { before: was, after: moved }), ben(2, { before: moved, after: pinned }), ben(3, { before: pinned, after: { ...moved, "~:pin": null } })]);
    s.win.open({ table: "deals", id: "a" }); await settle();
    expect(text()).toContain("Moved in the order the team gave by hand.");
    expect(text()).toContain("Pinned to the top.");
    expect(text()).toContain("Unpinned.");
    expect(text()).not.toContain("does not show here");
    expect(root?.querySelectorAll("[data-key^='put ']")).toHaveLength(0);
  });
  it("tells what a record was labelled with, and puts that back", async () => {
    const L = "~:labels", was = { name: "Acme", [L]: ["Rush", "Big"] }, is = { name: "Acme", [L]: ["Big"] };
    const s = setup({ a: is }, [ben(1, { before: was, after: is })]);
    s.win.open({ table: "deals", id: "a" }); await settle();
    expect(text()).toContain("Labels: was Rush, Big→, now Big");
    const put = root?.querySelector("[data-key^='put ']") as HTMLButtonElement, e = new MouseEvent("click");
    Object.defineProperty(e, "isTrusted", { value: true }); put.dispatchEvent(e); await settle();
    await press("Put back");
    expect(s.now.get("a")).toEqual(was);
  });
  it("tells two files with one name apart, and says when an old one may be gone", async () => {
    const photo = (id: string) => ({ id, name: "door.jpg", type: "image/jpeg", size: 9 }), week = 8 * 86_400_000;
    const words = { deals: { ...WORDS.deals, fields: [...WORDS.deals.fields, { name: "photo", type: "file" }] } };
    const change = (ago: number) => [ben(2, { at: Date.now() - ago, before: { name: "Acme", photo: photo("a") }, after: { name: "Acme", photo: photo("b") } })];
    const s = setup({ a: { name: "Acme", photo: photo("b") } }, change(1000), { words });
    s.win.open({ table: "deals", id: "a" }); await settle();
    expect(text()).toContain("Photo: was door.jpg→, now another file with that name");
    await press("Put back…");
    expect(text()).not.toContain("may not open any more");
    s.win.close();
    setup({ a: { name: "Acme", photo: photo("b") } }, change(week), { words }).win.open({ table: "deals", id: "a" }); await settle();
    await press("Put back…");
    expect(text()).toContain("so this one may not open any more");
  });
  it("names the files of a field with several, and puts them back", async () => {
    const photo = (id: string, name = "door.jpg") => ({ id, name, type: "image/jpeg", size: 9 }), week = 8 * 86_400_000;
    const words = { deals: { ...WORDS.deals, fields: [...WORDS.deals.fields, { name: "photos", type: "file" }] } };
    const open = async (was: object[], now: object[], ago = 1000) => {
      const s = setup({ a: { name: "Acme", photos: now } }, [ben(2, { at: Date.now() - ago, before: { name: "Acme", photos: was }, after: { name: "Acme", photos: now } })], { words });
      s.win.open({ table: "deals", id: "a" }); await settle();
      const said = text();
      await press("Put back…");
      const old = text().includes("may not open any more");
      s.win.close();
      return { said, old };
    };
    expect((await open([photo("a"), photo("b", "roof.jpg")], [photo("a")])).said).toContain("Photos: was door.jpg, roof.jpg→, now door.jpg");
    expect((await open([photo("a"), photo("b")], [photo("a"), photo("c")])).said).toContain("now other files with those names");
    expect((await open([photo("a")], [], week)).old).toBe(true);
    expect((await open([], [photo("a")], week)).old).toBe(false);
  });
  it("tells and puts back a field that an update of the app gave another name", async () => {
    // The app calls it "mobile" now. A record from before keeps "phone" until somebody changes it, and "phone" goes along for the earlier version.
    const read = (v: unknown) => { const r = v as RecordValue; return { ...r, mobile: r.mobile ?? r.phone ?? "" }; };
    const words = { deals: { ...WORDS.deals, read, fields: [{ name: "name", type: "text" }, { name: "mobile", type: "text", also: ["~mobile", "~~mobile", "phone", "~~phone"] }] } };
    const now = { name: "Acme", mobile: "22", phone: "22", "~~mobile": "22" }, was = { name: "Acme", phone: "11" };
    const s = setup({ a: now }, [ben(2, { before: was, after: now })], { words });
    s.win.open({ table: "deals", id: "a" }); await settle();
    expect(text()).toContain("Mobile: was 11→, now 22");
    await press("Put back…"); await press("Put back");
    expect(s.past.putBack).toHaveBeenCalledWith("deals", [{ id: "a", value: was, base: now }]);
    s.win.close();
    const gone = setup({}, [ben(3, { kind: "gone", before: was })], { words });
    gone.win.open({ table: "deals", id: "a" }); await settle();
    await press("Put it back");
    expect(gone.past.putBack).toHaveBeenCalledWith("deals", [{ id: "a", value: was, base: null }]);
  });
  it("says so when someone else was first", async () => {
    const s = setup({ a: { name: "Acme", stage: "Won", value: 5 } }, edits);
    s.past.putBack.mockResolvedValue({ done: [], left: ["a"] });
    s.win.open({ table: "deals", id: "a" }); await settle();
    await press("Put back…"); await press("Put back");
    expect(root?.querySelector("[role=alert]")?.textContent).toContain("Someone else changed this first");
    expect(s.did).not.toHaveBeenCalled();
  });
  it("does nothing for a press the app's own code makes", async () => {
    const s = setup({}, [ben(4, { kind: "gone", before: { name: "Acme" } })]);
    s.win.open({ table: "deals", id: "a" }); await settle();
    const b = [...(root?.querySelectorAll("button") ?? [])].find((x) => x.textContent === "Put it back");
    b?.dispatchEvent(new MouseEvent("click", { bubbles: true })); await settle();
    expect(s.past.putBack).not.toHaveBeenCalled();
  });
  it("offers nothing to change to who only looks or is offline, and closes when the past can no longer be read", async () => {
    for (const state of [{ readOnly: true }, { offline: true }]) {
      const s = setup({ a: { name: "Acme", stage: "Won", value: 5 } }, edits, { state });
      s.win.open({ table: "deals", id: "a" }); await settle();
      expect(text()).toContain("Priya changed it");
      expect(buttons()).toEqual(["Close"]);
      s.to({ past: false });
      expect(document.querySelector("mini-history")).toBeNull();
      s.win.open(); expect(document.querySelector("mini-history")).toBeNull();
    }
  });
  it("lets who only adds put back what they added, and nobody else's", async () => {
    const may = (what: string) => what === "add";
    const mine = setup({}, [ben(4, { kind: "gone", before: { name: "Acme", addedById: "asha" } })], { may });
    mine.win.open({ table: "deals", id: "a" }); await settle();
    expect(buttons()).toContain("Put it back");
    document.body.replaceChildren();
    const other = setup({}, [ben(4, { kind: "gone", before: { name: "Acme", addedById: "ben" } })], { may });
    other.win.open({ table: "deals", id: "a" }); await settle();
    expect(buttons()).toEqual(["Close"]);
  });
  it("is gone for good only once a manager says so twice", async () => {
    const s = setup({}, [ben(4, { kind: "gone", before: { name: "Acme" } })]);
    s.win.open({ table: "deals", id: "a" }); await settle();
    await press("Delete for good…");
    expect(s.past.forget).not.toHaveBeenCalled();
    await press("Delete for good");
    expect(s.past.forget).toHaveBeenCalledWith("deals", "a");
  });
});

describe("everything that happened", () => {
  const gone = [1, 2, 3, 4, 5].map((n) => ben(n, { id: `r${n}`, kind: "gone", before: { name: `Lead ${n}` } }));
  it("tells many removed at once in one line, and puts back those that are still gone", async () => {
    const s = setup({ r2: { name: "Lead 2, again" } }, gone);
    s.win.open(); await settle();
    expect(text()).toContain("Ben removed 5 deals");
    await press("Put 4 back…");
    expect(text()).toContain("Put 4 deals back for everyone? The other one is here again.");
    await press("Put back");
    expect(s.past.putBack.mock.calls[0]?.[1].map((p) => p.id).sort()).toEqual(["r1", "r3", "r4", "r5"]);
    expect(text()).toContain("4 deals put back.");
  });
  it("opens one of them and comes back to the list", async () => {
    const s = setup({}, gone.slice(0, 2));
    s.win.open(); await settle();
    await press("Ben removed Lead 2");
    expect(text()).toContain("History of a removed record");
    await press("Back to all changes");
    expect(text()).toContain("Ben removed Lead 1");
  });
  it("lists what is still gone under Removed, which who only looks does not have", async () => {
    const s = setup({ r1: { name: "Lead 1" } }, [...gone.slice(0, 2), ben(9, { id: "r1", kind: "back", after: { name: "Lead 1" } })]);
    s.win.open(); await settle(); await press("Removed");
    expect(text()).toContain("Ben removed Lead 2");
    expect(text()).not.toContain("Lead 1");
    document.body.replaceChildren();
    setup({}, [], { state: { readOnly: true } }).win.open(); await settle();
    expect(buttons()).toEqual(["Close"]);
  });
  it("says why it could not be read, and tries again", async () => {
    const s = setup({}, gone);
    s.past.read.mockRejectedValueOnce(new Error("The portal cannot be reached."));
    s.win.open(); await settle();
    expect(root?.querySelector("p[role=alert]")?.textContent).toBe("The portal cannot be reached.");
    await press("Try again");
    expect(text()).toContain("Ben removed 5 deals");
  });
});

it("says a value so that two of them can be told apart", () => {
  const linked = (_: string, id: unknown) => (id === "k" ? "Kim" : "");
  expect(pastValue("", { name: "a", type: "text" }, linked)).toBe("empty");
  expect(pastValue(["x", "y"], { name: "a", type: "list" }, linked)).toBe("x, y");
  // An app that keeps a day or a time as words is read the same way.
  expect(pastValue("2026-12-29", { name: "a", type: "text" }, linked)).toBe(pastValue("2026-12-29", { name: "a", type: "date" }, linked));
  expect(pastValue("2026-12-29T09:00", { name: "a", type: "text" }, linked)).toBe(pastValue("2026-12-29T09:00", { name: "a", type: "datetime" }, linked));
  expect(pastValue("2026-12-29 or later", { name: "a", type: "text" }, linked)).toBe("2026-12-29 or later");
  expect(pastValue("k", { name: "a", type: "link", table: "people" }, linked)).toBe("Kim");
  expect(pastValue("gone", { name: "a", type: "link", table: "people" }, linked)).toBe("one that was removed");
  expect(pastValue({ name: "plan.pdf" }, { name: "a", type: "file" }, linked)).toBe("plan.pdf");
  expect(pastValue({ ref: "x.crm/deals/1", name: "Acme" }, { name: "a", type: "record" }, linked)).toBe("Acme");
  expect(pastValue({ ref: "x.crm/deals/1", name: "" }, { name: "a", type: "record" }, linked)).toBe("a record");
  const long = "The same words over and over again until they part, ".repeat(4), [a, b] = apart(`${long}here`, `${long}there`);
  expect(a.startsWith("…")).toBe(true);
  expect([a.endsWith("here"), b.endsWith("there")]).toEqual([true, true]);
});
