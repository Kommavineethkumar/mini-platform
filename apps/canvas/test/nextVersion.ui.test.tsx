// @vitest-environment happy-dom
// Review round's next version in the Inspect panel: ask for a draft, see it beside the frame before anything is written,
// place or discard it, and walk a frame's versions.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NextVersion, type NextVersionProps } from "../src/ReviewPanel";
import type { Brief, Compare } from "../src/nextVersion";
import type { MiniCollab } from "@mini/sdk";
import type { CanvasRoom } from "../src/collab";
import { useNextVersion, useVersionsRoom, type VersionsRoom } from "../src/useVersions";
import type { Doc, ShapeId } from "../src/model";

const F = "c1:1" as ShapeId, V2 = "c1:5" as ShapeId;
const compare: Compare = {
  before: { w: 200, h: 100, pieces: [{ id: "c1:2" as ShapeId, kind: "rect", x: 0, y: 0, w: 50, h: 20, rot: 0, fill: "accent", stroke: "none" }], removed: new Set(["c1:2" as ShapeId]) },
  after: { w: 200, h: 100, pieces: [{ id: "d:1" as ShapeId, kind: "text", x: 0, y: 0, w: 80, h: 20, rot: 15, fill: "none", stroke: "none", text: "Hello", change: "new" }] },
  counts: { added: 1, changed: 0, removed: 1 },
};

let host: HTMLElement | null = null;
const unmount = () => { if (host) { render(null, host); host.remove(); host = null; } };
afterEach(unmount);

function mount(o: Partial<NextVersionProps> = {}) {
  const props: NextVersionProps = {
    frame: F, label: "Sign up", open: 2, chain: [{ id: F, label: "Sign up", exists: true }], draft: null, busyElsewhere: false,
    blocked: null, compare: null, answers: [], placing: false, onDraft: vi.fn(() => true), onPlace: vi.fn(), onDiscard: vi.fn(), onShow: vi.fn(), ...o,
  };
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => { render(<NextVersion {...props} />, el); });
  return { el, props };
}
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;

describe("NextVersion", () => {
  it("offers a draft when the frame has open comments, and not without them or on a view-only board", () => {
    const { el, props } = mount();
    expect(el.textContent).toContain("2 open comments on Sign up");
    expect(button(el, "Draft next version")?.classList.contains("primary")).toBe(false);
    act(() => must(button(el, "Draft next version")).click());
    expect(props.onDraft).toHaveBeenCalled();
    unmount();
    expect(must(button(mount({ open: 0 }).el, "Draft next version")).disabled).toBe(true);
    unmount();
    const blocked = mount({ blocked: "Your access to this canvas is view only, so Mini cannot add a version to it." });
    expect(must(button(blocked.el, "Draft next version")).disabled).toBe(true);
    expect(blocked.el.textContent).toContain("view only");
  });

  it("shows progress, then a problem with a retry", () => {
    expect(mount({ draft: { frame: F, status: "drafting" } }).el.querySelector('[role="status"]')?.textContent).toContain("from 2 comments");
    unmount();
    const { el } = mount({ draft: { frame: F, status: "problem", problem: "Mini's agent gave no answer. Try again." } });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("gave no answer");
    expect(button(el, "Try again")).toBeTruthy();
  });

  it("shows a ready draft privately with its changes and receipts, and only Place writes it", () => {
    const { el, props } = mount({
      draft: { frame: F, status: "ready", proposal: { frame: F, summary: "Added a greeting", w: 200, h: 100, shapes: [], answers: [] } },
      compare, answers: [{ comment: "say hello", done: true, note: "Added Hello" }, { comment: "make it pink", done: false, note: "No pink in the theme" }],
    });
    expect(el.textContent).toContain("Added a greeting");
    expect(el.textContent).toContain("Only you can see this draft");
    expect(el.querySelector(".review-onion svg")?.getAttribute("aria-label")).toBe("Now and Draft: 1 added, 1 removed");
    expect(el.querySelectorAll("[data-mark]")).toHaveLength(2);
    expect(el.textContent).toContain("Left as is");
    act(() => must(button(el, "Place beside Sign up")).click());
    expect(props.onPlace).toHaveBeenCalled();
    act(() => must(button(el, "Discard")).click());
    expect(props.onDiscard).toHaveBeenCalled();
  });

  it("fades between Then and Next with the slider", () => {
    const { el } = mount({ draft: { frame: F, status: "ready", proposal: { frame: F, summary: "", w: 1, h: 1, shapes: [], answers: [] } }, compare });
    const slider = el.querySelector('input[type="range"]') as HTMLInputElement;
    const next = () => must(el.querySelector('[data-layer="next"]')).getAttribute("opacity");
    expect(next()).toBe("1");
    expect(slider.getAttribute("aria-valuetext")).toBe("Draft only");
    expect(slider.hasAttribute("aria-describedby")).toBe(false);
    expect(el.querySelector("figcaption")?.textContent).toBe("1 added, 1 removed");
    act(() => { slider.value = "25"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(next()).toBe("0.25");
    expect(must(el.querySelector('[data-layer="then"]')).getAttribute("opacity")).toBe("0.75");
    expect(slider.getAttribute("aria-valuetext")).toBe("Now: 75%, Draft: 25%");
    act(() => { slider.value = "0"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(next()).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("Now only");
  });

  it("lists the versions, marks this one, and shows one when picked", () => {
    const { el, props } = mount({ frame: V2, label: "Sign up · v2", chain: [{ id: F, label: "Sign up", exists: true }, { id: V2, label: "Sign up · v2", exists: true }, { id: "c1:9" as ShapeId, label: "Sign up · v3", exists: false }], compare });
    const rounds = [...el.querySelectorAll(".review-round")] as HTMLButtonElement[];
    expect(rounds.map((b) => b.textContent)).toEqual(["v1", "v2", "v3"]);
    expect(rounds.map(b => b.getAttribute("aria-label"))).toEqual(["v1: Sign up", "v2: Sign up · v2", "v3: Sign up · v3 (removed)"]);
    expect(must(rounds[1]).getAttribute("aria-current")).toBe("true");
    expect(must(rounds[2]).disabled).toBe(true);
    act(() => must(rounds[0]).click());
    expect(props.onShow).toHaveBeenCalledWith(F);
    act(() => must(rounds[2]).click());
    expect(props.onShow).toHaveBeenCalledExactlyOnceWith(F);
    expect(el.querySelector(".review-onion svg")?.getAttribute("aria-label")).toContain("v1 and v2");
    expect(el.querySelector('input[type="range"]')?.getAttribute("aria-valuetext")).toBe("v2 only");
  });

  it("describes a placed version comparison as board views, not saved snapshots", () => {
    const { el } = mount({
      frame: V2, label: "Sign up · v2", open: 0, blocked: "View only",
      chain: [{ id: F, label: "Sign up", exists: true }, { id: V2, label: "Sign up · v2", exists: true }], compare,
    });
    const slider = must(el.querySelector('input[type="range"]'));
    const caption = must(el.querySelector("figcaption"));
    expect(caption.id).not.toBe("");
    expect(slider.getAttribute("aria-describedby")).toBe(caption.id);
    expect(caption.textContent).toBe("1 added, 1 removed · Shows the frames on this board, not saved snapshots.");
    expect(slider.getAttribute("aria-valuetext")).toBe("v2 only");
  });

  it("waits while another frame's draft is in progress", () => {
    const { el } = mount({ busyElsewhere: true });
    expect(must(button(el, "Draft next version")).disabled).toBe(true);
    expect(el.textContent).toContain("already drafting");
  });
});

it("keeps the keyboard at the safe heading on both Draft and Retry, and never moves it on the reply", async () => {
  let complete: (answer: unknown) => void = () => {};
  const call = vi.fn((_action: string, _input: unknown) => new Promise<unknown>(resolve => { complete = resolve; }));
  const place = vi.fn();
  const brief: Brief = { frame: F, prompt: "Synthetic design review", shapes: new Map(), comments: new Map() };
  const doc: Doc = new Map([[F, { kind: "frame", parent: { id: "root", pos: "a0" }, x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none" }]]);
  function Harness() {
    const next = useNextVersion(call);
    return <NextVersion frame={F} label="Sign up" open={2} chain={[]} draft={next.draft} busyElsewhere={false}
      blocked={null} compare={null} answers={[]} placing={false} onDraft={() => next.start(brief, () => doc)}
      onPlace={place} onDiscard={next.discard} onShow={() => {}} />;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  await act(async () => { render(<Harness />, el); });
  const heading = must(el.querySelector<HTMLHeadingElement>("h3.review-title"));
  const draft = must(button(el, "Draft next version"));
  draft.focus();
  expect(document.activeElement).toBe(draft);
  await act(async () => { draft.click(); });
  expect(call).toHaveBeenCalledTimes(1);
  expect(el.querySelector('[role="status"]')?.textContent).toContain("drawing the next version");
  expect(draft.isConnected).toBe(false);
  expect(document.activeElement).toBe(heading);
  expect(heading.tabIndex).toBe(-1);

  await act(async () => { complete({ status: "refused" }); });
  await vi.waitFor(() => expect(button(el, "Try again")).toBeTruthy());
  const retry = must(button(el, "Try again"));
  expect(document.activeElement).toBe(heading);
  retry.focus();
  await act(async () => { retry.click(); });
  expect(call).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenLastCalledWith("agent.ask.v1", { prompt: brief.prompt, mode: "read", interactionMode: "plan", maxSteps: 1 });
  expect(document.activeElement).toBe(heading);
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    outside.focus();
    await act(async () => { complete({ text: '{"summary":"Ready","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }); });
    await vi.waitFor(() => expect(el.textContent).toContain("Only you can see this draft"));
    expect(document.activeElement).toBe(outside);
    expect(must(button(el, "Place beside Sign up")).disabled).toBe(false);
    expect(place).not.toHaveBeenCalled();
  } finally { outside.remove(); }
});

it("leaves newer or outside focus alone even if the draft callback accepts", () => {
  const other = document.createElement("button");
  document.body.append(other);
  let accepted = false;
  const onDraft = vi.fn(() => accepted);
  const { el, props } = mount({ onDraft });
  try {
    const draft = must(button(el, "Draft next version"));
    draft.focus();
    act(() => draft.click());
    expect(document.activeElement).toBe(draft);
    accepted = true;
    other.focus();
    act(() => draft.click());
    expect(document.activeElement).toBe(other);
    draft.focus();
    onDraft.mockImplementationOnce(() => { other.focus(); return true; });
    act(() => draft.click());
    expect(document.activeElement).toBe(other);

    draft.focus();
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      act(() => draft.click());
      expect(document.activeElement).toBe(draft);
    } finally { focus.mockRestore(); }
    document.documentElement.setAttribute("data-frame-hidden", "");
    try {
      act(() => draft.click());
      expect(document.activeElement).toBe(draft);
    } finally { document.documentElement.removeAttribute("data-frame-hidden"); }
    expect(props.onDraft).toHaveBeenCalledTimes(5);
  } finally { other.remove(); }
});

it("asks the agent once on a rapid double-click and allows a deliberate retry after refusal", async () => {
  let finish!: (answer: unknown) => void;
  const call = vi.fn((_action: string, _input: unknown) => new Promise<unknown>(resolve => { finish = resolve; }));
  const brief: Brief = { frame: F, prompt: "Synthetic design review", shapes: new Map(), comments: new Map() };
  const doc: Doc = new Map([[F, { kind: "frame", parent: { id: "root", pos: "a0" },
    x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none" }]]);
  function Harness() {
    const next = useNextVersion(call);
    return <NextVersion frame={F} label="Sign up" open={2} chain={[]} draft={next.draft} busyElsewhere={false}
      blocked={null} compare={null} answers={[]} placing={false} onDraft={() => next.start(brief, () => doc)}
      onPlace={() => {}} onDiscard={next.discard} onShow={() => {}} />;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  await act(() => { render(<Harness />, el); });
  const draft = button(el, "Draft next version");
  if (!draft) throw new Error("Missing canvas draft button");
  await act(() => { draft.click(); draft.click(); });
  expect(call).toHaveBeenCalledExactlyOnceWith("agent.ask.v1", {
    prompt: brief.prompt, mode: "read", interactionMode: "plan", maxSteps: 1,
  });
  await act(async () => { finish({ status: "refused" }); });
  await vi.waitFor(() => expect(el.querySelector('[role="alert"]')?.textContent).toContain("refused"));
  const retry = button(el, "Try again");
  if (!retry) throw new Error("Missing canvas draft retry");
  await act(() => { retry.click(); retry.click(); });
  expect(call).toHaveBeenCalledTimes(2);
  await act(async () => { finish({ text: '{"summary":"Ready","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }); });
  await vi.waitFor(() => expect(el.textContent).toContain("Only you can see this draft"));
});

it("places one frame and one receipt when the same reviewed draft is submitted twice", async () => {
  const call = vi.fn(async () => ({ text: '{"summary":"Ready","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }));
  const brief: Brief = { frame: F, prompt: "Synthetic design review", shapes: new Map(), comments: new Map() };
  const doc: Doc = new Map([[F, { kind: "frame", parent: { id: "root", pos: "a0" },
    x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none" }]]);
  let finish!: () => void;
  const receipt = vi.fn();
  const write = vi.fn(async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    receipt();
    return { frame: V2, receipts: 1 };
  });
  function Harness() {
    const next = useNextVersion(call);
    const review = next.draft;
    return <NextVersion frame={F} label="Sign up" open={2} chain={[]} draft={review} busyElsewhere={false}
      blocked={null} compare={null} answers={[]} placing={next.placing} onDraft={() => next.start(brief, () => doc)}
      onPlace={() => { if (review) void next.place(review, write); }} onDiscard={next.discard} onShow={() => {}} />;
  }
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  await act(() => { render(<Harness />, el); });
  await act(async () => { button(el, "Draft next version")?.click(); });
  await vi.waitFor(() => expect(button(el, "Place beside Sign up")).toBeTruthy());
  const place = button(el, "Place beside Sign up");
  expect(place).toBeTruthy();
  if (!place) return;
  await act(() => { place.click(); place.click(); });
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  expect(receipt).toHaveBeenCalledTimes(1);
  await act(() => { place.click(); });
  expect(write).toHaveBeenCalledTimes(1);
  expect(button(el, "Place beside Sign up")).toBeUndefined();
});

it("does not show a delayed Agent draft from another board even when the frame ID matches", async () => {
  const oldBoard = {}, newBoard = {};
  const finish: ((answer: unknown) => void)[] = [];
  const call = vi.fn(() => new Promise<unknown>(resolve => { finish.push(resolve); }));
  const brief: Brief = { frame: F, prompt: "Synthetic design review", shapes: new Map(), comments: new Map() };
  const doc: Doc = new Map([[F, { kind: "frame", parent: { id: "root", pos: "a0" },
    x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none" }]]);
  function Harness({ board }: { board: object }) {
    const next = useNextVersion(call, board);
    return <NextVersion frame={F} label="Sign up" open={2} chain={[]} draft={next.draft} busyElsewhere={false}
      blocked={null} compare={null} answers={[]} placing={next.placing} onDraft={() => next.start(brief, () => doc)}
      onPlace={() => {}} onDiscard={next.discard} onShow={() => {}} />;
  }
  const el = document.createElement("div"); host = el; document.body.append(el);
  await act(() => { render(<Harness board={oldBoard} />, el); });
  await act(() => { button(el, "Draft next version")?.click(); });
  await act(() => { render(<Harness board={newBoard} />, el); });
  expect(button(el, "Draft next version")?.disabled).toBe(false);
  await act(async () => { finish[0]?.({ text: '{"summary":"Old board answer","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }); });
  expect(el.textContent).not.toContain("Old board answer");
  expect(button(el, "Place beside Sign up")).toBeUndefined();
  await act(() => { button(el, "Draft next version")?.click(); });
  expect(call).toHaveBeenCalledTimes(2);
  await act(async () => { finish[1]?.({ text: '{"summary":"New board answer","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }); });
  await vi.waitFor(() => expect(el.textContent).toContain("New board answer"));
  await act(() => { render(<Harness board={oldBoard} />, el); });
  expect(el.textContent).not.toContain("New board answer");
  expect(button(el, "Place beside Sign up")).toBeUndefined();
});

it("ignores a stale next-version confirmation after its Canvas pane has unmounted", async () => {
  const call = vi.fn(async () => ({ text: '{"summary":"Ready","shapes":[{"kind":"rect","x":0,"y":0,"w":5,"h":5}]}' }));
  const brief: Brief = { frame: F, prompt: "Synthetic design review", shapes: new Map(), comments: new Map() };
  const doc: Doc = new Map([[F, { kind: "frame", parent: { id: "root", pos: "a0" },
    x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "neutral", stroke: "none" }]]);
  const write = vi.fn(async () => ({ frame: V2, receipts: 1 }));
  let place: (() => void) | undefined;
  function Harness() {
    const next = useNextVersion(call);
    const review = next.draft;
    place = review?.status === "ready" ? () => { void next.place(review, write); } : undefined;
    return <button type="button" onClick={() => next.start(brief, () => doc)}>Draft</button>;
  }

  const el = document.createElement("div"); host = el; document.body.append(el);
  await act(() => { render(<Harness />, el); });
  await act(async () => { button(el, "Draft")?.click(); });
  await vi.waitFor(() => expect(place).toBeDefined());
  const confirm = place;
  await act(() => { render(null, el); });
  await act(async () => { confirm?.(); });
  expect(write).not.toHaveBeenCalled();
});

it("never renders a previous board's versions during a board switch", async () => {
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  const one = {} as CanvasRoom, two = {} as CanvasRoom;
  const old = { close: vi.fn() } as unknown as VersionsRoom;
  const next = { close: vi.fn() } as unknown as VersionsRoom;
  let resolve: ((room: VersionsRoom) => void) | undefined;
  const pending = new Promise<VersionsRoom>(done => { resolve = done; });
  const collab = { room: vi.fn().mockResolvedValueOnce(old).mockReturnValueOnce(pending) } as unknown as MiniCollab;
  const rendered: { canvas: CanvasRoom; room: VersionsRoom | null }[] = [];
  function Probe({ canvas }: { canvas: CanvasRoom }) {
    const { room } = useVersionsRoom(collab, canvas, true);
    rendered.push({ canvas, room });
    return <output>{room === old ? "Previous room" : room === next ? "Current room" : "Waiting"}</output>;
  }
  await act(async () => render(<Probe canvas={one} />, el));
  await vi.waitFor(() => expect(el.textContent).toBe("Previous room"));
  await act(async () => render(<Probe canvas={two} />, el));
  expect(rendered.filter(x => x.canvas === two).map(x => x.room)).not.toContain(old);
  expect(el.textContent).toBe("Waiting");
  expect(old.close).toHaveBeenCalledTimes(1);
  await act(async () => { resolve?.(next); await pending; });
  expect(el.textContent).toBe("Current room");
});
