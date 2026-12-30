// Live pieces where a person meets them (labs.pieces, off by default; docs/design/live-pieces.md): choosing a place, the strip on
// another site's page, the sidebar's list, and what is kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => {
  const data = new Map<string, unknown>(), listeners = new Map<string, Array<(e?: unknown) => void>>();
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    data, listeners, broken: false, menu: { items: [] as string[], pick: null as string | null }, shell: [] as unknown[], opened: [] as unknown[], toasts: [] as { text: string; action?: { run(): void } }[], errors: [] as string[], went: [] as unknown[], views: [] as unknown[],
    kv: {
      get: async (k: string) => copy(data.get(k)), set: async (k: string, v: unknown) => { data.set(k, copy(v)); }, delete: async () => {},
      compareExchange: async (k: string, was: unknown, next: unknown) => { if (f.broken) throw new Error("full"); if (JSON.stringify(data.get(k)) !== JSON.stringify(was)) return false; data.set(k, copy(next)); return true; },
    },
    on: (n: string, fn: (e?: unknown) => void) => { listeners.set(n, [...(listeners.get(n) ?? []), fn]); return () => {}; },
  };
});
vi.mock("../mini", async (orig) => ({
  ...(await orig<typeof import("../mini")>()),
  mini: { kv: f.kv, on: f.on, app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, ui: {
    toast: (text: string, action?: { run(): void }) => { f.toasts.push({ text, action }); }, toastError: (t: string) => { f.errors.push(t); }, setTitle: () => {},
    contextMenu: async (items: { id: string }[]) => { f.menu.items = items.map((i) => i.id); return f.menu.pick; },
  } },
  openBrowserView: (v: unknown) => { f.views.push(v); },
}));
vi.mock("../live", async (orig) => ({ ...(await orig<typeof import("../live")>()), quietToast: (text: string, action?: { run(): void }) => { f.toasts.push({ text, action }); } }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: unknown) => { f.shell.push(m); } }));
vi.mock("../tabActions", async () => ({ openTab: async (url: string, o: unknown) => { f.opened.push([url, o]); }, activate: async (id: string) => { f.went.push(id); }, useOcclusion: () => {} }));
vi.mock("./PieceSpot", () => ({ PieceSpot: (p: { piece: { name: string }; most: number; open(u: string): void }) => <button type="button" class="spot" data-most={p.most} onClick={() => p.open("https://search.example/search?q=a")}>{p.piece.name}</button> }));

import { KV } from "../core/types";
import { tabs } from "../state";
import type { KeptPiece, Piece } from "../pieces/piece";
import { loadPieces, resetPiecesForTests } from "../pieces/pieces";
import { pieceMoving, pieces, piecesLabOn, windowRoom } from "../pieces/piecesLab";
import { PieceDialog } from "./PieceDialog";
import { PiecesView, sideMost } from "./PiecesView";
import { PieceStrip } from "./PieceStrip";

const BAR: Piece = { id: "p1", name: "Search", url: "https://search.example/", find: { path: "#bar" }, size: { w: 584, h: 52 }, profile: "project-a1" };
const on = (site: string, more: object = {}): KeptPiece => ({ ...BAR, place: { in: "page", site, edge: "top", ...more } });
const kept = () => f.data.get(KV.pieces) as KeptPiece[];
let root: HTMLElement;
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); });
const show = async (el: ComponentChild) => { await act(async () => { render(el, root); }); await wait(); };
const press = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === name || x.textContent?.includes(name));
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => { b.click(); }); await wait();
};
beforeEach(() => {
  resetPiecesForTests(); f.data.clear(); f.listeners.clear(); f.broken = false; f.menu.pick = null; pieceMoving.value = null; windowRoom.value = null;
  for (const l of [f.shell, f.opened, f.toasts, f.errors, f.went, f.views]) l.length = 0;
  tabs.value = { ...tabs.peek(), tabs: [
    { id: "t1", url: "https://docs.example/a", title: "Notes", lastActive: 1 }, { id: "t2", url: "https://search.example/", title: "Search", lastActive: 3 }, { id: "t3", url: "https://news.example/", title: "News", lastActive: 2 },
  ] as never };
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("where a piece goes", () => {
  it("offers a window, the sidebar and the other open sites, never its own", async () => {
    await show(<PieceDialog piece={BAR} onClose={() => {}} />);
    const text = [...document.querySelectorAll(".pc-place b")].map((b) => b.textContent);
    expect(text).toEqual(["In a small window", "In the sidebar", "news.example", "docs.example"]);
  });
  it("puts it on a site, goes to that tab and closes", async () => {
    const closed = vi.fn();
    await show(<PieceDialog piece={BAR} onClose={closed} />); await press("docs.example");
    expect(kept()).toEqual([on("docs.example")]); expect(f.went).toEqual(["t1"]); expect(closed).toHaveBeenCalledOnce();
  });
  it("opens the window with the piece alone, and keeps nothing", async () => {
    await show(<PieceDialog piece={BAR} onClose={() => {}} />); await press("In a small window");
    expect(f.views).toEqual([{ view: "pieces", slot: "window", newInstance: true, params: { piece: BAR } }]); expect(kept()).toBeUndefined();
  });
  it("tells the shell when the sidebar has one", async () => {
    await show(<PieceDialog piece={BAR} onClose={() => {}} />); await press("In the sidebar");
    expect(kept()).toEqual([{ ...BAR, place: { in: "side" } }]); expect(f.shell).toContainEqual({ type: "pieces", side: 1 });
  });
  it("says so when it can't be saved, or when the place is full, and stays open", async () => {
    const closed = vi.fn(); f.broken = true;
    await show(<PieceDialog piece={BAR} onClose={closed} />); await press("In the sidebar");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("could not be saved");
    f.broken = false; f.data.set(KV.pieces, [1, 2, 3, 4].map((n) => ({ ...BAR, id: `x${n}`, place: { in: "side" } })));
    await press("In the sidebar");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("as many pieces"); expect(kept()).toHaveLength(4); expect(closed).not.toHaveBeenCalled();
  });
  it("keeps mail and health pages off other websites", async () => {
    await show(<PieceDialog piece={{ ...BAR, url: "https://mail.google.com/mail/" }} onClose={() => {}} />);
    expect(document.querySelectorAll(".pc-place")).toHaveLength(2);
    expect(document.body.textContent).toContain("Mail and health pages stay off other websites.");
  });
});

describe("a piece on another site's page", () => {
  const put = async (p: KeptPiece) => { f.data.set(KV.pieces, [p]); await loadPieces(); };
  it("is on every page of the site and its own edge, and on no other site", async () => {
    await put(on("docs.example"));
    await show(<PieceStrip url="https://docs.example/b?x=1" edge="top" />); expect(root.querySelectorAll(".spot")).toHaveLength(1);
    expect(root.querySelector(".pc-site")?.textContent).toBe("search.example");
    await show(<PieceStrip url="https://docs.example/b?x=1" edge="bottom" />); expect(root.innerHTML).toBe("");
    await show(<PieceStrip url="https://news.example/" edge="top" />); expect(root.innerHTML).toBe("");
  });
  it("opens results in a new tab, in the piece's own profile", async () => {
    await put(on("docs.example")); await show(<PieceStrip url="https://docs.example/" edge="top" />); await press("Search");
    expect(f.opened).toEqual([["https://search.example/search?q=a", { profile: "project-a1" }]]);
  });
  it("moves to the other edge, to this page only and back", async () => {
    await put(on("docs.example")); await show(<PieceStrip url="https://docs.example/b#c" edge="top" />);
    f.menu.pick = "only"; await press("Search options"); expect(kept()[0]?.place).toEqual({ in: "page", site: "docs.example", edge: "top", url: "https://docs.example/b" });
    f.menu.pick = "site"; await press("Search options"); expect(kept()[0]?.place).toEqual({ in: "page", site: "docs.example", edge: "top" });
    f.menu.pick = "edge"; await press("Search options"); expect(kept()[0]?.place).toEqual({ in: "page", site: "docs.example", edge: "bottom" });
  });
  it("goes away, and comes back with Undo", async () => {
    await put(on("docs.example")); await show(<PieceStrip url="https://docs.example/" edge="top" />);
    f.menu.pick = "gone"; await press("Search options");
    expect(kept()).toEqual([]); expect(root.innerHTML).toBe(""); expect(f.toasts[0]?.text).toBe("“Search” is gone.");
    await act(async () => { f.toasts[0]?.action?.run(); }); await wait();
    expect(kept()).toEqual([on("docs.example")]); expect(root.querySelectorAll(".spot")).toHaveLength(1);
  });
});

describe("the view the sidebar and a window show", () => {
  it("lists the sidebar's pieces only while the switch is on", async () => {
    f.data.set(KV.pieces, [{ ...BAR, place: { in: "side" } }, { ...on("docs.example"), id: "p2" }]);
    await show(<PiecesView params={undefined} />); expect(root.innerHTML).toBe("");
    await act(async () => { piecesLabOn.value = true; }); await wait();
    expect(root.querySelectorAll(".spot")).toHaveLength(1); expect(pieces.peek()).toHaveLength(2);
    expect(f.shell).toContainEqual(expect.objectContaining({ type: "pieces", side: 1 }));
    await press("Search"); expect(f.opened).toEqual([]);
    expect(f.shell).toContainEqual({ type: "pieces", open: { url: "https://search.example/search?q=a", profile: "project-a1" } });
  });
  it.each([false, true])("retires a held sidebar read when the switch goes off (back on: %s)", async (again) => {
    const old = { ...BAR, name: "Old search", place: { in: "side" } } as KeptPiece;
    const fresh = { ...BAR, name: "Fresh search", place: { in: "side" } } as KeptPiece;
    let answer!: (v: unknown) => void;
    const read = vi.spyOn(f.kv, "get").mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    try {
      await show(<PiecesView params={undefined} />);
      await act(async () => { piecesLabOn.value = true; }); await wait();
      expect(read).toHaveBeenCalledTimes(1);
      expect(answer).toBeTypeOf("function");
      await act(async () => { piecesLabOn.value = false; }); await wait();
      f.data.set(KV.pieces, [fresh]);
      if (again) {
        await act(async () => { piecesLabOn.value = true; }); await wait();
        expect(root.querySelector(".spot")?.textContent).toBe("Fresh search");
      } else expect(root.innerHTML).toBe("");
      await act(async () => { answer([old, { ...old, id: "old2" }]); }); await wait();
      expect(pieces.peek()).toEqual(again ? [fresh] : []);
      expect(root.querySelector(".spot")?.textContent).toBe(again ? "Fresh search" : undefined);
      expect(f.shell).not.toContainEqual(expect.objectContaining({ type: "pieces", side: 2 }));
      if (!again) {
        await act(async () => { piecesLabOn.value = true; }); await wait();
        expect(root.querySelector(".spot")?.textContent).toBe("Fresh search");
      }
    } finally { read.mockRestore(); }
  });
  it("moves one from the sidebar to a window", async () => {
    piecesLabOn.value = true; f.data.set(KV.pieces, [{ ...BAR, place: { in: "side" } }]);
    await show(<PiecesView params={undefined} />); f.menu.pick = "window"; await press("Search options");
    expect(kept()).toEqual([]); expect(f.views).toHaveLength(1);
  });
  it("shows no bank, sign-in or broken piece a window was opened with", async () => {
    for (const piece of [{ ...BAR, url: "https://accounts.google.com/" }, { ...BAR, url: "javascript:alert(1)" }, 7]) {
      await show(<PiecesView key={JSON.stringify(piece)} params={{ piece }} />);
      expect(root.querySelector(".spot")).toBeNull(); expect(root.textContent).toContain("can’t be shown");
    }
  });
  it("puts the piece of a window into the sidebar and closes the window, or says why not", async () => {
    await show(<PiecesView params={{ piece: BAR }} />);
    const say = async () => { await act(async () => { for (const l of f.listeners.get("command") ?? []) l({ name: "pieces.do", args: { do: "side" } }); }); await wait(); };
    f.broken = true; await say(); expect(f.errors).toHaveLength(1); expect(f.shell).not.toContainEqual({ type: "pieces", close: true });
    f.broken = false; await say(); expect(f.shell).toContainEqual({ type: "pieces", close: true }); expect(kept()).toHaveLength(1);
  });
  it("leaves the larger half of the sidebar to the rest", () => {
    for (const h of [600, 900, 1400]) for (const n of [1, 2, 3, 4]) expect(n * (sideMost(h, n) + 30)).toBeLessThanOrEqual(Math.max(h * 0.45, n * 78));
  });
});
