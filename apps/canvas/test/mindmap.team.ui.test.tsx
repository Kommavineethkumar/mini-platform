// @vitest-environment happy-dom
// A mind map two people edit at the same moment (mindOps.ts, wired into App.tsx): two Canvases open on one team board,
// each making its edit before it has heard the other's. Both end with the same board, no node is lost, and a change
// that arrives is not answered with a layout of its own (mindOps.ts: the layout runs only on the edit of the person who
// made it, or two clients would tidy the same map over each other for ever). What two edits at once leave untidy is
// put right by the next edit anyone makes there.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {},
      view: { params: {} }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: () => {}, toast: vi.fn() },
      activeInterval: () => () => {},
    },
  };
});
import { mini, type MiniCollab } from "@mini/sdk";
import { Session as CreativeSession } from "../../creative/src/Session";
import { roomOf, validItem, type Item } from "../../creative/src/model";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isBox, isConnector, type BoxShape, type Shape, type ShapeId } from "../src/model";
import { reach } from "./fixtures/boardMenus";
import { isMindNode, mindForest } from "../src/mindTree";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}),
  set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** One person's Canvas: its place on the page, the room it opened, and their hands on it. */
function person(scope: CollabScope) {
  const el = document.createElement("div");
  document.body.append(el);
  let room: CanvasRoom | undefined;
  let loseNextCanvasReply = false;
  const c = fakeCollab(scope, {
    ...net,
    driver(ctx) {
      const driver = net.driver(ctx);
      if (ctx.room !== "canvas") return driver;
      return {
        ...driver,
        async send(ops) {
          const loseReply = loseNextCanvasReply;
          loseNextCanvasReply = false;
          const receipt = await driver.send(ops);
          if (loseReply) throw new Error("Lost reply in the synthetic relay");
          return receipt;
        },
      };
    },
  });
  const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };
  /** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
  const pointer = async (type: string, wx: number, wy: number) => {
    await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
  };
  const field = () => el.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text"]');
  const me = {
    el,
    /** Opens their Canvas, keeping hold of the board's room as their Canvas has it. */
    async open() {
      const open = c.collab.room;
      const collab: MiniCollab = { ...c.collab, room: (async (name: string, opts?: never) => { const r = await open(name, opts); if (name === "canvas") room = r as unknown as CanvasRoom; return r; }) as MiniCollab["room"] };
      mocks.collab = collab;
      await act(async () => { render(<App />, el); });
      await tick(40);
    },
    close() { render(null, el); el.remove(); },
    /** Change this member's capabilities in the same authenticated scope. */
    setScope: c.setScope,
    board: () => room,
    loseCanvasReply() { loseNextCanvasReply = true; },
    /** The board as this person's Canvas has it. */
    doc: () => { if (!room) throw new Error("no room is open"); return new Map(room.entries().map((e) => [e.id as ShapeId, e.value])); },
    async press(wx: number, wy: number) { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); },
    async drag(from: [number, number], to: [number, number]) {
      await pointer("pointerdown", ...from);
      await pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
      await pointer("pointermove", ...to);
      await pointer("pointerup", ...to);
      await tick();
    },
    /** A key pressed with the board focused. */
    async key(k: string, o: KeyboardEventInit = {}) { await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); },
    /** Types into the open text field, then presses `k` in it. */
    async type(text: string, k?: string) {
      const f = field();
      if (!f) throw new Error("no text field is open");
      await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
      if (k) await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
      await tick();
    },
    async click(label: string) {
      const b = [...el.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label) ?? await reach(label, el);
      if (!b) throw new Error(`no button "${label}"`);
      await act(async () => { b.click(); });
      await tick();
    },
    /** Selects the node labelled `label`, where this person sees it. */
    async pick(label: string) { await me.press(...mid(boxOf(me.doc(), label))); },
  };
  return me;
}

type Board = Map<ShapeId, Shape>;
/** The maps on a board as text: each node's label, its children in brackets, in order. */
const maps = (doc: Board) => {
  const f = mindForest(doc);
  const show = (id: ShapeId): string => {
    const n = f.nodes.get(id), s = doc.get(id);
    const kids = n?.children.map(show) ?? [];
    return `${isBox(s) ? s.text ?? "" : "?"}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return f.roots.map(show).sort();
};
const boxOf = (doc: Board, label: string) => {
  const s = [...doc.values()].find((v) => isBox(v) && v.text === label);
  if (!isBox(s)) throw new Error(`no node "${label}"`);
  return s;
};
const mid = (b: BoxShape): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];
const labels = (doc: Board) => [...doc.values()].filter(isMindNode).map((s) => s.text ?? "").sort();
const lines = (doc: Board) => [...doc.values()].filter(isConnector).length;
const whole = (doc: Board) => JSON.stringify([...doc].sort(([a], [b]) => (a < b ? -1 : 1)));
/** The pairs of nodes drawn over each other. */
const overlaps = (doc: Board) => {
  const nodes = [...doc.values()].filter(isMindNode), out: string[] = [];
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${a.text}/${b.text}`);
  }
  return out.sort();
};

let net: ReturnType<typeof relay>;
let mine: ReturnType<typeof person>, asha: ReturnType<typeof person>;
/** Each makes an edit before hearing the other's; then both hear. Returns what the portal was sent after that. */
const atOnce = async (my: () => Promise<void>, hers: () => Promise<void>) => {
  net.hold("usr_me"); net.hold("usr_asha");
  await my();
  await hers();
  // Neither has heard the other yet.
  expect(whole(asha.doc())).not.toBe(whole(mine.doc()));
  const sent = net.log.length;
  net.release("usr_me"); net.release("usr_asha");
  await tick(300);
  return net.log.slice(sent);
};
/** Both Canvases hold the same board. */
const agreed = () => { expect(whole(asha.doc())).toBe(whole(mine.doc())); return mine.doc(); };

/** Plan with children A and B, and B1 under B, made by me with Asha's Canvas open beside mine. */
beforeEach(async () => {
  net = relay();
  mine = person(teamScope("member"));
  asha = person(teamScope("member", { id: "usr_asha", name: "Asha" }));
  await mine.open();
  await asha.open();
  await mine.click("New mind map");
  await mine.type("Plan", "Tab");
  await mine.type("A", "Enter");
  await mine.key("Enter");
  await mine.type("B", "Enter");
  await mine.key("Tab");
  await mine.type("B1", "Enter");
  await tick(60);
  expect(maps(agreed())).toEqual(["Plan(A,B(B1))"]);
});
afterEach(() => { mine.close(); asha.close(); mocks.collab = undefined; });

describe("two people editing one mind map at the same moment", () => {
  it.each(["teammate frame move", "viewport zoom"] as const)("does not paste an outline after its reviewed Canvas destination changes (%s)", async change => {
    // These synthetic panes share one module registry; the later-opened pane owns its command callbacks.
    const peer = await fakeCollab(teamScope("member"), net).collab.room<Shape, never>("canvas");
    const first = "peer:101" as ShapeId, next = "peer:102" as ShapeId;
    const frame = (x: number, text: string): BoxShape => ({
      kind: "frame", parent: { id: "root", pos: "W" }, x, y: 0, w: 1000, h: 900,
      rot: 0, fill: "neutral", stroke: "none", text,
    });
    let resolve!: (text: string) => void;
    const pending = new Promise<string>(finish => { resolve = finish; });
    const outline = "- Quarterly plan\n  - First item";
    const readText = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(outline);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
    const paste = async () => {
      await asha.click("Command menu");
      const field = asha.el.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!field) throw new Error("Missing command menu");
      await act(() => {
        field.value = "Paste as mind map";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })); });
    };
    try {
      await act(async () => {
        await peer.update(first, frame(0, "Original frame"), { ifSeq: 0 });
        await peer.update(next, frame(1400, "Other frame"), { ifSeq: 0 });
      });
      await vi.waitFor(() => expect(mine.doc().get(first)).toMatchObject({ x: 0 }));
      await paste();
      expect(readText).toHaveBeenCalledTimes(1);
      if (change === "teammate frame move") {
        await act(async () => {
          await peer.update(first, frame(1400, "Original frame"), { ifSeq: peer.get(first)?.seq });
          await peer.update(next, frame(0, "Other frame"), { ifSeq: peer.get(next)?.seq });
        });
        await vi.waitFor(() => expect(agreed().get(next)).toMatchObject({ x: 0 }));
      } else {
        await asha.click("Zoom in");
        await vi.waitFor(() => expect(asha.el.textContent).toContain("125%"));
      }
      const writes = net.log.length;
      await act(() => resolve(outline));
      await tick(50);
      expect(maps(agreed()), "a delayed paste must not insert shared notes after its destination changes").toEqual(["Plan(A,B(B1))"]);
      expect(net.log).toHaveLength(writes);
      await vi.waitFor(() => expect(asha.el.textContent).toContain("The paste location changed. Choose where to paste and try again."));
      expect(readText).toHaveBeenCalledTimes(1);

      await paste();
      await vi.waitFor(() => expect(maps(agreed())).toContain("Quarterly plan(First item)"));
      expect(boxOf(mine.doc(), "Quarterly plan").parent.id).toBe(change === "teammate frame move" ? next : first);
      expect(readText).toHaveBeenCalledTimes(2);
    } finally {
      peer.close();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it.each(["accepted", "refused", "partial", "lost reply", "older receipt", "closed view", "write access restored", "read access restored"] as const)
  ("shows shared success only for the current fully accepted Creative paste (%s)", async result => {
    const author = { id: "usr_asha", name: "Asha" };
    const receiver = fakeCollab(teamScope("member", author), net).collab;
    const accessRestored = result === "write access restored" || result === "read access restored";
    const opening = { session: "handoff-proof", kind: "brainstorm" as const, title: "Release brainstorm" };
    const source = await receiver.room<Item, never>(roomOf(opening.session), { validate: validItem });
    const sourceRoot = document.body.appendChild(document.createElement("div"));
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let copied = "";
    let releaseNewer: ((text: string) => void) | undefined;
    const writeText = vi.fn(async (text: string) => { copied = text; });
    const readText = vi.fn(async () => copied);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText } });
    const decision = "Use two reviewers for launch";
    // A status fading out of the notice slot (data-leaving: inert, hidden from screen readers) is gone for people.
    const pasteStatus = (person: HTMLElement) => person.querySelector('.toast-wrap:not([data-leaving]) [data-mini-region="mind-paste-status"]')?.textContent ?? "";
    const openPaste = async () => {
      await asha.click("Command menu");
      const field = asha.el.querySelector<HTMLInputElement>('input[role="combobox"]');
      if (!field) throw new Error("Missing Canvas command menu");
      await act(() => {
        field.value = "Paste as mind map";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })); });
    };
    try {
      await asha.pick("A");
      await asha.key("F2");
      await asha.type("Keep this separate", "Enter");
      await vi.waitFor(() => expect(labels(agreed())).toContain("Keep this separate"));
      const previous = whole(agreed());
      expect(pasteStatus(asha.el)).toBe("");

      // This ordinary long brainstorm yields more than one normal SDK request on paste.
      // Use identical source text for full, refused, and partial confirmation.
      await act(async () => {
        await source.batch([
          ...Array.from({ length: 27 }, (_, i) => ({ op: "set" as const, id: `idea-${i}`,
            value: { t: "card" as const, text: `Confirmed observation ${i + 1}`, by: author, lane: "ideas", at: i + 1 }, ifSeq: 0 })),
          { op: "set", id: "decision-1", value: { t: "card", text: decision, by: author, lane: "decided", at: 28 }, ifSeq: 0 },
        ]);
      });
      const sourceWrites = net.room(roomOf(opening.session)).log.length;
      expect(sourceWrites).toBe(28);
      expect(source.get("decision-1")?.seq).toBeGreaterThan(0);
      mocks.collab = receiver;
      await act(() => render(<CreativeSession opening={opening} onBack={() => {}} />, sourceRoot));
      await vi.waitFor(() => expect(sourceRoot.textContent).toContain(decision));
      const more = sourceRoot.querySelector<HTMLElement>('header.bar button[aria-label="More"]');
      if (!more) throw new Error("Missing Creative summary menu");
      await act(() => more.click());
      const copy = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === "Copy summary");
      if (!copy) throw new Error("Missing Copy summary");
      await act(() => copy.click());
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(copied).toContain("# Release brainstorm");
      expect(copied).toContain("## Decided");
      expect(copied).toContain("- Use two reviewers for launch");
      const exactText = copied;
      expect(exactText).toMatch(/^# Release brainstorm\n\nBrainstorm · /);
      expect(exactText).not.toContain("## Shortlist"); // a lane without cards is left out
      const copiedLabels = exactText.trim().split("\n").filter(Boolean).map(line => line.replace(/^(?:#{1,6}|-) /, ""));
      const expectedOps = copiedLabels.length * 2 - 1;
      expect(expectedOps).toBeGreaterThan(50); // more than one ordinary SDK request
      expect(net.room(roomOf(opening.session)).log).toHaveLength(sourceWrites);

      const notices = vi.mocked(mini.ui.toast);
      notices.mockClear();
      const added = () => notices.mock.calls.filter(([text]) => typeof text === "string" && text.startsWith("Added a mind map")).length;
      const sent = net.log.length;
      net.pause();
      if (result === "lost reply") asha.loseCanvasReply();
      await openPaste();
      await vi.waitFor(() => expect(net.waiting).toBe(1));
      expect(readText).toHaveBeenCalledTimes(1);
      expect(whole(mine.doc())).toBe(previous);
      expect(net.log).toHaveLength(sent);
      expect(asha.el.querySelector("canvas")?.getAttribute("aria-label")).toMatch(new RegExp(`, ${expectedOps} selected$`));
      const announcedBeforeAck = added() > 0;
      const waiting = pasteStatus(asha.el);
      expect(pasteStatus(mine.el)).toBe("");

      let retiredBeforeReply: boolean | undefined;
      if (result === "refused" || result === "lost reply") {
        // Undo requested during an unconfirmed edit must not fall through to the previous unrelated edit.
        await asha.click("Undo");
        if (result === "refused") net.refuseAfter(0);
      } else if (result === "partial") net.refuseAfter(1);
      else if (result === "older receipt") {
        readText.mockReturnValueOnce(new Promise<string>(resolve => { releaseNewer = resolve; }));
        await openPaste();
        expect(readText).toHaveBeenCalledTimes(2);
        expect(net.waiting).toBe(1);
        retiredBeforeReply = pasteStatus(asha.el) === "";
      } else if (result === "closed view") {
        await act(() => asha.close());
        asha = person(teamScope("member", author));
        await asha.open();
        retiredBeforeReply = pasteStatus(asha.el) === "";
      } else if (accessRestored) {
        const board = asha.board();
        if (!board) throw new Error("Missing the original Canvas room");
        const authorized = teamScope("member", author);
        const canRead = result === "write access restored";
        await act(() => asha.setScope({ ...authorized, capabilities: { ...authorized.capabilities, canRead, canWrite: false, canArrange: false } }));
        expect(asha.board()).toBe(board);
        expect(board.readOnly).toBe(true);
        expect(board.status).toBe(canRead ? "live" : "access-removed");
        const retiredOnLoss = pasteStatus(asha.el) === "";
        await act(() => asha.setScope(authorized));
        await vi.waitFor(() => expect(board.status).toBe("live"));
        expect(asha.board()).toBe(board);
        expect(board.readOnly).toBe(false);
        retiredBeforeReply = retiredOnLoss && pasteStatus(asha.el) === "";
        expect(net.waiting).toBe(1);
        expect(whole(mine.doc())).toBe(previous);
        expect(net.log).toHaveLength(sent);
      }

      await act(() => net.resume());
      if (result === "accepted" || result === "older receipt" || accessRestored) {
        await vi.waitFor(() => expect(labels(agreed()).some(text => text.startsWith(decision))).toBe(true));
        if (result === "accepted") await vi.waitFor(() => expect(added()).toBe(1));
        else if (result === "older receipt") {
          await tick(60);
          // The newer explicit clipboard action hasn't completed; do not label it with the older paste.
          await act(() => releaseNewer?.(""));
          await vi.waitFor(() => expect(asha.el.textContent).toContain("Nothing to paste as a mind map"));
        }
      } else if (result === "closed view") {
        await vi.waitFor(() => expect(net.log.length).toBeGreaterThan(sent));
        await vi.waitFor(() => expect(whole(asha.doc())).toBe(whole(mine.doc())));
        await tick(60);
      } else {
        await vi.waitFor(() => expect(asha.el.querySelector('[data-mini-region="save-note"]')?.textContent)
          .toMatch(result === "partial" ? /Confirmed 50 of \d+ changes/ : /Confirmed 0 of \d+ changes/));
      }
      const acceptedOps = net.log.length - sent;
      if (result === "refused") {
        expect(acceptedOps).toBe(0);
        expect(whole(agreed())).toBe(previous);
      }
      if (result === "partial" || result === "lost reply") expect(acceptedOps).toBe(50);
      if (result === "accepted" || result === "older receipt" || accessRestored) expect(acceptedOps).toBe(expectedOps);
      if (result === "lost reply") expect(whole(asha.doc())).toBe(previous);
      const confirmed = result === "lost reply" ? whole(mine.doc()) : whole(agreed());
      const settledStatus = pasteStatus(asha.el);
      expect(pasteStatus(mine.el)).toBe("");
      const fresh = await fakeCollab(teamScope("member"), net).collab.room<Shape, never>("canvas");
      try {
        const reopened = new Map(fresh.entries().map(entry => [entry.id as ShapeId, entry.value]));
        expect(whole(reopened)).toBe(confirmed);
        if (result === "accepted" || result === "older receipt" || accessRestored) {
          expect(labels(reopened)).toEqual([...copiedLabels, "Keep this separate", "B", "B1", "Plan"].sort());
        }
        expect(fresh.entries().every(entry => entry.seq > 0 && !entry.pending)).toBe(true);
        expect(net.log.length - sent).toBe(acceptedOps);
      } finally { fresh.close(); }
      if (result === "accepted" || result === "partial") {
        net.refuseAfter(Infinity);
        await asha.click("Undo");
        await vi.waitFor(() => expect(whole(agreed())).toBe(previous));
        expect(net.log.length - sent - acceptedOps).toBe(acceptedOps);
      }
      const oldNoticeCount = added(), undoOps = net.log.length - sent - acceptedOps;
      let newNoticeCount = 0, freshPasteOps = 0;
      if (accessRestored) {
        await openPaste();
        await vi.waitFor(() => expect(net.log.length - sent).toBe(acceptedOps + expectedOps));
        await vi.waitFor(() => expect(added()).toBe(oldNoticeCount + 1));
        expect(readText).toHaveBeenCalledTimes(2);
        expect(labels(agreed()).filter(text => text.startsWith(decision))).toHaveLength(2);
        newNoticeCount = added() - oldNoticeCount;
        freshPasteOps = net.log.length - sent - acceptedOps;
      }
      expect(net.room(roomOf(opening.session)).log).toHaveLength(sourceWrites);
      expect(copied).toBe(exactText);
      expect(sourceRoot.textContent).toContain(decision);
      expect(readText).toHaveBeenCalledTimes(result === "older receipt" || accessRestored ? 2 : 1);
      // Client IDs are generated per fixture. Number exact synthetic IDs by first operation so two runs'
      // shared ledgers can be compared without ignoring shapes, endpoints, coordinates or sequences.
      const ids = new Map<string, string>();
      for (const op of net.log) if (op.op !== "arr" && !ids.has(op.id)) ids.set(op.id, `shape-${ids.size + 1}`);
      const wireHash = createHash("sha256").update(JSON.stringify(net.log.slice(sent),
        (_key, value: unknown) => typeof value === "string" ? ids.get(value) ?? value : value)).digest("hex");
      console.info("creative-canvas-verdict", JSON.stringify({
        result, earlyAdded: announcedBeforeAck, oldNoticeCount, acceptedOps, undoOps, newNoticeCount, freshPasteOps,
        waiting, settledStatus, retiredBeforeReply, wireHash, recapLines: copiedLabels.length,
      }));
      expect(waiting).toBe("Waiting for the shared board to confirm this paste.");
      if (retiredBeforeReply !== undefined) expect(retiredBeforeReply).toBe(true);
      if (result === "partial") expect(settledStatus).toContain(`Confirmed 50 of ${expectedOps} changes from this paste.`);
      else if (result === "refused" || result === "lost reply") expect(settledStatus).toContain("This mind map paste couldn’t be confirmed.");
      else expect(settledStatus).toBe("");
      if (result === "partial" || result === "refused" || result === "lost reply") {
        expect(settledStatus).toContain("Check the board before pasting again.");
        expect(settledStatus).not.toContain(decision);
        const dismiss = asha.el.querySelector<HTMLButtonElement>('button[aria-label="Dismiss paste status"]');
        if (!dismiss) throw new Error("Missing local paste dismiss button");
        dismiss.focus();
        await asha.click("Dismiss paste status");
        expect(pasteStatus(asha.el)).toBe("");
        expect(document.activeElement).toBe(asha.el.querySelector("canvas"));
        expect(net.log.length - sent).toBe(acceptedOps + undoOps);
      }
      expect(announcedBeforeAck, "the initiating selection is not a shared confirmation").toBe(false);
      expect(oldNoticeCount, "a retired receipt must not announce success after access returns").toBe(result === "accepted" ? 1 : 0);
    } finally {
      releaseNewer?.("");
      net.resume();
      source.close();
      await act(() => render(null, sourceRoot));
      sourceRoot.remove();
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("a change that arrives is drawn, and answered with nothing", async () => {
    const sent = net.log.length;
    await asha.pick("A");
    await asha.key("Tab");
    await asha.type("A1", "Enter");
    await tick(100);
    const hers = net.log.slice(sent);
    expect(hers.length).toBeGreaterThan(0);
    expect(hers.every((o) => o.by === "usr_asha")).toBe(true);
    expect(maps(agreed())).toEqual(["Plan(A(A1),B(B1))"]);
    expect(overlaps(mine.doc())).toEqual([]);
  });

  it("both add a child under the same node: both are kept, and neither is left on top of the other", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B"); await mine.key("Tab"); await mine.type("M", "Enter"); },
      async () => { await asha.pick("B"); await asha.key("Tab"); await asha.type("N", "Enter"); },
    );
    const doc = agreed();
    expect(labels(doc)).toEqual(["A", "B", "B1", "M", "N", "Plan"]);
    expect(maps(doc)[0]).toMatch(/^Plan\(A,B\((B1,M,N|B1,N,M)\)\)$/);
    expect(lines(doc)).toBe(5);
    // Both were put on one spot. Whoever added there moves the one that comes after (useStackMend.ts), and that is all that is written.
    const sent = net.log.length;
    await vi.waitFor(async () => { await tick(50); expect(overlaps(agreed())).toEqual([]); }, { timeout: 8000 });
    await tick(1500);
    const mended = [...after, ...net.log.slice(sent)];
    expect(mended.every((w) => w.op === "set")).toBe(true);
    expect(mended.length).toBeLessThanOrEqual(2);
    expect(maps(agreed())).toEqual(maps(doc));
    await asha.pick("B1");
    await asha.key("Enter");
    await asha.type("B2", "Enter");
    await tick(100);
    const tidy = agreed();
    expect(labels(tidy)).toEqual(["A", "B", "B1", "B2", "M", "N", "Plan"]);
    expect(overlaps(tidy)).toEqual([]);
  });

  it("one deletes a branch while the other adds under it: the new node stays, as a map of its own", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B1"); await mine.key("Tab"); await mine.type("M", "Enter"); },
      async () => { await asha.pick("B"); await asha.key("Delete"); },
    );
    // Only the line to the branch that is gone goes, once, from whoever deleted the branch (strays.ts).
    expect(after.map((w) => [w.op, w.by])).toEqual([["del", "usr_asha"]]);
    const doc = agreed();
    expect(lines(doc)).toBe(1);
    // mindTree.ts: a node whose parent is gone is the root of a map of its own, so what was typed is still on the board.
    expect(labels(doc)).toEqual(["A", "M", "Plan"]);
    expect(maps(doc)).toEqual(["M", "Plan(A)"]);
    expect(overlaps(doc)).toEqual([]);
  });

  it("one hangs a branch elsewhere while the other retypes its text: both changes are kept", async () => {
    const after = await atOnce(
      async () => { await mine.pick("B"); await mine.key("F2"); await mine.type("Build", "Enter"); },
      async () => { await asha.drag(mid(boxOf(asha.doc(), "B")), mid(boxOf(asha.doc(), "A"))); },
    );
    expect(after).toEqual([]);
    const doc = agreed();
    expect(maps(doc)).toEqual(["Plan(A(Build(B1)))"]);
    expect(lines(doc)).toBe(3);
    // Whoever edits next finds one map to lay out, and leaves nothing overlapping.
    await mine.pick("A");
    await mine.key("Tab");
    await mine.type("A1", "Enter");
    await tick(100);
    expect(maps(agreed())[0]).toMatch(/^Plan\(A\((Build\(B1\),A1|A1,Build\(B1\))\)\)$/);
    expect(overlaps(agreed())).toEqual([]);
  });
});
