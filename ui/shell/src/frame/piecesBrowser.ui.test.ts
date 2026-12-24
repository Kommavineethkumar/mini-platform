// @vitest-environment happy-dom
// Live pieces between the shell and the Browser (labs.pieces, off by default; docs/design/live-pieces.md), over the real shell bridge:
// who hears of the switch, that only the Browser's frames may ask for a tab or the sidebar's room, and that the frame of the
// sidebar's pieces is never taken for a view of the Browser.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => [] as unknown[]);
vi.mock("../state/store", async () => {
  const { signal } = await import("@preact/signals");
  return { activeWorkspaceId: signal("w1"), isRuntimeWindow: false, openView: (r: unknown) => { opened.push(r); } };
});
import { labPieces } from "../state/labSignals";
import { SIDE_PIECES_ITEM, setSidePieces, sidePiecesOf } from "../state/pieces";
import { framesOf, markReady, registerFrame } from "./bridge";
import { PIECES_COMMAND, wirePiecesBrowser } from "./piecesBrowser";
import { BROWSER_APP } from "./premendedPortal";

const HOST = "http://127.0.0.1:7410", regs: { unregister(): void }[] = [];
function frame(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [], win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r); markReady(r.ctx);
  const say = (m: object) => { const e = new Event("message"); Object.assign(e, { data: { mini: 1, ...m }, source: win, origin: "null" }); window.dispatchEvent(e); };
  return { ctx: r.ctx, say, calls: () => got.filter((m) => m.type === "command" && m.name === PIECES_COMMAND).map((m) => m.args) };
}
beforeEach(() => { localStorage.clear(); opened.length = 0; labPieces.value = false; wirePiecesBrowser(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labPieces.value = false; setSidePieces("w1", { count: 0 }); });

describe("the shell and the Browser's live pieces", () => {
  it("tells the Browser of the switch, and no other app; nothing while it stays off", () => {
    const b = frame(BROWSER_APP), other = frame("dev.mini.agent");
    expect(b.calls()).toEqual([]);
    labPieces.value = true; labPieces.value = false;
    expect(b.calls()).toEqual([{ on: true }, { on: false }]);
    expect(other.calls()).toEqual([]);
  });
  it("tells the sidebar's pieces how large the window is, which their frame can't see", () => {
    labPieces.value = true;
    const s = frame(BROWSER_APP, SIDE_PIECES_ITEM);
    expect(s.calls()).toEqual(expect.arrayContaining([{ on: true }, { w: window.innerWidth, h: window.innerHeight }]));
    window.dispatchEvent(new Event("resize"));
    expect(s.calls()).toHaveLength(3);
  });
  it("makes room for as many as the Browser says, and keeps it for the next start", () => {
    labPieces.value = true;
    frame(BROWSER_APP).say({ type: "pieces", side: 2 });
    expect(sidePiecesOf("w1")).toEqual({ count: 2, height: 0 });
    frame(BROWSER_APP, SIDE_PIECES_ITEM).say({ type: "pieces", side: 2, height: 164.2 });
    expect(sidePiecesOf("w1")).toEqual({ count: 2, height: 165 });
    expect(localStorage.getItem("mini.pieces.side.w1")).toBe('{"count":2,"height":165}');
    expect(sidePiecesOf("w2").count).toBe(0);
  });
  it("opens a piece's address in an ordinary tab, in the piece's profile", () => {
    labPieces.value = true;
    frame(BROWSER_APP, SIDE_PIECES_ITEM).say({ type: "pieces", open: { url: "https://search.example/?q=a", profile: "project-a1" } });
    expect(opened).toEqual([{ appId: BROWSER_APP, viewId: "main", params: { url: "https://search.example/?q=a", historyProfile: "project-a1" } }]);
  });
  it("takes nothing from another app, with the switch off, or that is no web address", () => {
    const b = frame(BROWSER_APP);
    b.say({ type: "pieces", side: 3, open: { url: "https://a.example/" } });
    labPieces.value = true;
    frame("dev.mini.notes").say({ type: "pieces", side: 3, open: { url: "https://a.example/" } });
    b.say({ type: "pieces", open: { url: "javascript:alert(1)" } });
    expect(opened).toEqual([]); expect(sidePiecesOf("w1").count).toBe(0);
  });
  it("is never asked as one of the Browser's views", () => {
    const main = frame(BROWSER_APP), side = frame(BROWSER_APP, SIDE_PIECES_ITEM);
    expect(framesOf(BROWSER_APP)).toEqual([main.ctx]);
    expect(framesOf(BROWSER_APP)).not.toContain(side.ctx);
  });
});
