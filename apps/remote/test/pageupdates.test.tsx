// @vitest-environment happy-dom
// "Page updates" on the paired phone: the wire both ends share (src/pageupdates.ts), the card (ui/PageUpdates.tsx), and what a phone
// keeps while the computer is out of reach.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeSnapshot } from "../src/model";
import {
  KEEP_MARKS_MS, UPDATES_MAX, parseKept, parseUpdatesDigest, parseUpdatesWire, placeMark, updatesCommand, updatesItem, type PhoneUpdate, type UpdatesDigest, type UpdatesWire,
} from "../src/pageupdates";
import type { RemoteCommandResult } from "../src/protocol";
import { AGAIN_MS, BUZZ_GAP_MS, PageUpdates, ROWS_FIRST, UNDO_MS, keptKey, usePageUpdates } from "../src/ui/PageUpdates";

const NOW = new Date(2026, 11, 24, 12, 0).getTime(), MIN = 60_000;
const page = (id: string, over: Partial<PhoneUpdate> = {}): PhoneUpdate => ({ id, title: `Page ${id}`, what: "“On sale now”", site: `${id}.example`, at: NOW - 5 * MIN, link: `https://${id}.example/#:~:text=On%20sale`, ...over });
const digest = (items: PhoneUpdate[], over: Partial<UpdatesDigest> = {}): UpdatesDigest => ({ v: 1, place: "p1", items, more: 0, last: null, ...over });

describe("the wire", () => {
  it("carries what a phone says as a core focus that opens nothing by itself, and reads only that shape back", () => {
    const seen: UpdatesWire = { updates: 1, kind: "seen", place: "p1", marks: [{ id: "w_1", upTo: 5 }] }, open: UpdatesWire = { updates: 1, kind: "open", place: "p1", id: "w_1", cmd: "c1" };
    expect(updatesCommand(seen)).toEqual({ op: "focus_app", appId: "core", viewId: "pageupdates", openIfClosed: false, target: "host", params: seen });
    for (const w of [seen, open, { updates: 1, kind: "look" }]) expect(parseUpdatesWire({ ...w, url: "https://x.example" })).toEqual(w);
    expect(parseUpdatesWire({ ...seen, marks: [{ id: "a b", upTo: 5 }, { id: "w_2", upTo: "5" }, null, { id: "w_3", upTo: 7, title: "x" }] })).toEqual({ ...seen, marks: [{ id: "w_3", upTo: 7 }] });
    for (const bad of [null, {}, { ...seen, updates: 2 }, { ...seen, marks: [] }, { ...seen, place: "" }, { ...open, cmd: 1 }, { ...open, id: "" }, { ...open, kind: "remove" }]) expect(parseUpdatesWire(bad)).toBeNull();
  });
  it("is taken out of the status items and read with care", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" }, d = digest([page("a"), page("b", { link: undefined, rightAway: true })]);
    const snap = normalizeSnapshot({ shell: { statusItems: [other, updatesItem(d)] } });
    expect(snap.pageupdates).toEqual(JSON.parse(JSON.stringify(d)));
    expect(snap.shell.statusItems).toEqual([other]);
    const odd = parseUpdatesDigest({ ...d, more: -2, items: [{ ...page("a"), title: "One\u202e\nline", link: "javascript:alert(1)" }, page("a"), { ...page("x"), at: 0 }, null, ...Array.from({ length: 40 }, (_, i) => page(`i${i}`))] });
    expect(odd?.items[0]).toEqual({ id: "a", title: "One line", what: "“On sale now”", site: "a.example", at: NOW - 5 * MIN });
    expect([odd?.items.length, odd?.more]).toEqual([UPDATES_MAX - 3, 0]);
    expect(parseUpdatesDigest({ ...d, locked: true, more: 4 })).toMatchObject({ locked: true, items: [], more: 0 });
    for (const bad of [null, { ...d, v: 2 }, { ...d, place: "" }]) expect(parseUpdatesDigest(bad)).toBeNull();
  });
  it("marks a workspace the same each time, without its name", () => {
    expect(placeMark("ws1")).toBe(placeMark("ws1"));
    expect(new Set(["ws1", "ws2", "org/acme", ""].map(placeMark)).size).toBe(4);
    expect(placeMark("org/acme")).toMatch(/^p[a-z0-9]+$/);
  });
});

interface Phone { root: HTMLElement; sent: UpdatesWire[]; said: string[]; buzzes: number; d: UpdatesDigest | null; online: boolean; dnd: boolean; session: string; answer: RemoteCommandResult; fresh: number; }
function One({ p }: { p: Phone }) {
  const send = p.sent && SENDS.get(p)!, updates = usePageUpdates({ sessionId: p.session, digest: p.d, online: p.online, visible: true, dnd: p.dnd, send, say: SAYS.get(p)!, buzz: BUZZES.get(p) });
  p.fresh = updates.fresh;
  return <PageUpdates updates={updates} online={p.online} send={send} newId={() => "c1"} />;
}
const SENDS = new WeakMap<Phone, (w: UpdatesWire) => Promise<RemoteCommandResult>>(), SAYS = new WeakMap<Phone, (t: string) => void>(), BUZZES = new WeakMap<Phone, () => void>();

describe("the card", () => {
  let phones: Phone[];
  const draw = (p: Phone, over: Partial<Phone> = {}) => act(async () => { Object.assign(p, over); render(<One p={p} />, p.root); });
  const start = async (d: UpdatesDigest | null, over: Partial<Phone> = {}): Promise<Phone> => {
    const p: Phone = { root: document.body.appendChild(document.createElement("div")), sent: [], said: [], buzzes: 0, d, online: true, dnd: false, session: "s1", answer: { ok: true, status: "ok" } as RemoteCommandResult, fresh: 0, ...over };
    SENDS.set(p, async (w) => { if (!p.online) throw new Error("off"); p.sent.push(w); return p.answer; }); SAYS.set(p, (t) => { p.said.push(t); }); BUZZES.set(p, () => { p.buzzes++; });
    phones.push(p);
    await draw(p);
    return p;
  };
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const button = (p: Phone, words: string) => [...p.root.querySelectorAll<HTMLElement>("button, a")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(words))!;
  const press = (p: Phone, words: string) => act(async () => { const b = button(p, words); b.addEventListener("click", (e) => e.preventDefault(), { once: true }); b.click(); await vi.advanceTimersByTimeAsync(1); });
  const titles = (p: Phone) => [...p.root.querySelectorAll(".pu-title")].map((x) => x.textContent);
  const marks = (p: Phone) => p.sent.filter((w) => w.kind === "seen");
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); phones = []; localStorage.clear(); });
  afterEach(() => { for (const p of phones) { render(null, p.root); p.root.remove(); } vi.useRealTimers(); });

  it("is nothing while nothing is new, and asks for a fresh list when somebody looks", async () => {
    const p = await start(null);
    expect([p.root.textContent, p.sent]).toEqual(["", []]);
    await draw(p, { d: digest([]) });
    expect(p.root.textContent).toBe("");
    expect(p.sent).toEqual([{ updates: 1, kind: "look" }]);
  });
  it("shows what is new in a few rows, and the rest on a press", async () => {
    const p = await start(digest(Array.from({ length: ROWS_FIRST + 3 }, (_, i) => page(`w${i}`)), { more: 7 }));
    expect(titles(p)).toHaveLength(ROWS_FIRST);
    expect(p.root.textContent).not.toContain("on your computer");
    await press(p, "Show 3 more");
    expect(titles(p)).toHaveLength(ROWS_FIRST + 3);
    expect(p.root.textContent).toContain("And 7 more on your computer");
  });
  it("opens a page in the phone's own browser and has seen it at once", async () => {
    const p = await start(digest([page("a"), page("b")])), a = button(p, "Page a") as HTMLAnchorElement;
    expect([a.getAttribute("href"), a.target, a.rel]).toEqual(["https://a.example/#:~:text=On%20sale", "_blank", "noopener noreferrer"]);
    await press(p, "Page a");
    expect(marks(p)).toEqual([{ updates: 1, kind: "seen", place: "p1", marks: [{ id: "a", upTo: NOW - 5 * MIN }] }]);
    expect(titles(p)).toEqual(["Page b"]);
    expect(p.root.textContent).not.toContain("Undo");
    // The computer's list is without it: nothing is left to say or to keep.
    await draw(p, { d: digest([page("b")]) });
    expect(localStorage.getItem(keptKey("s1"))).toBeNull();
    await wait(3 * AGAIN_MS);
    expect(marks(p)).toHaveLength(1);
  });
  it("opens a page whose address stays home on the computer", async () => {
    const p = await start(digest([page("a", { link: undefined })]));
    expect(p.root.querySelector("a")).toBeNull();
    await press(p, "Page a");
    expect(p.sent.at(-1)).toEqual({ updates: 1, kind: "open", place: "p1", id: "a", cmd: "c1" });
    await draw(p, { d: digest([], { last: { cmd: "c1", ok: true, say: "Page a is open on your computer." } }) });
    await draw(p, { d: digest([page("b")], { last: { cmd: "c1", ok: true, say: "Page a is open on your computer." } }) });
    expect(p.root.textContent).toContain("Page a is open on your computer.");
  });
  it("lets a check mark be taken back before the computer hears of it", async () => {
    const p = await start(digest([page("a"), page("b")]));
    await press(p, "Mark Page a as seen");
    expect([titles(p), marks(p)]).toEqual([["Page b"], []]);
    await press(p, "Undo");
    expect(titles(p)).toEqual(["Page a", "Page b"]);
    await wait(2 * UNDO_MS);
    expect(marks(p)).toEqual([]);
    await press(p, "Mark all as seen");
    expect(p.root.textContent).toContain("Marked 2 pages as seen.");
    await wait(UNDO_MS + 10);
    expect(marks(p)).toMatchObject([{ marks: [{ id: "a" }, { id: "b" }] }]);
  });
  it("is new again when the page changes after it was seen", async () => {
    const p = await start(digest([page("a")]));
    await press(p, "Page a");
    await draw(p, { d: digest([page("a", { at: NOW + MIN, what: "“Sold out”" })]) });
    expect(titles(p)).toEqual(["Page a"]);
  });

  it("with no connection: a page still opens, what was seen waits on the phone without the page's words, and goes when the link is back", async () => {
    const p = await start(digest([page("a"), page("b", { link: undefined })]));
    await draw(p, { online: false });
    expect((button(p, "Page b") as HTMLButtonElement).disabled).toBe(true);
    await press(p, "Page a");
    expect(p.root.textContent).toContain("It hears what you have seen when it is back.");
    const held = localStorage.getItem(keptKey("s1"))!;
    expect(JSON.parse(held)).toEqual([{ id: "a", place: "p1", upTo: NOW - 5 * MIN, at: NOW }]);
    // The phone's page was closed meanwhile.
    render(null, p.root);
    await wait(60 * MIN);
    const q = await start(digest([page("a"), page("b")]));
    expect(titles(q)).toEqual(["Page b"]);
    expect(marks(q)).toMatchObject([{ marks: [{ id: "a", upTo: NOW - 5 * MIN }] }]);
    // The computer did not answer: it is said again until its list says so.
    await wait(AGAIN_MS + 10);
    expect(marks(q)).toHaveLength(2);
    await draw(q, { d: digest([page("b")]) });
    await wait(3 * AGAIN_MS);
    expect(marks(q)).toHaveLength(2);
    expect(parseKept(JSON.parse(held), NOW + KEEP_MARKS_MS)).toEqual([]);
  });
  it("on two phones: seen on one is gone from the other once the computer says so", async () => {
    const both = digest([page("a"), page("b")]), one = await start(both, { session: "s1" }), two = await start(both, { session: "s2" });
    await press(one, "Page a");
    expect([titles(one), titles(two), marks(two)]).toEqual([["Page b"], ["Page a", "Page b"], []]);
    const next = digest([page("b")]);
    await draw(one, { d: next }); await draw(two, { d: next });
    expect([titles(one), titles(two)]).toEqual([["Page b"], ["Page b"]]);
  });
  it("on a phone that may only read: pages open, and nothing offers what it may not do", async () => {
    const p = await start(digest([page("a"), page("b")]), { answer: { ok: false, error: { code: "forbidden", message: "no" } } as RemoteCommandResult });
    expect(button(p, "Mark")).toBeUndefined();
    await press(p, "Page a");
    expect([titles(p), marks(p), p.said]).toEqual([["Page a", "Page b"], [], []]);
  });
  it("shows nothing of a page while Mini is locked, and keeps what waits", async () => {
    const p = await start(digest([page("a")]));
    await draw(p, { online: false });
    await press(p, "Page a");
    await draw(p, { online: true, d: digest([], { locked: true }) });
    expect(p.root.textContent).toContain("Mini is locked on your computer.");
    expect(p.root.textContent).not.toContain("Page a");
    expect(marks(p)).toEqual([]);
    await draw(p, { d: digest([page("a")]) });
    expect(marks(p)).toHaveLength(1);
  });
  it("keeps a mark for the workspace it was made in", async () => {
    const p = await start(digest([page("a")]));
    await draw(p, { online: false });
    await press(p, "Page a");
    await draw(p, { online: true, d: digest([page("a")], { place: "p2" }) });
    expect([titles(p), marks(p)]).toEqual([["Page a"], []]);
    await draw(p, { d: digest([page("a")]) });
    expect([titles(p), marks(p).length]).toEqual([[], 1]);
  });

  describe("telling", () => {
    const right = (id: string, at: number) => page(id, { at, rightAway: true });
    it("says once that a page to be told of right away changed, and buzzes at most every ten minutes", async () => {
      const p = await start(digest([right("a", NOW - MIN)]));
      expect([p.said, p.buzzes]).toEqual([[], 0]); // there when the phone was opened
      await draw(p, { d: digest([right("b", NOW), right("a", NOW - MIN)]) });
      await draw(p, { d: digest([right("b", NOW), right("a", NOW - MIN)], { more: 1 }) });
      expect([p.said, p.buzzes]).toEqual([["Page b changed"], 1]);
      await draw(p, { d: digest([right("c", NOW + 1), right("d", NOW + 1), right("b", NOW)]) });
      expect([p.said.at(-1), p.buzzes]).toEqual(["2 pages you watch changed", 1]);
      await wait(BUZZ_GAP_MS);
      await draw(p, { d: digest([right("e", NOW + 2)]) });
      expect(p.buzzes).toBe(2);
    });
    it("does not say that a page changed which only came back to the list, as after Undo on the computer", async () => {
      const p = await start(digest([right("a", NOW - MIN), right("b", NOW - MIN)]));
      await draw(p, { d: digest([right("a", NOW - MIN)]) });
      await draw(p, { d: digest([right("a", NOW - MIN), right("b", NOW - MIN)]) });
      expect([p.said, p.buzzes]).toEqual([[], 0]);
      await draw(p, { d: digest([right("b", NOW), right("a", NOW - MIN)]) });
      expect(p.said).toEqual(["Page b changed"]);
    });
    it("says nothing in quiet hours, in Do Not Disturb, or of a page for the daily summary", async () => {
      const p = await start(digest([]));
      await draw(p, { d: digest([right("a", NOW)], { quietUntil: NOW + 60 * MIN }) });
      await draw(p, { dnd: true, d: digest([right("b", NOW), right("a", NOW)]) });
      await draw(p, { dnd: false, d: digest([page("c", { at: NOW }), right("b", NOW), right("a", NOW)]) });
      expect([p.said, p.buzzes, titles(p).length]).toEqual([[], 0, 3]);
    });
    it("says nothing of what came while the phone was away", async () => {
      const p = await start(digest([]));
      await draw(p, { online: false });
      await draw(p, { online: true, d: digest([right("a", NOW)]) });
      expect([p.said, titles(p)]).toEqual([[], ["Page a"]]);
    });
  });
});
