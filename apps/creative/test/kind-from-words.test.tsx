// @vitest-environment happy-dom
// The title of a new session picks its kind (kindFromWords.ts), in sight and changeable, and a row says what a session came to (result.ts resultOf).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home, KIND_EXAMPLES, KIND_KEY } from "../src/Home";
import { kindFromWords } from "../src/kindFromWords";
import { KINDS, type Card, type Entry, type Item, type Kind, type SessionInfo } from "../src/model";
import { resultOf, saidOf } from "../src/result";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

describe("kindFromWords", () => {
  it("knows the words people name sessions with", () => {
    const said: Record<string, Kind | null> = {
      "Retro, week 52": "review", "Design review": "review", "Weekly review": "review", "Feedback on the sign-in page": "review",
      "Decide on a venue": "brainstorm", "Offsite ideas": "brainstorm", "Which logo": "brainstorm", "Pick a name": "brainstorm",
      "Hack day": "build", "Ship the release": "build", "Sprint 14": "build",
      "Weekly sync": "meeting", "1:1 with Sam": "meeting", "Standup": "meeting", "Kick-off": "meeting",
      "Offsite in Lisbon": null, "": null, "   ": null, "Marketing": null, "Previews": null, "Callum's plan": null, "Repair café": null,
    };
    expect(Object.fromEntries(Object.keys(said).map((t) => [t, kindFromWords(t)]))).toEqual(said);
  });
  it("goes by the word that comes first, and by a meeting's general words last", () => {
    expect(kindFromWords("Review the ideas")).toBe("review");
    expect(kindFromWords("Ideas to review")).toBe("brainstorm");
    expect(kindFromWords("Weekly demo")).toBe("review");
  });
  it("picks the kind of every example an empty list shows", () => {
    for (const k of KINDS) for (const e of KIND_EXAMPLES[k].split(", ")) expect([e, kindFromWords(e)]).toEqual([e, k]);
  });
});

describe("resultOf", () => {
  const by = { id: "u1", name: "Rico" };
  const card = (id: string, lane: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane, by, at: 1, ...o } });
  it("says what each kind came to, and no more than two things", () => {
    expect(resultOf([card("a", "decided"), card("b", "decided", { label: "action" }), card("c", "ideas", { label: "action" })], "brainstorm", "u1")).toBe("2 decided, 1 action");
    expect(resultOf([card("a", "actions"), card("b", "notes", { label: "action" }), card("c", "agenda")], "meeting", "u1")).toBe("2 actions");
    expect(resultOf([card("a", "done"), card("b", "doing"), card("c", "todo")], "build", "u1")).toBe("1 done, 1 being built");
    expect(resultOf([card("a", "change"), card("b", "good"), card("q", "question"), card("r", "question")], "review", "u1")).toBe("1 to change, 2 questions");
  });
  it("counts the cards when it came to nothing yet, and says nothing of an empty board", () => {
    expect(resultOf([card("a", "ideas")], "brainstorm", "u1")).toBe("1 card");
    expect(resultOf([], "brainstorm", "u1")).toBeNull();
  });
  it("names what a brainstorm decided on the list, the most voted first, and says the other kinds as before", () => {
    const vote = (of: string): Entry<Item> => ({ id: `v-${of}`, value: { t: "vote", card: of, by, at: 1 } });
    const names = [card("Rise", "decided"), card("Warm\n Oven", "decided"), card("Ask Sam", "ideas", { label: "action" })];
    expect(saidOf([names[0]!], "brainstorm", "u1")).toBe("Decided: Rise");
    expect(saidOf([...names, vote("Warm\n Oven")], "brainstorm", "u1")).toBe("Decided: Warm Oven and 1 more · 1 action");
    expect(saidOf([card("a", "ideas")], "brainstorm", "u1")).toBe("1 card");
    expect(saidOf([card("a", "actions")], "meeting", "u1")).toBe("1 action");
    expect(saidOf([], "brainstorm", "u1")).toBeNull();
  });
});

describe("a new session's title", () => {
  let root: HTMLDivElement;
  const update = vi.fn(async (..._a: unknown[]) => {});
  beforeEach(() => { localStorage.clear(); update.mockClear(); root = document.body.appendChild(document.createElement("div")); });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); });
  const show = (empty = false) => {
    const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
    const entries = empty ? [] : [{ id: "s1", value: { title: "Planning", kind: "meeting", by: { id: "me", name: "Me" }, at: 1 } }];
    return act(() => render(<Home room={room} state={{ entries, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>} error={null} now={Date.now()} onOpen={() => {}} />, root));
  };
  const type = (words: string) => act(() => { const i = root.querySelector("form.new input") as HTMLInputElement; i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); });
  const chosen = () => root.querySelector<HTMLElement>('form.new [aria-checked="true"]')?.dataset.kind;
  const pick = (k: Kind) => act(() => { root.querySelector<HTMLButtonElement>(`form.new [data-kind="${k}"]`)?.click(); });
  const submit = () => act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  it("moves the kind as it is typed, goes back when the words go, and remembers nothing the person did not choose", async () => {
    localStorage.setItem(KIND_KEY, "build");
    await show();
    await type("Retro");
    expect(chosen()).toBe("review");
    await type("Ret");
    expect(chosen()).toBe("build");
    await type("Retro");
    await submit();
    expect(update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: "Retro", kind: "review" }));
    expect(localStorage.getItem(KIND_KEY)).toBe("build");
    expect(chosen()).toBe("build");
  });
  it("never moves a kind the person chose", async () => {
    await show();
    await type("Retro");
    await pick("meeting");
    await type("Retro and ideas");
    expect(chosen()).toBe("meeting");
    await type("");
    await type("Hack day");
    expect(chosen()).toBe("build");
  });
  it("shows the kind on an empty list once there is a title", async () => {
    await show(true);
    expect(chosen()).toBeUndefined();
    await type("Weekly sync");
    expect(chosen()).toBe("meeting");
  });
});
