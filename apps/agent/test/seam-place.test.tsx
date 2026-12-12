// @vitest-environment happy-dom
// Living seams, a copy or drag out of a chat leads back to the message (round seventy). A copy or drag of text in a message
// on screen, or the message menu's Copy, names the chat and the message by ids only (`mini.seam.place`); the seam ledger's
// "Go to where it came from" hands that back to the Agent's pane alone, which opens the chat and brings the message into
// view, or says the chat or the message is gone. Nothing is sent, run or changed, and no words reach the shell.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installSeamLift, makeSeam } from "@mini/sdk/seam";
import { chatSeamPlace, placeChatSeams } from "../src/seams";
import { SEAM_CHAT_GONE, SEAM_ITEM_GONE, seamItemOf, showSeamItem, useThreadPlace } from "../src/ui/chatPlace";
import { Controller } from "../src/ui/controller";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

/** A chat thread with two messages and a message box, as Chat.tsx lays them out. */
function thread(): { u1: Text; r1: Text; box: Text } {
  document.body.innerHTML = `
    <div class="ag-scroll" data-mini-region="thread">
      <div class="ag-thread">
        <div data-item="msg_u1"><p class="t">What is a ring buffer?</p></div>
        <div data-item="item_r1"><p class="t">A fixed-size queue that wraps around.</p></div>
      </div>
    </div>
    <div data-mini-region="composer"><div class="draft">My draft</div></div>`;
  const text = (sel: string) => must(document.querySelector(sel)?.firstChild as Text | null, sel);
  return { u1: text("[data-item=msg_u1] .t"), r1: text("[data-item=item_r1] .t"), box: text(".draft") };
}

function select(node: Text, from = 0, to = 5) {
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  const sel = must(document.getSelection(), "selection");
  sel.removeAllRanges();
  sel.addRange(range);
}

const ITEMS = ["msg_u1", "item_r1"];

describe("where a copy in a chat comes from", () => {
  afterEach(() => { document.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; });

  it("names the chat and the message the selection starts in, ids only", () => {
    const t = thread();
    select(t.r1);
    expect(chatSeamPlace(document, "conv_a1", ITEMS)).toEqual({ conversationId: "conv_a1", seamItem: "item_r1", seam: true });
    select(t.u1);
    expect(chatSeamPlace(document, "conv_a1", ITEMS)).toEqual({ conversationId: "conv_a1", seamItem: "msg_u1", seam: true });
  });

  it("names nothing for the message box, no chat, a message not in the chat, or an id that is not a token", () => {
    const t = thread();
    select(t.box, 0, 3);
    expect(chatSeamPlace(document, "conv_a1", ITEMS)).toBeNull();
    select(t.r1);
    expect(chatSeamPlace(document, undefined, ITEMS)).toBeNull();
    expect(chatSeamPlace(document, "conv_a1", ["msg_u1"])).toBeNull();
    expect(chatSeamPlace(document, "conv with spaces", ITEMS)).toBeNull();
    document.getSelection()?.removeAllRanges();
    expect(chatSeamPlace(document, "conv_a1", ITEMS)).toBeNull();
  });

  it("names the message whose menu Copy is pressed, focused or only open", () => {
    const t = thread();
    const menu = document.body.appendChild(document.createElement("div"));
    menu.setAttribute("data-seam-item", "msg_u1");
    const copy = menu.appendChild(document.createElement("button"));
    copy.textContent = "Copy";
    copy.focus();
    // The menu's own button wins over a selection left elsewhere.
    select(t.r1);
    expect(chatSeamPlace(document, "conv_a1", ITEMS)?.seamItem).toBe("msg_u1");
    // WebKit leaves the focus on the page when a button is pressed: the one open menu still names its message.
    copy.blur();
    document.getSelection()?.removeAllRanges();
    expect(chatSeamPlace(document, "conv_a1", ITEMS)?.seamItem).toBe("msg_u1");
  });

  it("rides on the SDK's lift: a copy of a selection in a message says the place and nothing of the words", async () => {
    const t = thread();
    const seam = makeSeam(() => {}, () => 1, () => document);
    const c = { state: { conv: { id: "conv_a1", items: ITEMS.map((id) => ({ id })) } } };
    const stop = placeChatSeams(c, seam, document);
    const sent: { name: string; payload: unknown }[] = [];
    const off = installSeamLift({ post: (name: string, payload: unknown) => { sent.push({ name, payload }); } } as never, document, () => seam.placeNow());
    select(t.r1, 0, 12);
    document.dispatchEvent(new Event("copy", { bubbles: true }));
    await new Promise((ok) => setTimeout(ok, 5));
    expect(sent).toEqual([{ name: "seam.lifted", payload: { via: "copy", place: { conversationId: "conv_a1", seamItem: "item_r1", seam: true } } }]);
    expect(JSON.stringify(sent)).not.toContain("fixed-size");
    stop();
    off();
    expect(seam.placeNow()).toBeUndefined();
  });
});

describe("the place handed back", () => {
  it("is read only from a seam's own params", () => {
    expect(seamItemOf({ conversationId: "conv_a1", seamItem: "item_r1", seam: true })).toEqual({ convId: "conv_a1", item: "item_r1" });
    expect(seamItemOf({ conversationId: "conv_a1", seamItem: "item_r1" })).toBeNull();
    expect(seamItemOf({ conversationId: "conv_a1", seam: true })).toBeNull();
    expect(seamItemOf({ conversationId: "a/b", seamItem: "item_r1", seam: true })).toBeNull();
    expect(seamItemOf(null)).toBeNull();
    expect(seamItemOf("conv_a1")).toBeNull();
  });
});

// ---------------------------------------------------------------- going back, with a fake controller and thread

function fakeController(items: string[], opens = true) {
  const state = { conv: { id: "c2", items: [{ id: "x" }] } as { id: string; items: { id: string }[] } | undefined };
  const c = {
    state,
    open: vi.fn(async (id: string) => { if (!opens) return false; state.conv = { id, items: items.map((x) => ({ id: x })) }; return true; }),
    send: vi.fn(), stop: vi.fn(),
  };
  return c;
}

/** A thread with three messages, each 200 px tall, in a 300 px tall scroller. */
function Harness({ convId, ids }: { convId: string; ids: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const note = useThreadPlace({ convId, itemIds: ids, start: 0, active: true, tick: ids.length, scroller: () => ref.current, mountFrom: () => {}, showThread: () => {} });
  return (
    <div class="ag-scroll" ref={ref}>
      <div class="ag-thread">
        {ids.map((id) => <div key={id} data-item={id}>{id}</div>)}
        {note && <div class="note-line" role="status" data-place-note=""><span>{note}</span></div>}
      </div>
    </div>
  );
}

function layOut(host: HTMLElement) {
  const scroller = host.querySelector(".ag-scroll") as HTMLElement;
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { get: () => 600, configurable: true });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 300 } as DOMRect);
  const rows = [...host.querySelectorAll<HTMLElement>("[data-item]")];
  for (const row of rows) {
    const i = rows.indexOf(row);
    row.getBoundingClientRect = () => ({ top: i * 200 - top, height: 200 } as DOMRect);
  }
  return scroller;
}

describe("Go to where it came from", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });

  it("opens the chat, puts the message at the top and lights it; only the view moves", async () => {
    const ids = ["u1", "r1", "u2"];
    const c = fakeController(ids);
    host = document.body.appendChild(document.createElement("div"));
    const going = showSeamItem(c as never, "c1", "r1");
    await act(async () => { render(<Harness convId="c1" ids={ids} />, must(host, "the host")); });
    const scroller = layOut(host);
    await act(async () => { await new Promise((ok) => setTimeout(ok, 100)); });
    expect(await going).toBe("kept");
    expect(c.open).toHaveBeenCalledWith("c1");
    expect(scroller.scrollTop).toBe(200);
    expect(host.querySelector("[data-item=r1]")?.classList.contains("ag-flash")).toBe(true);
    expect(c.send).not.toHaveBeenCalled();
    expect(c.stop).not.toHaveBeenCalled();
  });

  it("does not open again a chat already on screen", async () => {
    const ids = ["u1", "r1"];
    const c = fakeController(ids);
    c.state.conv = { id: "c1", items: ids.map((id) => ({ id })) };
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => { render(<Harness convId="c1" ids={ids} />, must(host, "the host")); });
    layOut(host);
    const going = showSeamItem(c as never, "c1", "u1");
    await act(async () => { await new Promise((ok) => setTimeout(ok, 100)); });
    expect(await going).toBe("kept");
    expect(c.open).not.toHaveBeenCalled();
  });

  it("says when the chat can't be opened or the message is gone, and moves nothing", async () => {
    expect(await showSeamItem(fakeController(["u1"], false) as never, "c1", "u1")).toBe("closed");
    const c = fakeController(["u1"]);
    expect(await showSeamItem(c as never, "c1", "rewound")).toBe("gone");
    expect(c.send).not.toHaveBeenCalled();
  });
});

describe("the controller takes the hand-back", () => {
  it("routes a seam's place to Go to where it came from, not to a chat hand-off", () => {
    let on: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const self = {
      mini: { on: (_e: string, fn: (cmd: { name: string; args?: unknown }) => void) => { on = fn; return () => {}; } },
      seamGoBack: vi.fn(async () => {}), open: vi.fn(async () => true), applyLaunch: vi.fn(),
    };
    Controller.prototype.watchHandoffs.call(self as never);
    must(on, "the command listener")({ name: "view.params", args: { params: { conversationId: "c1", seamItem: "r1", seam: true } } });
    expect(self.seamGoBack).toHaveBeenCalledWith("c1", "r1");
    expect(self.open).not.toHaveBeenCalled();
    expect(self.applyLaunch).not.toHaveBeenCalled();
  });

  it("says in words when the chat or the message is gone", async () => {
    const set = vi.fn();
    await Controller.prototype.seamGoBack.call({ open: async () => false, state: { conv: undefined }, set } as never, "c9", "r1");
    expect(set).toHaveBeenLastCalledWith({ error: SEAM_CHAT_GONE });
    await Controller.prototype.seamGoBack.call({ open: async () => true, state: { conv: { id: "c9", items: [{ id: "u1" }] } }, set } as never, "c9", "r1");
    expect(set).toHaveBeenLastCalledWith({ error: SEAM_ITEM_GONE });
  });
});
