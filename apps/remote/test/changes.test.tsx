// @vitest-environment happy-dom
// "What your team did" on the paired phone: the wire both ends share (src/changes.ts) and the card (ui/Changes.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHANGES_MAX, CHANGES_STATUS, changesCommand, changesItem, newSays, parseChangesDigest, parseChangesWire, type Change, type ChangesDigest, type ChangesWire } from "../src/changes";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { Changes } from "../src/ui/Changes";

const change = (id: string, over: Partial<Change> = {}): Change => ({ id, title: `Plan ${id}`, app: "Canvas", who: [{ name: "Ben", did: "added 3 cards" }], at: 5, ...over });
const digest = (over: Partial<ChangesDigest> = {}): ChangesDigest => ({ v: 1, place: "p-1", where: "Design", items: [change("a", { fresh: true }), change("b")], more: 0, head: 9, last: null, ...over });

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing by itself, and reads only that shape back", () => {
    const w: ChangesWire = { changes: 1, place: "p-1", cmd: "c1", press: "open", id: "a" };
    expect(changesCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "changes", openIfClosed: false, target: "host", params: w });
    expect(parseChangesWire({ ...w, key: "x", app: "dev.mini.vault" })).toEqual(w);
    expect(parseChangesWire({ ...w, press: "seen", head: 9 })).toEqual({ changes: 1, place: "p-1", cmd: "c1", press: "seen", head: 9 });
    for (const bad of [null, {}, { ...w, changes: 2 }, { ...w, place: "" }, { ...w, cmd: 4 }, { ...w, id: "a b" }, { ...w, press: "seen" }, { ...w, press: "seen", head: -1 }, { ...w, press: "seen", head: 1.5 }, { ...w, press: "remove" }]) expect(parseChangesWire(bad)).toBeNull();
  });
  it("is taken out of the status items and read with care", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, changesItem(digest())] } });
    expect(snap.changes).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: CHANGES_STATUS, changes: { v: 2 } }] } }).changes).toBeNull();
    const many = parseChangesDigest({ ...digest(), more: "lots", items: [{ id: "x" }, null, ...Array.from({ length: 40 }, (_, i) => change(`i${i}`, { title: `One\n${i}` }))] });
    expect([many?.items.length, many?.items[0]?.title, many?.more]).toEqual([CHANGES_MAX - 2, "One 0", 0]);
  });
  it("says at rest what is new", () => {
    const fresh = (n: number) => Array.from({ length: n }, (_, i) => change(`${i}`, { fresh: true }));
    expect([0, 1, 2, 3].map((n) => newSays(digest({ items: [...fresh(n), change("z")] })))).toEqual(["Nothing new since you looked", "Plan 0 is new", "Plan 0 and 1 other are new", "Plan 0 and 2 others are new"]);
    expect(newSays(digest({ items: fresh(3), more: 4 }))).toBe("Plan 0 and at least 2 others are new");
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: ChangesWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: ChangesWire) => { sent.push(p); return answer; };
  const show = (d: ChangesDigest | null, online = true) => act(async () => { render(<Changes digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(words)) as HTMLButtonElement;
  const press = (words: string) => act(async () => { button(words).click(); });
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { render(null, root); root.remove(); });

  it("is nothing while teammates changed nothing", async () => {
    await show(null);
    expect(root.textContent).toBe("");
    await show(digest({ items: [] }));
    expect(root.textContent).toBe("");
  });
  it("lists what is new apart from what was seen, and opens one on the computer", async () => {
    await show(digest({ more: 1 }));
    expect(root.textContent).toContain("Plan a is new");
    await press("Show");
    expect([...root.querySelectorAll("h3")].map((x) => x.textContent)).toEqual(["New since you looked", "Seen before"]);
    expect(button("Plan a").textContent).toContain("Ben added 3 cards, ");
    expect(root.textContent).toContain("1 more is under “What changed” on your computer.");
    await press("Plan b");
    expect(sent).toEqual([{ changes: 1, place: "p-1", cmd: "c1", press: "open", id: "b" }]);
    expect(button("Plan a").disabled).toBe(true);
    await show(digest({ last: { cmd: "c1", ok: true, say: "Plan b is open on your computer." } }));
    expect(root.querySelector("[role=status]")?.textContent).toBe("Plan b is open on your computer.");
    expect(button("Plan a").disabled).toBe(false);
  });
  it("says that the list was looked at once it closes, only when something was new", async () => {
    await show(digest());
    await press("Show");
    expect(sent).toEqual([]);
    await act(async () => { button("Plan a").focus(); button("Plan a").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(sent).toEqual([{ changes: 1, place: "p-1", cmd: "c1", press: "seen", head: 9 }]);
    expect(document.activeElement).toBe(button("Show"));
    await show(digest({ items: [change("b")] }));
    expect(root.textContent).toContain("Nothing new since you looked");
    await press("Show");
    expect(root.querySelector("ul")?.getAttribute("aria-label")).toBe("Changes in Design");
    await press("Close");
    expect(sent).toHaveLength(1);
  });
  it("does not offer what cannot open, says so to a phone that may only read, and waits for a computer that is away", async () => {
    await show(digest({ old: true, items: [change("a", { off: "Canvas is turned off here." }), change("b")] }));
    await press("Show");
    expect(button("Plan a")).toBeUndefined();
    expect(root.textContent).toContain("Canvas is turned off here.");
    expect(root.textContent).toContain("There may be newer changes.");
    answer = { ok: false, status: "failed", error: { code: "forbidden", message: "no" } } as unknown as RemoteCommandResult;
    await press("Plan b");
    expect(root.textContent).toContain("Connect it again with full access");
    await show(digest(), false);
    expect(button("Plan b").disabled).toBe(true);
    expect(root.textContent).toContain("Waiting for your computer.");
  });
});
