// @vitest-environment happy-dom
// "Team shelf" on the paired phone: the wire both ends share (src/teamshelf.ts) and the card (ui/TeamShelf.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { ON_PHONE_MAX, SHELF_STATUS, parseShelfDigest, parseShelfWire, shelfCommand, shelfItem, shelfSays, type Kept, type ShelfDigest, type ShelfWire } from "../src/teamshelf";
import { TeamShelf } from "../src/ui/TeamShelf";

const kept = (id: string, over: Partial<Kept> = {}): Kept => ({ id, title: `Plan ${id}`, app: "Canvas", by: "Ben", ...over });
const digest = (over: Partial<ShelfDigest> = {}): ShelfDigest => ({ v: 1, place: "p-1", where: "Design", items: [kept("a", { note: "Start here" }), kept("b", { by: "you" })], last: null, ...over });

describe("the wire", () => {
  it("names a thing the phone was shown, and nothing else gets through", () => {
    const w: ShelfWire = { shelf: 1, place: "p-1", cmd: "c1", id: "a" };
    expect(shelfCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "shelf", openIfClosed: false, target: "host", params: w });
    expect(parseShelfWire({ ...w, key: "x", app: "dev.mini.vault" })).toEqual(w);
    for (const bad of [null, {}, { ...w, shelf: 2 }, { ...w, place: "" }, { ...w, cmd: 4 }, { ...w, id: "a b" }]) expect(parseShelfWire(bad)).toBeNull();
  });
  it("is taken out of the status items, and read back defensively", () => {
    const other = { appId: "dev.mini.notes", appName: "Notes", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, shelfItem(digest())] } });
    expect(snap.shelf).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: SHELF_STATUS, shelf: { v: 2 } }] } }).shelf).toBeNull();
    const many = parseShelfDigest({ ...digest(), items: [{ id: "x" }, null, ...Array.from({ length: 40 }, (_, i) => kept(`i${i}`, { title: `One\n${i}` }))] });
    expect([many?.items.length, many?.items[0]?.title]).toEqual([ON_PHONE_MAX - 2, "One 0"]);
  });
  it("says at rest what is on it", () => {
    expect([1, 2, 3].map((n) => shelfSays(digest({ items: Array.from({ length: n }, (_, i) => kept(`${i}`)) })))).toEqual(["Plan 0", "Plan 0 and 1 other", "Plan 0 and 2 others"]);
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: ShelfWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: ShelfWire) => { sent.push(p); return answer; };
  const show = (d: ShelfDigest | null, online = true) => act(async () => { render(<TeamShelf digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(words)) as HTMLButtonElement;
  const press = (words: string) => act(async () => { button(words).click(); });
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { render(null, root); root.remove(); });

  it("is nothing while the shelf is empty", async () => {
    await show(null);
    expect(root.textContent).toBe("");
    await show(digest({ items: [] }));
    expect(root.textContent).toBe("");
  });
  it("lists the shelf with its lines, and opens one on the computer", async () => {
    await show(digest());
    expect(root.textContent).toContain("Plan a and 1 other");
    await press("Show");
    expect(root.querySelector("ul")?.getAttribute("aria-label")).toBe("On the shelf of Design");
    expect(button("Plan a").textContent).toBe("Plan a · CanvasStart hereKept by Ben");
    await press("Plan b");
    expect(sent).toEqual([{ shelf: 1, place: "p-1", cmd: "c1", id: "b" }]);
    expect(button("Plan a").disabled).toBe(true);
    await show(digest({ last: { cmd: "c1", ok: true, say: "Plan b is open on your computer." } }));
    expect(root.querySelector("[role=status]")?.textContent).toBe("Plan b is open on your computer.");
    expect(button("Plan a").disabled).toBe(false);
    await act(async () => { button("Plan a").focus(); button("Plan a").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector("ul")).toBeNull();
    expect(document.activeElement).toBe(button("Show"));
  });
  it("does not offer what cannot open, says so to a phone that may only read, and waits for a computer that is away", async () => {
    await show(digest({ old: true, items: [kept("a", { off: "Canvas is turned off here." }), kept("b")] }));
    await press("Show");
    expect(button("Plan a")).toBeUndefined();
    expect(root.textContent).toContain("Canvas is turned off here.");
    expect(root.textContent).toContain("The shelf may have changed.");
    answer = { ok: false, status: "failed", error: { code: "forbidden", message: "no" } } as unknown as RemoteCommandResult;
    await press("Plan b");
    expect(root.textContent).toContain("Connect it again with full access");
    await show(digest(), false);
    expect(button("Plan b").disabled).toBe(true);
    expect(root.textContent).toContain("Waiting for your computer.");
  });
});
