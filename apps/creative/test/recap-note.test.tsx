// @vitest-environment happy-dom
// "Make a note" (recapNote.ts): the recap, opened in Notes' own "Save to Notes" sheet. The Markdown says what the session came to
// first, has every card once, and gives away neither a name nor a hidden vote; Notes' own reader takes it as it is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ room: undefined as unknown, openView: vi.fn(), apps: [] as unknown, listeners: new Set<() => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "k" }, capabilities: { isPersonal: false } }), onScope: () => () => {}, room: async () => fx.room },
    activeInterval: () => () => {}, settings: {}, on: () => () => {},
    request: async () => fx.apps,
    kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { stampKinSource } from "@mini/types";
import { captureModes, createInput, defaultMode, parseCapture } from "../../notes/src/capture/capture";
import { boardOf, veil, type Kind } from "../src/model";
import { NOTE_CUT, NOTE_TEXT_MAX, toNotes } from "../src/recapNote";
import { outlineText } from "../src/recapOrder";
import { Session } from "../src/Session";

const by = { id: "u-asha", name: "Asha" }, priya = { id: "u-priya", name: "Priya" };
type Row = { id: string; value: unknown };
const card = (id: string, lane: string, text: string, at: number, label?: string): Row => ({ id, value: { t: "card", text, lane, by: at % 2 ? by : priya, at, ...(label ? { label } : {}) } });
const vote = (on: string, who = by): Row => ({ id: `v:${on}:${who.id}`, value: { t: "vote", card: on, by: who, at: 99 } });
const boardFrom = (rows: Row[], kind: Kind) => boardOf(rows as Parameters<typeof boardOf>[0], kind, by.id);
const BRAINSTORM = [
  card("c1", "ideas", "Hack\n week", 1, "idea"), card("c2", "ideas", "Customer day", 2), card("c3", "decided", "Go in May", 3),
  card("c4", "decided", "Book the venue", 4, "action"), vote("c2"), vote("c2", priya), vote("c4"),
];

describe("the note", () => {
  it("says what was decided first, then the actions as a checklist, then the other lanes, each card once", () => {
    expect(outlineText("brainstorm", boardFrom(BRAINSTORM, "brainstorm"), false, "24 December 2026")).toBe([
      "Brainstorm · 24 December 2026 · 4 cards · 3 votes", "",
      "## Decided", "", "- Go in May", "",
      "## Actions", "", "- [ ] Book the venue (Decided, 1 vote)", "",
      "## Ideas", "", "- Customer day (2 votes)", "- Idea: Hack week", "",
    ].join("\n"));
  });

  it("is a meeting's Actions lane as the checklist, whatever its cards are labelled; done work is not to do", () => {
    const meeting = outlineText("meeting", boardFrom([card("m1", "actions", "Send the notes", 1), card("m2", "notes", "Budget is tight", 2, "risk"), card("m3", "actions", "Who pays?", 3, "question")], "meeting"), false, "today");
    expect(meeting).toContain("today · 3 cards\n\n## Actions\n\n- [ ] Send the notes\n- [ ] Question: Who pays?\n\n## Notes\n\n- Risk: Budget is tight\n");
    expect(outlineText("build", boardFrom([card("b1", "done", "Sign in page", 1, "action")], "build"), false, "")).toBe("Build session · 1 card\n\n## Done\n\n- Action: Sign in page\n");
  });

  it("while the votes are hidden, has no count, and no order made from them", () => {
    const note = outlineText("brainstorm", veil(boardFrom(BRAINSTORM, "brainstorm")), true, "");
    expect(note).toContain("Brainstorm · 4 cards · Votes hidden");
    expect(note).toContain("- Idea: Hack week\n- Customer day\n");
    expect(note).not.toMatch(/\d votes?/);
  });

  it("keeps what people answered under the card they answered", () => {
    const answers = (id: string) => (id === "c2" ? ["Ben: Yes, both sizes"] : id === "c4" ? ["Priya: The old mill"] : []);
    const note = outlineText("brainstorm", boardFrom(BRAINSTORM, "brainstorm"), false, "", { answers });
    expect(note).toContain("- [ ] Book the venue (Decided, 1 vote)\n  - Priya: The old mill\n");
    expect(note).toContain("- Customer day (2 votes)\n  - Ben: Yes, both sizes\n- Idea: Hack week\n");
  });

  it("is cut at the end of a row when it is more than Notes reads, and says so", () => {
    const rows = Array.from({ length: 300 }, (_, i) => card(`x${i}`, "ideas", `${i} ${"word ".repeat(98)}`, i + 1));
    const { capture } = toNotes({ session: "s1", title: "Big" }, outlineText("brainstorm", boardFrom(rows, "brainstorm"), false, ""));
    expect(capture.text.length).toBeLessThanOrEqual(NOTE_TEXT_MAX);
    expect(capture.text.length).toBeGreaterThan(NOTE_TEXT_MAX - 700);
    expect(capture.text.endsWith(`word\n\n${NOTE_CUT}\n`)).toBe(true);
    expect(capture.textCut).toBe(true);
  });
});

describe("what Notes makes of it", () => {
  it("shows the whole recap to save, under the session's title, with a link back to the session", () => {
    const text = outlineText("brainstorm", boardFrom(BRAINSTORM, "brainstorm"), false, "today");
    const got = parseCapture(stampKinSource(toNotes({ session: "s-offsite", title: "Offsite ideas" }, text), "dev.mini.creative"));
    if (!got) throw new Error("Notes read nothing");
    expect(captureModes(got)).toEqual(["page"]);
    expect(createInput(got, defaultMode(got), "")).toEqual({
      text: `Offsite ideas\n\n${text.trim()}`, kind: "note", sourceTitle: "Offsite ideas", app: "Creative", aboutChat: { id: "s-offsite", appId: "dev.mini.creative" },
    });
  });
});

function fakeRoom(entries: Row[], readOnly = false) {
  let rows = entries;
  return {
    scope: { kind: "workspace", key: "k", label: { workspace: "k" }, self: by, capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly, isPersonal: false } }, status: "live", readOnly,
    capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly },
    entries: () => rows, arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") fx.listeners.add(fn); return () => fx.listeners.delete(fn); },
    get: (id: string) => rows.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
    // What someone else in the room wrote.
    arrive: (row: Row) => { rows = [...rows, row]; for (const fn of fx.listeners) fn(); },
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.openView.mockReset(); fx.listeners.clear(); fx.apps = [{ id: "dev.mini.notes", enabled: true }];
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
async function open(rows: Row[], readOnly = false) {
  const room = fakeRoom(rows, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  await act(async () => { root.querySelector<HTMLElement>(".recap-toggle")?.click(); });
  return room;
}
const makeNote = async () => {
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")].find((x) => x.textContent?.trim() === "Send or save")?.click(); });
  const b = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.trim() === "Make a note");
  expect(b).toBeTruthy();
  await act(async () => { b?.click(); });
  await flush();
};
const sent = () => fx.openView.mock.calls.at(-1)?.[0];

describe("Make a note", () => {
  it("opens Notes' sheet from the recap with the session as it is now, a teammate's last card included, and no names", async () => {
    const room = await open(BRAINSTORM);
    await act(async () => { room.arrive(card("c9", "decided", "Priya's team hosts", 10)); });
    await makeNote();
    const o = sent();
    expect({ ...o, params: undefined }).toEqual({ app: "dev.mini.notes", view: "capture", slot: "pane", params: undefined });
    expect(Object.keys(o.params)).toEqual(["capture", "kinFrom"]);
    expect(o.params.kinFrom).toBe("s-offsite");
    expect(Object.keys(o.params.capture)).toEqual(["title", "text", "app", "prefer"]);
    expect(o.params.capture.text).toContain("## Decided\n\n- Go in May\n- Priya's team hosts\n");
    expect(JSON.stringify(o)).not.toMatch(/Asha|u-asha|u-priya/);
  });

  it("works for someone who can only look, keeps hidden votes hidden, and writes nothing in the session", async () => {
    const room = await open([...BRAINSTORM, { id: "rules", value: { t: "rules", votes: 0, hidden: true, by, at: 6 } }], true);
    await makeNote();
    expect(sent().params.capture.text).toContain("Votes hidden");
    expect(sent().params.capture.text).not.toMatch(/\d votes?/);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("says so in words when Notes is not installed, and opens nothing", async () => {
    fx.apps = [];
    await open(BRAINSTORM);
    await makeNote();
    expect(fx.openView).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")?.textContent).toContain("Notes is not installed here. Install it from the Library, then try again.");
  });
});
