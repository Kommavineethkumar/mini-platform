// @vitest-environment happy-dom
// The stream's memory in a real DOM. Echoes: a companion's reply links to the earlier entries it points back at, in their own
// words, with the ids taken out of its text; the earlier entry says it came up again; either jumps to the other (shown, marked
// and focused, with All shown when the list hides it). Come back to it: the clock beside an entry sends it forward; while it
// waits the entry says when; when its time comes it is back by the box with Mark done, Later again and Go to entry; a
// companion's suggested time is one button the person may press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPLIES_KEY, STREAM_TOPIC, type StreamReply } from "../src/core/stream/companions";
import { timeLabel } from "../src/core/stream/days";
import { LATER_KEY, whenLabel, type Later } from "../src/core/stream/later";
import type { Conversation } from "../src/core/types";
import { StreamWithCompanions, type StreamCompanionsMini } from "../src/ui/stream/Companions";

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
const NOTES = [
  { id: "n_1", text: "Plan the launch for Friday #work", pinned: false, createdAt: at(8, 9), updatedAt: at(8, 9) },
  { id: "n_2", text: "Lunch with Sam", pinned: false, createdAt: at(9, 10), updatedAt: at(9, 10) },
  { id: "n_3", text: "Taking Friday off", pinned: false, createdAt: at(9, 11), updatedAt: at(9, 11) },
];
const scout: Conversation = {
  id: "bot_scout", title: "Scout", createdAt: at(8, 8), updatedAt: at(8, 8), items: [], history: [], bot: true, titleSet: true, botMode: "read",
  botTriggers: [{ id: "stream-entry", kind: "event", label: "New Stream entry", enabled: true, eventTopic: STREAM_TOPIC }],
};
const reply = (patch: Partial<StreamReply> = {}): StreamReply => ({ noteId: "n_3", botId: "bot_scout", botName: "Scout", summary: "This clashes with your launch plan [[n_1]]", text: "You planned the launch for Friday (n_1). Also see [[n_9]].", at: at(9, 12), runId: "run_1", ...patch });

function stub(o: { replies?: StreamReply[]; later?: Later[] } = {}) {
  const kv = new Map<string, unknown>();
  kv.set("conversations", [{ id: scout.id, title: scout.title, updatedAt: scout.updatedAt, bot: true }]);
  kv.set(`conv:${scout.id}`, scout);
  if (o.replies) kv.set(REPLIES_KEY, o.replies);
  if (o.later) kv.set(LATER_KEY, o.later);
  const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const mini = {
    settings: { labsStream: true },
    context: { workspace: "ws1" },
    on: () => () => {},
    invoke: vi.fn(async (action: string) => {
      if (action === "notes.list.v1") return { status: "ok", output: { notes: NOTES }, invocation: "i" };
      return { status: "ok", output: {}, invocation: "i" };
    }),
    request: vi.fn(async () => ({ status: "pending" })),
    kv: {
      get: async (k: string) => copy(kv.get(k)),
      set: async (k: string, v: unknown) => void kv.set(k, copy(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    cap: vi.fn(async (cap: string, op: string, args: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      throw Object.assign(new Error("no"), { code: "not_found" });
    }),
  } as unknown as StreamCompanionsMini;
  return { mini, kv };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) { for (let j = 0; j < 10; j++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } });
const NOW = at(9, 15);
const now = () => NOW;
function need<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing element");
  return v;
}
const entry = (id: string) => need(root.querySelector<HTMLElement>(`#st-e-${id}`));
const button = (scope: ParentNode, text: string) => need([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text));
async function open(replies?: StreamReply[], later?: Later[]) {
  const s = stub({ replies, later });
  await act(() => { render(<StreamWithCompanions mini={s.mini} now={now} />, root); });
  await settle();
  return s;
}

describe("echoes", () => {
  it("links a reply to the earlier entry it points back at, in that entry's own words, and takes the ids out of the text", async () => {
    await open([reply()]);
    const r = need(entry("n_3").querySelector(".st-reply"));
    expect(r.querySelector(".st-reply-summary")?.textContent).toBe("This clashes with your launch plan");
    expect(r.querySelector(".st-reply-text")?.textContent).toBe("You planned the launch for Friday. Also see.");
    const echoes = [...r.querySelectorAll<HTMLButtonElement>(".st-echo")];
    // n_9 is not in the stream: nothing is drawn for it
    expect(echoes).toHaveLength(1);
    const echo = need(echoes[0]);
    expect(echo.querySelector(".st-echo-text")?.textContent).toBe("Plan the launch for Friday #work");
    expect(echo.querySelector(".st-echo-when")?.textContent).toBe(`yesterday at ${timeLabel(at(8, 9))}`);
    expect(r.querySelector("ul.st-echoes")?.getAttribute("aria-label")).toBe("Points back to 1 earlier entry");
  });

  it("says under the earlier entry that it came up again, and each jumps to the other", async () => {
    await open([reply()]);
    const back = need(entry("n_1").querySelector(".st-backlink"));
    expect(back.textContent).toContain(`Scout brought this up again under what you wrote today at ${timeLabel(at(9, 11))}.`);
    await act(() => { need(root.querySelector<HTMLButtonElement>(".st-echo")).click(); });
    expect(entry("n_1").dataset.flash).toBe("true");
    expect(document.activeElement).toBe(entry("n_1"));
    await act(() => { button(back, "Go there").click(); });
    expect(entry("n_3").dataset.flash).toBe("true");
    expect(entry("n_1").dataset.flash).toBeUndefined();
    expect(document.activeElement).toBe(entry("n_3"));
  });

  it("shows All when the entry jumped to is not in the list shown", async () => {
    await open([reply()]);
    await act(() => { need(root.querySelector<HTMLButtonElement>("button[aria-label='#work, 1 entry']")).click(); });
    expect(root.querySelector("#st-e-n_3")).toBeNull();
    await act(() => { button(entry("n_1"), "Go there").click(); });
    await settle();
    expect(entry("n_3").dataset.flash).toBe("true");
    expect(root.querySelector("button[aria-label='All, 3 entries']")?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("come back to it", () => {
  it("sends an entry forward from the clock beside it, says when it comes back, and takes it back", async () => {
    const { kv } = await open();
    const clock = button(entry("n_2"), "Come back to this");
    expect(clock.getAttribute("aria-haspopup")).toBe("menu");
    await act(() => { clock.click(); });
    const menu = need(document.querySelector<HTMLElement>("[role='menu']"));
    expect([...menu.querySelectorAll("[role='menuitem'] .t")].map((n) => n.firstChild?.textContent)).toEqual(["Later today", "Tomorrow morning", "Next week", "In a month"]);
    await act(() => { need([...menu.querySelectorAll<HTMLButtonElement>("[role='menuitem']")].find((b) => b.textContent?.startsWith("Tomorrow morning"))).click(); });
    await settle();
    expect(kv.get(LATER_KEY)).toEqual([{ noteId: "n_2", at: at(10, 9), setAt: NOW }]);
    expect(entry("n_2").querySelector(".st-later-line")?.textContent).toContain(`Comes back ${whenLabel(at(10, 9), NOW)}.`);
    expect(entry("n_2").querySelector(".st-later-btn button")?.getAttribute("aria-pressed")).toBe("true");
    await act(() => { button(need(entry("n_2").querySelector(".st-later-line")), "Don't bring it back").click(); });
    await settle();
    expect(kv.get(LATER_KEY)).toEqual([]);
    expect(entry("n_2").querySelector(".st-later-line")).toBeNull();
  });

  it("brings an entry back by the box when its time comes, with Mark done, Later again and Go to entry", async () => {
    const { kv } = await open(undefined, [{ noteId: "n_1", at: at(9, 14), setAt: 1, by: { botId: "bot_scout", botName: "Scout" } }, { noteId: "n_gone", at: at(9, 13), setAt: 1 }]);
    const back = need(root.querySelector<HTMLElement>("section.st-back"));
    // after the last day, by the box
    expect(back.previousElementSibling?.classList.contains("st-days")).toBe(true);
    expect(back.querySelector("h2")?.textContent).toBe("Back for you");
    const cards = [...back.querySelectorAll(".st-back-card")];
    // a note that went is not brought back
    expect(cards).toHaveLength(1);
    const card = need(cards[0]);
    expect(card.querySelector(".st-back-text")?.textContent).toBe("Plan the launch for Friday #work");
    expect(card.querySelector(".st-back-meta")?.textContent).toBe(`You wrote this yesterday at ${timeLabel(at(8, 9))}. Scout suggested coming back to it.`);
    // it is due, so its own entry no longer says it is coming back
    expect(entry("n_1").querySelector(".st-later-line")).toBeNull();
    await act(() => { button(card, "Go to entry").click(); });
    expect(entry("n_1").dataset.flash).toBe("true");
    await act(() => { button(card, "Later again").click(); });
    await act(() => { need([...document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")].find((b) => b.textContent?.startsWith("Next week"))).click(); });
    await settle();
    expect((kv.get(LATER_KEY) as Later[]).find((l) => l.noteId === "n_1")).toEqual({ noteId: "n_1", at: at(14, 9), setAt: NOW, by: { botId: "bot_scout", botName: "Scout" } });
    expect(root.querySelector("section.st-back")).toBeNull();
  });

  it("marks an entry that is back as done", async () => {
    const { kv } = await open(undefined, [{ noteId: "n_1", at: at(9, 14), setAt: 1 }]);
    await act(() => { button(need(root.querySelector("section.st-back")), "Mark done").click(); });
    await settle();
    expect(kv.get(LATER_KEY)).toEqual([]);
    expect(root.querySelector("section.st-back")).toBeNull();
  });

  it("offers a companion's suggested time as one button, kept with who suggested it", async () => {
    const { kv } = await open([reply({ noteId: "n_2", summary: "Sam may move it", text: "", followUpAt: at(10, 9) })]);
    const s = need(entry("n_2").querySelector(".st-suggest"));
    expect(s.textContent).toContain(`Scout suggests coming back to this ${whenLabel(at(10, 9), NOW)}.`);
    await act(() => { button(s, "Bring it back then").click(); });
    await settle();
    expect(kv.get(LATER_KEY)).toEqual([{ noteId: "n_2", at: at(10, 9), setAt: NOW, by: { botId: "bot_scout", botName: "Scout" } }]);
    expect(entry("n_2").querySelector(".st-suggest")).toBeNull();
    expect(entry("n_2").querySelector(".st-later-line")?.textContent).toContain(", as Scout suggested.");
  });

  it("does not offer a suggested time that has passed", async () => {
    await open([reply({ noteId: "n_2", summary: "Sam may move it", text: "", followUpAt: at(9, 14) })]);
    expect(entry("n_2").querySelector(".st-suggest")).toBeNull();
  });

  it.each(["saved", "refused"] as const)("keeps Back for you current after Go to entry and Mark done (%s)", async (outcome) => {
    const { mini, kv } = stub({ later: [{ noteId: "n_1", at: at(9, 14), setAt: 1 }, { noteId: "n_2", at: at(9, 14), setAt: 2 }] });
    kv.delete("conversations"); // no companion to wake; all actions and storage below are synthetic
    let holdNext = false;
    let staleStarted = false;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const read = mini.kv.get;
    const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(async (key, workspace) => {
      const snapshot = await read(key, workspace);
      if (key === LATER_KEY && holdNext) {
        holdNext = false;
        staleStarted = true;
        await held;
      }
      return snapshot;
    });
    const polls = new Map<number, () => void>();
    mini.activeInterval = (tick, ms) => {
      polls.set(ms, tick);
      return () => { polls.delete(ms); };
    };
    const cards = () => [...root.querySelectorAll(".st-back-text")].map((e) => e.textContent);
    const forA = () => need([...root.querySelectorAll<HTMLElement>(".st-back-card")].find((c) => c.textContent?.includes("Plan the launch")));
    try {
      await act(() => { render(<StreamWithCompanions mini={mini} now={now} slowMs={5777} />, root); });
      await settle();
      expect(cards()).toEqual(["Plan the launch for Friday #work", "Lunch with Sam"]);
      holdNext = true;
      await act(() => { need(polls.get(5777))(); });
      await vi.waitFor(() => expect(staleStarted).toBe(true));

      const back = forA();
      await act(() => { button(back, "Go to entry").click(); });
      const target = entry("n_1");
      expect(document.activeElement).toBe(target);
      expect(target.dataset.flash).toBe("true");
      const writes = vi.mocked(mini.cap);
      const before = writes.mock.calls.length;
      if (outcome === "refused") writes.mockRejectedValueOnce(Object.assign(new Error("Fixture storage refused the save"), { code: "forbidden" }));
      await act(() => { button(back, "Mark done").click(); });
      await settle();
      const expectLater = outcome === "saved"
        ? [{ noteId: "n_2", at: at(9, 14), setAt: 2 }]
        : [{ noteId: "n_1", at: at(9, 14), setAt: 1 }, { noteId: "n_2", at: at(9, 14), setAt: 2 }];
      const expectCards = outcome === "saved" ? ["Lunch with Sam"] : ["Plan the launch for Friday #work", "Lunch with Sam"];
      expect(cards()).toEqual(expectCards);
      expect(kv.get(LATER_KEY)).toEqual(expectLater);
      expect(writes.mock.calls.slice(before).map(([, op]) => op)).toEqual(["compareExchange"]);

      await act(async () => { release(); await held; });
      await settle();
      expect(cards()).toEqual(expectCards);
      expect(writes.mock.calls.slice(before).map(([, op]) => op)).toEqual(["compareExchange"]);
      expect(entry("n_1")).toBe(target);
      expect(document.activeElement).toBe(target);
      expect(kv.get(LATER_KEY)).toEqual(expectLater);
      expect(vi.mocked(mini.invoke).mock.calls.map(([action]) => action).filter((action) => action.startsWith("notes."))).toEqual(["notes.list.v1"]);

      // A fresh poll still trusts a different, legitimately returned reminder.
      kv.set(LATER_KEY, [{ noteId: "n_3", at: at(9, 13), setAt: 3 }]);
      await act(() => { need(polls.get(5777))(); });
      await vi.waitFor(() => expect(cards()).toEqual(["Taking Friday off"]));
      expect(document.activeElement).toBe(target);
    } finally {
      release();
      await held;
      readSpy.mockRestore();
    }
  });
});
