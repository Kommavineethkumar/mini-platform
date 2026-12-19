// @vitest-environment happy-dom
// Cue sheet (Labs), end to end in the shell: with the switch off, or outside a Room, nothing shows and the palette names do
// nothing. On, in a Room: a cue is added from the desk (its panes and the card it shows); Next cue sets the desk to a cue in
// one undo step and shows its objects; the scrub replays an earlier cue without moving the live desk; minutes point at their
// sources and open them; the brief goes to the Agent only as a draft; the Agent's minutes are asked for in read mode, on a
// press, and wait as drafts until kept. Kept per Room on this device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CANVAS_APP, CHECKIN_APP, NOTES_APP, TEAMBOARD_APP, bookKey, parseBook } from "../state/cueSheet";
import {
  AGENT_APP, AGENT_ASK, __resetCueSheetForTests, addCueFromDesk, closeCueSheet, cueAhead, cueBook, cueDraftNote, cueOpen, cueScrub, cueSheet, draftWithAgent, goToCue, handBrief,
  lookAhead, nextCue, prevCue, previewCue, putDeskBack, scrubTo, setCueBrief, setCueDepsForTest, wireCueSheet, writeMinute,
} from "../state/cueSheetStore";
import { politeText, resetAnnouncements } from "../state/announce";
import { labCueSheet } from "../state/labs";
import { columns, type ShellLayout } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { emptyRooms, type Room } from "../state/rooms";
import { __resetRoomsForTests, currentRoomId, roomsState } from "../state/roomsStore";
import { apps, layout, layoutHistory, toasts, winW } from "../state/store";
import { protection } from "../state/lock";
import { CUE_GO, CUE_NEXT, CUE_OPEN, CUE_SHORTCUT, CUESHEET_PALETTE_COMMANDS } from "./cueSheetCommands";
import { runCommand } from "./commands";
import { CueSheetChip, CueSheetMount, liveWords } from "./CueSheet";

// Keep the actual Cue Sheet and miniatures, without image or app requests.
vi.mock("@mini/kit", async (load) => ({ ...(await load<typeof import("@mini/kit")>()), AppIcon: () => null }));

const BROWSER = "dev.mini.browser";
const app = (id: string, name: string, views = [{ id: "main", title: name, slots: ["pane", "dock"] }]) =>
  ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views } }) as never;
const ROOM: Room = {
  id: "rm_atlas", name: "Atlas review", tabs: {}, members: [], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0,
  layout: { id: "rm_atlas", name: "Atlas review", kind: "bundle", pinned: false, mode: 1, weights: [1], panes: [{ col: 0, appId: BROWSER, viewId: "main" }], createdAt: 0, updatedAt: 0 },
};
const before: ShellLayout = { mode: 1, items: [{ id: "b1", appId: BROWSER, viewId: "main", slot: "pane" }] };
const round: ShellLayout = { mode: 2, items: [{ id: "k1", appId: CHECKIN_APP, viewId: "main", slot: "pane" }, { id: "n1", appId: NOTES_APP, viewId: "main", slot: "pane" }] };
const vote: ShellLayout = { mode: 2, items: [{ id: "v1", appId: CANVAS_APP, viewId: "main", slot: "pane", params: { surfaceShape: "abc:12" } }, { id: "t1", appId: TEAMBOARD_APP, viewId: "main", slot: "pane" }] };

let root: HTMLElement;
let now = 1_000;
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}
const byText = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const apps3 = (l: ShellLayout) => columns(l).map((i) => i.appId);

/** Two cues made from the desk: a round of check-ins, then a vote on the canvas beside the board. */
function makeTwoCues() {
  layout.value = round;
  addCueFromDesk("Round: where is everyone?");
  layout.value = vote;
  addCueFromDesk("Vote on plan names");
  layout.value = before;
  layoutHistory.value = emptyHistory;
}

beforeEach(() => {
  // App icons in the miniatures would load from the host; there is none here.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRoomsForTests("");
  __resetCueSheetForTests("");
  now = 1_000;
  let n = 0;
  setCueDepsForTest({ now: () => now, makeId: () => `id${++n}` });
  labCueSheet.value = false;
  toasts.value = [];
  winW.value = 1600;
  apps.value = [
    app(BROWSER, "Browser"), app(NOTES_APP, "Notes"), app(CHECKIN_APP, "Check-ins"), app(CANVAS_APP, "Canvas"), app(TEAMBOARD_APP, "Team board"),
    app(AGENT_APP, "Agent", [{ id: "main", title: "Agent", slots: ["pane"] }, { id: "panel", title: "Agent", slots: ["sidebar-panel"] }]),
  ];
  layout.value = before;
  layoutHistory.value = emptyHistory;
  roomsState.value = { ...emptyRooms(), rooms: [ROOM] };
  currentRoomId.value = ROOM.id;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  __resetCueSheetForTests("");
  __resetRoomsForTests("");
  labCueSheet.value = false;
  apps.value = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("with the lab off", () => {
  it("shows nothing, lists nothing, and the palette names do nothing", () => {
    act(() => render(h("div", {}, h(CueSheetChip, { rail: false }), h(CueSheetMount, {})), root));
    expect(root.querySelector(".cs-group")).toBeNull();
    expect(CUESHEET_PALETTE_COMMANDS.filter((c) => c.available())).toEqual([]);
    expect(runCommand(CUE_OPEN)).toBe(true); // a known name, but it does nothing
    expect(cueOpen.value).toBe(false);
    expect(addCueFromDesk()).toBeNull();
    expect(localStorage.getItem(bookKey(""))).toBeNull();
  });

  it("reads nothing from this device and listens for nothing, and keeps what was stored for when it is on again", () => {
    labCueSheet.value = true;
    wireCueSheet();
    makeTwoCues();
    const stored = localStorage.getItem(bookKey(""));
    expect(stored).toContain("Vote on plan names");
    const listen = vi.spyOn(window, "addEventListener");
    const unlisten = vi.spyOn(window, "removeEventListener");
    labCueSheet.value = false;
    expect(unlisten.mock.calls.some(([t]) => t === "storage")).toBe(true);
    const get = vi.spyOn(localStorage, "getItem");
    const set = vi.spyOn(localStorage, "setItem");
    window.dispatchEvent(new StorageEvent("storage", { key: bookKey(""), newValue: "{}" }));
    currentRoomId.value = null;
    currentRoomId.value = ROOM.id;
    // Rooms keep their own things; nothing of the cue sheet's is read or written.
    expect(get.mock.calls.filter(([k]) => String(k).includes("cuesheet"))).toEqual([]);
    expect(set.mock.calls.filter(([k]) => String(k).includes("cuesheet"))).toEqual([]);
    expect(listen.mock.calls.some(([t]) => t === "storage")).toBe(false);
    expect(localStorage.getItem(bookKey(""))).toBe(stored);
    labCueSheet.value = true;
    expect(get).toHaveBeenCalledWith(bookKey("")); // the same spy sees the read once the lab is on
    expect(listen.mock.calls.some(([t]) => t === "storage")).toBe(true);
    expect(cueSheet.value?.cues).toHaveLength(2);
  });

  it("drops the Agent's answer when the lab is turned off while it drafts", async () => {
    labCueSheet.value = true;
    wireCueSheet();
    makeTwoCues();
    const c = must(cueSheet.value?.cues[0]);
    let answer: (v: unknown) => void = () => {};
    setCueDepsForTest({ invoke: vi.fn(() => new Promise((ok) => { answer = ok; })) as never, now: () => now });
    const asked = draftWithAgent(c.id);
    labCueSheet.value = false;
    const stored = localStorage.getItem(bookKey(""));
    answer({ status: "ok", output: { text: "- A line nobody asked to keep." } });
    expect(await asked).toBe(false);
    expect(localStorage.getItem(bookKey(""))).toBe(stored);
    expect(cueDraftNote.value).toBeNull();
    labCueSheet.value = true;
    expect(must(cueSheet.value).drafts).toEqual([]);
  });
});

describe("with the lab on", () => {
  beforeEach(() => { labCueSheet.value = true; wireCueSheet(); });

  it("belongs to a Room: outside one there is no group, and nothing to keep", () => {
    currentRoomId.value = null;
    act(() => render(h(CueSheetChip, { rail: false }), root));
    expect(root.querySelector(".cs-group")).toBeNull();
    expect(addCueFromDesk()).toBeNull();
    currentRoomId.value = ROOM.id;
    act(() => render(h(CueSheetChip, { rail: false }), root));
    expect(root.querySelector("[data-cuesheet-chip]")?.textContent).toContain("Cue sheet");
  });

  it("adds a cue from the desk: its panes and the sticky the canvas shows", () => {
    layout.value = vote;
    const c = must(addCueFromDesk("Vote on plan names"));
    expect(c.title).toBe("Vote on plan names");
    expect(c.desk.kind).toBe("bundle");
    expect(c.desk.panes?.map((p) => p.appId)).toEqual([CANVAS_APP, TEAMBOARD_APP]);
    expect(c.objects.map((o) => `${o.kind}:${o.ref}`)).toEqual(["sticky:abc:12"]);
    // Kept on this device, under this Room.
    expect(parseBook(localStorage.getItem(bookKey("")))[ROOM.id]?.cues).toHaveLength(1);
  });

  it("refuses a cue from an empty desk", () => {
    layout.value = { mode: 1, items: [] };
    expect(addCueFromDesk()).toBeNull();
    expect(toasts.value.at(-1)?.text).toMatch(/Open the panes this cue needs first/);
  });

  it("Next cue sets the desk to each cue in one undo step; Previous goes back; Close offers the desk from before", () => {
    makeTwoCues();
    expect(nextCue()).toBe(true);
    expect(apps3(layout.value)).toEqual([CHECKIN_APP, NOTES_APP]);
    expect(layoutHistory.value.past).toHaveLength(1);
    expect(cueSheet.value?.live).toBe(0);
    now = 2_000;
    expect(nextCue()).toBe(true);
    expect(apps3(layout.value)).toEqual([CANVAS_APP, TEAMBOARD_APP]);
    expect(must(columns(layout.value)[0]).params).toEqual({ surfaceShape: "abc:12" });
    expect(layoutHistory.value.past).toHaveLength(2);
    expect(prevCue()).toBe(true);
    expect(apps3(layout.value)).toEqual([CHECKIN_APP, NOTES_APP]);
    expect(cueSheet.value?.stops.map((s) => s.title)).toEqual(["Round: where is everyone?", "Vote on plan names", "Round: where is everyone?"]);
    expect(nextCue()).toBe(true);
    // After the last cue, Next closes the sheet.
    expect(nextCue()).toBe(true);
    expect(cueSheet.value?.live).toBeNull();
    const t = must(toasts.value.at(-1));
    expect(t.action).toBe("Put my desk back");
    act(() => { t.onAction?.(); });
    expect(apps3(layout.value)).toEqual([BROWSER]);
    expect(cueSheet.value?.before).toBeUndefined();
    expect(putDeskBack()).toBe(false);
  });

  it("hands a cue's card to the board on the desk when the board does not show it yet", () => {
    makeTwoCues();
    const s = must(cueSheet.value);
    cueBook.value = { ...cueBook.value, [ROOM.id]: { ...s, cues: s.cues.map((c, i) => (i === 1 ? { ...c, objects: [...c.objects, { kind: "card" as const, app: TEAMBOARD_APP, ref: "t_42", label: "Pricing copy" }] } : c)) } };
    goToCue(1);
    const board = must(layout.value.items.find((i) => i.appId === TEAMBOARD_APP));
    expect(board.params).toEqual({ task: "t_42", taskId: "t_42" });
    expect(apps3(layout.value)).toEqual([CANVAS_APP, TEAMBOARD_APP]);
  });

  it("the scrub shows an earlier cue's desk and brief, and never moves the live desk", () => {
    makeTwoCues();
    setCueBrief(must(cueSheet.value?.cues[0]).id, "Read the three check-ins. Read-only everywhere else.");
    nextCue();
    now = 2_000;
    nextCue();
    setCueBrief(must(cueSheet.value?.cues[0]).id, "A later brief");
    const live = layout.value;
    const history = layoutHistory.value;
    cueOpen.value = true;
    act(() => render(h("div", {}, h(CueSheetChip, { rail: false }), h(CueSheetMount, {})), root));
    const slider = must(document.querySelector<HTMLInputElement>("#cs-scrub"));
    expect(slider.max).toBe("1");
    act(() => { slider.value = "0"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(cueScrub.value).toBe(0);
    expect(layout.value).toBe(live);
    expect(layoutHistory.value).toBe(history);
    const replay = must(document.querySelector(".cs-detail[data-replay]"));
    expect(replay.textContent).toContain("Replay of cue 1");
    expect(replay.textContent).toContain("As briefed then: Read the three check-ins. Read-only everywhere else.");
    expect(replay.textContent).not.toContain("A later brief");
    // Next and Previous wait while a replay shows.
    expect(nextCue()).toBe(false);
    expect(document.querySelector(".cs-panel .cs-go")?.hasAttribute("disabled")).toBe(true);
    click(byText("Back to live"));
    expect(cueScrub.value).toBeNull();
    expect(document.querySelector(".cs-detail[data-replay]")).toBeNull();
    scrubTo(1); // the last stop is the live cue
    expect(cueScrub.value).toBeNull();
  });

  it("minutes point at their source, and opening one opens it beside what you have", () => {
    makeTwoCues();
    nextCue();
    nextCue();
    const c = must(cueSheet.value?.cues[1]);
    expect(writeMinute(c.id, "Gold leads the vote 4 to 2.", c.objects[0])).toBe(true);
    expect(writeMinute(c.id, "   ")).toBe(false);
    // The canvas on the desk already shows that sticky; open it from a desk that has no canvas.
    layout.value = round;
    cueOpen.value = true;
    cueScrub.value = null;
    act(() => render(h(CueSheetMount, {}), root));
    const row = must([...document.querySelectorAll<HTMLElement>(".cs-min .cs-src")].find((b) => b.textContent?.startsWith("Gold leads")));
    expect(row.textContent).toContain("from Canvas sticky");
    click(row);
    const canvas = must(layout.value.items.find((i) => i.appId === CANVAS_APP));
    expect(canvas.params).toEqual({ surfaceShape: "abc:12" });
    expect(apps3(layout.value)).toContain(CHECKIN_APP);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("lets the IME finish the title and minutes before Enter or Escape acts (%o)", (ime) => {
    makeTwoCues();
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    const type = (el: HTMLInputElement, text: string) => act(() => {
      el.focus();
      el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const key = (el: HTMLInputElement, name: string, init: KeyboardEventInit = {}) => act(() => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
    });

    const title = must(document.querySelector<HTMLInputElement>(".cs-field input"));
    type(title, "投票");
    key(title, "Enter", ime);
    expect(document.activeElement).toBe(title);
    expect(cueSheet.value?.cues[1].title).toBe("Vote on plan names");
    key(title, "Enter");
    expect(cueSheet.value?.cues[1].title).toBe("投票");

    const input = must(document.querySelector<HTMLInputElement>(".cs-compose input"));
    type(input, "金");
    key(input, "Enter", ime);
    key(input, "Escape", ime);
    expect(cueOpen.value).toBe(true);
    expect(cueSheet.value?.minutes).toEqual([]);
    key(input, "Enter");
    expect(cueSheet.value?.minutes.map((m) => m.text)).toEqual(["金"]);

    click(byText("Edit"));
    const edit = must(document.querySelector<HTMLInputElement>(".cs-edit input"));
    type(edit, "金色");
    key(edit, "Enter", ime);
    key(edit, "Escape", ime);
    expect(document.querySelector(".cs-edit input")).toBe(edit);
    expect(cueSheet.value?.minutes[0].text).toBe("金");
    key(edit, "Enter");
    expect(parseBook(localStorage.getItem(bookKey("")))[ROOM.id].minutes[0].text).toBe("金色");
    key(input, "Escape");
    expect(cueOpen.value).toBe(false);
  });

  it("hands the brief to the Agent only as a draft in its message box", () => {
    makeTwoCues();
    const c = must(cueSheet.value?.cues[1]);
    setCueBrief(c.id, "Tally votes as they arrive. Do not move or edit any sticky.");
    expect(handBrief(c.id)).toBe(true);
    const panel = must(layout.value.items.find((i) => i.appId === AGENT_APP));
    expect(panel.slot).toBe("sidebar-panel");
    const p = panel.params as { prompt: string; send: boolean; source: string };
    expect(p.send).toBe(false);
    expect(p.source).toBe("cuesheet");
    expect(p.prompt).toContain("Tally votes as they arrive.");
  });

  it("asks the Agent for minutes only on a press, in read mode with nothing changed, and keeps its lines as drafts", async () => {
    makeTwoCues();
    const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { text: "- Gold leads the vote 4 to 2. [1]\n- Six of six votes are in.", status: "done" } });
    setCueDepsForTest({ invoke, now: () => now, makeId: (() => { let n = 100; return () => `d${++n}`; })() });
    const c = must(cueSheet.value?.cues[1]);
    expect(invoke).not.toHaveBeenCalled();
    await act(async () => { await draftWithAgent(c.id); });
    expect(invoke).toHaveBeenCalledTimes(1);
    const req = must(invoke.mock.calls[0])[0] as { action: string; input: Record<string, unknown> };
    expect(req.action).toBe(AGENT_ASK);
    expect(req.input).toMatchObject({ mode: "read", interactionMode: "review", dryRun: true });
    expect(req.input.prompt).toContain("Only read. Do not create, change, send or post anything.");
    const s = must(cueSheet.value);
    expect(s.minutes).toEqual([]);
    expect(s.drafts.map((d) => [d.text, d.source?.ref ?? null])).toEqual([["Gold leads the vote 4 to 2.", "abc:12"], ["Six of six votes are in.", null]]);
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    expect(document.querySelector(".cs-drafts")?.textContent).toContain("Six of six votes are in.");
    const keep = [...document.querySelectorAll<HTMLElement>(".cs-drafts li")].map((li) => [...li.querySelectorAll("button")].find((b) => b.textContent === "Keep"));
    click(keep[0]);
    expect(must(cueSheet.value).minutes.map((m) => [m.text, m.agent])).toContainEqual(["Gold leads the vote 4 to 2.", true]);
  });

  it("says so when the Agent waits for approval, gives nothing, or is not installed, and keeps no minutes", async () => {
    makeTwoCues();
    const c = must(cueSheet.value?.cues[0]);
    setCueDepsForTest({ invoke: vi.fn().mockResolvedValue({ status: "pending" }), now: () => now });
    await act(async () => { await draftWithAgent(c.id); });
    expect(must(cueSheet.value).drafts).toEqual([]);
    setCueDepsForTest({ invoke: vi.fn().mockResolvedValue({ status: "ok", output: { text: "   " } }), now: () => now });
    await act(async () => { await draftWithAgent(c.id); });
    expect(must(cueSheet.value).drafts).toEqual([]);
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT_APP);
    const invoke = vi.fn();
    setCueDepsForTest({ invoke, now: () => now });
    expect(await draftWithAgent(c.id)).toBe(false);
    expect(handBrief(c.id)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("runs from the group in the sidebar and the palette", () => {
    makeTwoCues();
    act(() => render(h(CueSheetChip, { rail: false }), root));
    expect(liveWords(cueSheet.value)).toBe("Cue sheet, 2 cues");
    click(document.querySelector("[aria-label='Start at cue 1']"));
    expect(cueSheet.value?.live).toBe(0);
    expect(root.querySelector("[data-cuesheet-chip]")?.textContent).toContain("Cue 1/2");
    expect(CUESHEET_PALETTE_COMMANDS.find((x) => x.name === CUE_NEXT)?.available()).toBe(true);
    act(() => { expect(runCommand(CUE_NEXT)).toBe(true); });
    expect(cueSheet.value?.live).toBe(1);
    click(document.querySelector("[aria-label='Previous cue']"));
    expect(cueSheet.value?.live).toBe(0);
    click(root.querySelector("[data-cuesheet-chip]"));
    expect(cueOpen.value).toBe(true);
    expect(closeCueSheet()).toBe(true);
  });

  it("keeps each Room's sheet apart, and hides while Mini is locked", () => {
    makeTwoCues();
    const other: Room = { ...ROOM, id: "rm_other", name: "Other" };
    roomsState.value = { ...emptyRooms(), rooms: [ROOM, other] };
    currentRoomId.value = other.id;
    expect(cueSheet.value).toBeNull();
    currentRoomId.value = ROOM.id;
    expect(cueSheet.value?.cues).toHaveLength(2);
    protection.value = { state: "locked" } as never;
    expect(cueSheet.value).toBeNull();
    protection.value = null;
    expect(cueSheet.value?.cues).toHaveLength(2);
  });

  it("a scrub and a picked cue stay in the Room they were made in", () => {
    makeTwoCues();
    goToCue(0);
    goToCue(1);
    scrubTo(0);
    expect(cueScrub.value).toBe(0);
    const other: Room = { ...ROOM, id: "rm_other", name: "Other" };
    roomsState.value = { ...emptyRooms(), rooms: [ROOM, other] };
    currentRoomId.value = other.id;
    expect(cueScrub.value).toBeNull();
    layout.value = round;
    addCueFromDesk("Only cue");
    goToCue(0);
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    expect(document.querySelector(".cs-scrub")?.textContent).not.toContain("undefined");
    expect(document.querySelector("[data-replay]")).toBeNull();
  });

  it("says what the Agent came to under the cue it was asked for, and not under the others", async () => {
    makeTwoCues();
    const [first, second] = must(cueSheet.value).cues;
    setCueDepsForTest({ invoke: vi.fn().mockResolvedValue({ status: "pending" }), now: () => now });
    await act(async () => { await draftWithAgent(must(first).id); });
    expect(cueDraftNote.value).toEqual({ cue: must(first).id, text: "The Agent is waiting for your approval in Requests." });
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    click(byText("Vote on plan names") ?? [...document.querySelectorAll<HTMLElement>(".cs-cue button")].find((b) => b.textContent?.includes("Vote on plan names")));
    expect(must(second).id).not.toBe(must(first).id);
    expect(document.querySelector(".cs-panel")?.textContent).not.toContain("waiting for your approval");
  });

  it("says so once when the sheet cannot be saved on this device, and keeps it for this window", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    makeTwoCues();
    expect(cueSheet.value?.cues).toHaveLength(2);
    expect(toasts.value.filter((t) => /could not be saved on this device/.test(JSON.stringify(t)))).toHaveLength(1);
  });

  it.each(["expanded", "rail", "two chips", "pointer", "outside focus"] as const)("Close cue sheet focus from %s", (kind) => {
    makeTwoCues();
    act(() => render(h("div", {},
      kind === "two chips" && h(CueSheetChip, { rail: true }),
      h(CueSheetChip, { rail: kind === "rail" }), h(CueSheetMount, {}), h("input", { value: "Draft notes" }),
    ), root));
    const chip = must([...root.querySelectorAll<HTMLButtonElement>("[data-cuesheet-chip]")].at(-1));
    chip.focus();
    click(chip);
    const close = must(document.querySelector<HTMLButtonElement>(".cs-x"));
    const outside = must(root.querySelector<HTMLInputElement>("input"));
    const stored = localStorage.getItem(bookKey(""));
    (kind === "outside focus" ? outside : close).focus();
    act(() => { close.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: kind === "pointer" ? 1 : 0 })); });
    expect(cueOpen.value).toBe(false);
    expect(document.querySelector(".cs-panel")).toBeNull();
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(kind === "outside focus" ? outside : kind === "pointer" ? document.body : chip);
    expect(outside.value).toBe("Draft notes");
    expect(localStorage.getItem(bookKey(""))).toBe(stored);
    expect(layout.peek()).toBe(before);
  });

  it("the sheet opens empty with one way in, and closes on Escape", () => {
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    expect(document.querySelector(".cs-empty")?.textContent).toContain("Add a cue from this desk");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(cueOpen.value).toBe(false);
  });
});

describe("the cue sheet's own key", () => {
  beforeEach(() => { labCueSheet.value = true; resetAnnouncements(); });

  it("opens the sheet on the first press, then steps to the next cue on each press, then closes after the last", () => {
    makeTwoCues();
    expect(CUESHEET_PALETTE_COMMANDS.find((c) => c.name === CUE_GO)?.shortcut).toBe(CUE_SHORTCUT);
    runCommand(CUE_GO);
    expect(cueOpen.value).toBe(true);
    expect(layout.value).toBe(before); // opening moves nothing
    runCommand(CUE_GO);
    expect(cueSheet.value?.live).toBe(0);
    expect(apps3(layout.value)).toEqual([CHECKIN_APP, NOTES_APP]);
    runCommand(CUE_GO);
    expect(cueSheet.value?.live).toBe(1);
    expect(apps3(layout.value)).toEqual([CANVAS_APP, TEAMBOARD_APP]);
    runCommand(CUE_GO);
    expect(cueSheet.value?.live).toBeNull(); // after the last cue it closes, as Next cue does
    expect(layoutHistory.value.past.length).toBe(2); // each step one undo step
  });

  it("says a cue sheet needs a Room, and waits while a replay shows", async () => {
    currentRoomId.value = null;
    runCommand(CUE_GO);
    expect(cueOpen.value).toBe(false);
    await Promise.resolve(); // announcements are spoken on the next microtask
    expect(politeText.value).toContain("Enter a Room first");
    currentRoomId.value = ROOM.id;
    makeTwoCues();
    nextCue();
    now = 2_000;
    nextCue();
    cueOpen.value = true;
    scrubTo(0);
    runCommand(CUE_GO);
    expect(cueSheet.value?.live).toBe(1);
    await Promise.resolve();
    expect(politeText.value).toContain("Go back to live first");
  });

  it("does nothing with the lab off", () => {
    makeTwoCues();
    labCueSheet.value = false;
    runCommand(CUE_GO);
    expect(cueOpen.value).toBe(false);
    expect(layout.value).toBe(before);
  });
});

describe("looking ahead", () => {
  beforeEach(() => { labCueSheet.value = true; });

  it("shows which panes each cue would open, keep and park before you go to it, and the desk does not move", () => {
    makeTwoCues();
    const history = layoutHistory.value;
    cueOpen.value = true;
    act(() => render(h("div", {}, h(CueSheetChip, { rail: false }), h(CueSheetMount, {})), root));
    const slider = must(document.querySelector<HTMLInputElement>("#cs-ahead"));
    expect(slider.max).toBe("1");
    expect(slider.value).toBe("0"); // the cue Next goes to
    act(() => { slider.value = "1"; slider.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(cueAhead.value).toBe(1);
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
    expect(document.querySelector("#cs-ahead-v")?.textContent).toBe("Cue 2, Vote on plan names: Opens Canvas and Team board, parks Browser. Your desk did not move.");
    const panes = [...document.querySelectorAll<HTMLElement>(".cs-detail[data-ahead] .cs-panes li")].map((li) => [li.dataset.fate, li.querySelector("b")?.textContent]);
    expect(panes).toEqual([["opens", "Canvas"], ["opens", "Team board"], ["parks", "Browser"]]);
    // Go to it from there: the look ends and the desk is the cue's.
    click(byText("Go to this cue"));
    expect(cueSheet.value?.live).toBe(1);
    expect(cueAhead.value).toBeNull();
    expect(apps3(layout.value)).toEqual([CANVAS_APP, TEAMBOARD_APP]);
  });

  it("keeps keyboard focus in Look ahead after activating the preview footer's Done looking", () => {
    const forbidden = vi.fn(() => { throw new Error("Look ahead is a presentation-only fixture"); });
    const persist = vi.spyOn(localStorage, "setItem").mockImplementation(forbidden);
    const remove = vi.spyOn(localStorage, "removeItem").mockImplementation(forbidden);
    vi.mocked(fetch).mockImplementation(forbidden);
    setCueDepsForTest({ invoke: forbidden });
    // Seed a single fictional cue, without creating or saving anything through the app.
    const book = {
      [ROOM.id]: {
        title: ROOM.name, cues: [{ id: "fixture-preview", title: "Preview only", desk: ROOM.layout, objects: [], brief: "" }],
        live: null, stops: [], minutes: [], drafts: [], updatedAt: 1,
      },
    };
    cueBook.value = book;
    const history = layoutHistory.value;
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    const sheet = must(document.querySelector(".cs-panel"));
    const slider = must(sheet.querySelector<HTMLInputElement>("#cs-ahead"));
    const show = must(byText("Show cue 1"));
    click(show);
    expect(cueAhead.value).toBe(0);
    expect(sheet.querySelector("#cs-ahead-v")?.textContent).toContain("Preview only");
    expect(sheet.querySelector("#cs-ahead-v")?.textContent).toContain("Your desk did not move.");
    const preview = must(sheet.querySelector(".cs-detail[data-ahead]"));
    const done = must([...preview.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Done looking"));

    act(() => { done.focus(); });
    expect(document.activeElement).toBe(done);
    click(done); // Activate the focused native button; do not assume Happy DOM synthesizes Enter's default click.
    expect(cueAhead.value).toBeNull();
    expect(cueOpen.value).toBe(true);
    expect(document.querySelector(".cs-panel")).toBe(sheet);
    expect(done.isConnected).toBe(false);
    expect(sheet.querySelector(".cs-detail[data-ahead]")).toBeNull();
    expect(sheet.querySelector("#cs-ahead")).toBe(slider);
    const showAgain = must(byText("Show cue 1"));
    expect(sheet.contains(showAgain)).toBe(true);
    expect(cueBook.value).toBe(book);
    expect(cueSheet.value?.live).toBeNull();
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
    expect(sheet.querySelector("iframe, img[src]")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(forbidden).not.toHaveBeenCalled();
    expect([slider, showAgain]).toContain(document.activeElement);
  });

  it.each(["show", "done"] as const)("keeps the focused Look ahead control when activating %s inline", (method) => {
    const forbidden = vi.fn(() => { throw new Error("Look ahead is a presentation-only fixture"); });
    vi.spyOn(localStorage, "setItem").mockImplementation(forbidden);
    vi.spyOn(localStorage, "removeItem").mockImplementation(forbidden);
    vi.mocked(fetch).mockImplementation(forbidden);
    setCueDepsForTest({ invoke: forbidden });
    const book = {
      [ROOM.id]: {
        title: ROOM.name, cues: [{ id: "fixture-preview", title: "Preview only", desk: ROOM.layout, objects: [], brief: "" }],
        live: null, stops: [], minutes: [], drafts: [], updatedAt: 1,
      },
    };
    cueBook.value = book;
    const history = layoutHistory.value;
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    if (method === "done") act(() => { lookAhead(0); });
    const sheet = must(document.querySelector(".cs-panel"));
    const toggle = must(sheet.querySelector<HTMLButtonElement>(".cs-ahead .cs-row button"));
    expect(toggle.textContent?.trim()).toBe(method === "show" ? "Show cue 1" : "Done looking");
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    click(toggle);

    expect(cueAhead.value).toBe(method === "show" ? 0 : null);
    expect(document.querySelector(".cs-panel")).toBe(sheet);
    expect(cueOpen.value).toBe(true);
    expect(cueBook.value).toBe(book);
    expect(cueSheet.value?.live).toBeNull();
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
    expect(forbidden).not.toHaveBeenCalled();
    expect(sheet.querySelector(".cs-ahead .cs-row button")?.textContent?.trim()).toBe(method === "show" ? "Done looking" : "Show cue 1");
    expect(toggle.isConnected).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it.each(["Close button", "Escape", "outside pointer"] as const)("dismisses via %s without ending the live cue", (method) => {
    const forbidden = vi.fn(() => { throw new Error("Dismissing the panel must not change the cue"); });
    const persist = vi.spyOn(localStorage, "setItem").mockImplementation(forbidden);
    const remove = vi.spyOn(localStorage, "removeItem").mockImplementation(forbidden);
    vi.mocked(fetch).mockImplementation(forbidden);
    setCueDepsForTest({ invoke: forbidden });
    const book = {
      [ROOM.id]: {
        title: ROOM.name, cues: [{ id: "fixture-live", title: "Live cue", desk: ROOM.layout, objects: [], brief: "" }],
        live: 0, stops: [], minutes: [], drafts: [], updatedAt: 1,
      },
    };
    cueBook.value = book;
    const history = layoutHistory.value;
    cueOpen.value = true;
    act(() => render(h("div", {}, h(CueSheetChip, { rail: false }), h(CueSheetMount, {}), h("button", { id: "outside-cue" }, "Outside")), root));
    const chip = must(root.querySelector<HTMLButtonElement>("[data-cuesheet-chip]"));
    const close = must(document.querySelector<HTMLButtonElement>(".cs-panel .cs-x"));
    const outside = must(root.querySelector<HTMLButtonElement>("#outside-cue"));
    const expected = method === "outside pointer" ? outside : chip;

    if (method === "outside pointer") {
      outside.focus();
      expect(document.activeElement).toBe(outside);
      act(() => { outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    } else {
      close.focus();
      expect(document.activeElement).toBe(close);
      if (method === "Close button") click(close);
      else act(() => { close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    }
    expect(cueOpen.value).toBe(false);
    expect(document.querySelector(".cs-panel")).toBeNull();
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(cueBook.value).toBe(book);
    expect(cueSheet.value?.live).toBe(0);
    expect(layout.value).toBe(before);
    expect(layoutHistory.value).toBe(history);
    expect(persist).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(forbidden).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(expected);
  });

  it("says what stays and what is not installed, and a replay or Done looking ends it", () => {
    makeTwoCues();
    layout.value = { mode: 1, items: [{ id: "n9", appId: NOTES_APP, viewId: "main", slot: "pane" }] };
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== CHECKIN_APP);
    expect(previewCue(0)).toEqual({ panes: [{ where: 0, appId: CHECKIN_APP, name: CHECKIN_APP.split(".").pop(), fate: "missing" }, { where: 1, appId: NOTES_APP, name: "Notes", fate: "stays" }], parks: [] });
    cueOpen.value = true;
    act(() => render(h(CueSheetMount, {}), root));
    click(byText("Show cue 1"));
    expect(cueAhead.value).toBe(0);
    expect(document.querySelector("#cs-ahead-v")?.textContent).toBe("Cue 1, Round: where is everyone?: Keeps Notes. Not installed here: checkin. Your desk did not move.");
    click(must(document.querySelectorAll<HTMLButtonElement>(".cs-detail[data-ahead] .cs-quiet")[0]));
    expect(cueAhead.value).toBeNull();
    lookAhead(1);
    expect(cueAhead.value).toBe(1);
    nextCue();
    now = 2_000;
    nextCue();
    lookAhead(0);
    scrubTo(0);
    expect(cueScrub.value).toBe(0);
    expect(cueAhead.value).toBeNull(); // a replay and a look ahead are never both on
  });
});
