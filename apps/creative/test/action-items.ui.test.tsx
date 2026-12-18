// @vitest-environment happy-dom
// Action items (Labs; ActionStamps.tsx): a card becomes an action item from its words, everyone sees its stamp, the line
// under the session counts them, and Send to Tasks makes Board tasks once each, marks the stamps In Tasks and opens the task.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useMemo, useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionId, type ActionItem } from "../src/actionItems";
import { ActionItemsContext, ActionItemsLayer, ActionItemsRecap, ActionStamp, TASKS_APP, useActionItems, type ActionHost } from "../src/ActionStamps";
import type { Card, CardView, Entry, Item } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => "reduced" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));

const ME = { id: "u1", name: "Vinny Kumar" };
const PRIYA = { id: "u2", name: "Priya Shah" };
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

let host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); document.body.innerHTML = ""; });

function Harness({ start, board, readonly = false, ended = false, recap = false }: { start: Entry<Item>[]; board: ActionHost; readonly?: boolean; ended?: boolean; recap?: boolean }) {
  const [entries, setEntries] = useState(start);
  const room = useMemo(() => ({
    update: async (id: string, value: Item) => { setEntries((es) => [...es.filter((e) => e.id !== id), { id, value }]); },
    remove: async (id: string) => { setEntries((es) => es.filter((e) => e.id !== id)); },
  }) as unknown as Room<Item>, []);
  const cards = useMemo(() => {
    const m = new Map<string, CardView>();
    for (const e of entries) if ((e.value as Card).t === "card") m.set(e.id, { id: e.id, card: e.value as Card, votes: 0, mine: false, voters: [] } as unknown as CardView);
    return m;
  }, [entries]);
  const ai = useActionItems({ on: true, room, entries, cards, me: ME, here: [ME, PRIYA], hues: new Map(), title: "Launch retro", kind: "meeting", readonly, ended, host: board });
  (globalThis as { entries?: Entry<Item>[] }).entries = entries;
  return (
    <ActionItemsContext.Provider value={ai}>
      <ul>{[...cards.values()].map((v) => <li key={v.id} data-card={v.id}><p>{v.card.text}</p><ActionStamp card={v.id} view={v.card} /></li>)}</ul>
      <ActionItemsLayer cardText={(id) => cards.get(id)?.card.text ?? ""} />
      {recap && <div id="recap"><ActionItemsRecap /></div>}
      <button type="button" id="make" onClick={(e) => ai?.edit("c1", e.currentTarget)}>Make it an action</button>
    </ActionItemsContext.Provider>
  );
}

const card = (text: string, more: Partial<Card> = {}): Card => ({ t: "card", lane: "notes", text, by: ME, at: 1, ...more } as Card);
const item = (c: string, more: Partial<ActionItem> = {}): ActionItem => ({ t: "todo", card: c, owner: null, due: null, by: ME, at: 5, ...more });
const button = (name: RegExp) => [...document.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "") || name.test(b.getAttribute("aria-label") ?? ""));
const items = () => ((globalThis as { entries?: Entry<Item>[] }).entries ?? []).filter((e) => (e.value as ActionItem).t === "todo").map((e) => e.value as ActionItem);

function fakeBoard(people: { id: string; name: string }[] = []) {
  const calls: { action: string; input: Record<string, unknown> }[] = [];
  const opened: unknown[] = [];
  let n = 0;
  const board: ActionHost = {
    invoke: async (action, input) => {
      calls.push({ action, input: input as Record<string, unknown> });
      if (action === "teamboard.project.people.v1") return { status: "ok", output: { people } };
      if (action === "teamboard.task.create.v1") return { status: "ok", output: { task: { id: `t${++n}` } } };
      return { status: "ok", output: {} };
    },
    openView: (o) => { opened.push(o); },
  };
  return { board, calls, opened };
}

describe("action items", () => {
  it("makes a card an action item with who and when from its words, and stamps it for everyone", async () => {
    const { board } = fakeBoard();
    render(<Harness start={[{ id: "c1", value: card("Priya to book the room tomorrow") }]} board={board} />, host);
    await act(async () => { (document.getElementById("make") as HTMLButtonElement).click(); });
    await flush();
    const [a] = items();
    expect(a?.owner).toEqual(PRIYA);
    expect(a?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The who-and-when card says it filled itself in, and a press changes it live.
    expect(document.body.textContent).toContain("Filled in from the card's words");
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>(".ai-chip")].find((b) => /Me$/.test(b.textContent ?? ""))?.click(); });
    await flush();
    expect(items()[0]?.owner).toEqual(ME);
    const stamp = document.querySelector(".ai-stamp");
    expect(stamp?.getAttribute("aria-label")).toMatch(/^Action item for you, by /);
    expect(document.querySelector(".ai-tray")?.textContent).toContain("1 action item");
  });

  it("offers Who's on it? on a card in a meeting's Actions lane, and I'll take it on an item no one owns", async () => {
    const { board } = fakeBoard();
    render(<Harness start={[{ id: "c1", value: card("Book the room", { lane: "actions" }) }, { id: "c2", value: card("Ask legal") }, { id: actionId("c2"), value: item("c2") }]} board={board} />, host);
    await flush();
    expect(button(/Who's on it\?/)).toBeTruthy();
    await act(async () => { button(/I'll take it/)?.click(); });
    await flush();
    expect(items().find((a) => a.card === "c2")?.owner).toEqual(ME);
  });

  it("sends each item to Tasks once, assigns owners the board knows, and opens the task", async () => {
    const { board, calls, opened } = fakeBoard([{ id: "user:u2", name: "Priya Shah" }]);
    render(<Harness ended start={[
      { id: "c1", value: card("Priya to book the room") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA, due: "2026-12-19" }) },
      { id: "c2", value: card("I'll send the deck") }, { id: actionId("c2"), value: item("c2", { owner: ME, at: 6 }) },
    ]} board={board} />, host);
    await flush();
    // The session has ended: the line opens by itself and says what everyone leaves with.
    expect(document.querySelector(".ai-tray")?.textContent).toContain("You leave with 2 action items");
    await act(async () => { button(/Send to Tasks/)?.click(); });
    await flush();
    const made = calls.filter((c) => c.action === "teamboard.task.create.v1").map((c) => c.input);
    expect(made).toHaveLength(2);
    expect(made[0]).toMatchObject({ title: "Priya to book the room", due: "2026-12-19", assignee: "user:u2", labels: ["creative"] });
    expect(String(made[0]?.notes)).toContain('From the Creative session "Launch retro"');
    expect(made[1]).toMatchObject({ title: "I'll send the deck", assignee: "me" });
    expect(items().map((a) => a.task?.id).sort()).toEqual(["t1", "t2"]);
    expect(items().every((a) => a.sending === null)).toBe(true);
    expect(button(/Send to Tasks/)).toBeUndefined();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Sent 2 action items to Tasks.");
    // Nothing is left to send; In Tasks opens the task in Board (yours are listed first).
    await act(async () => { [...document.querySelectorAll(".ai-open")][0]?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(opened[0]).toEqual({ app: TASKS_APP, view: "main", params: { taskId: "t2" } });
  });

  it("still sends a task when the board turns its owner down, and says who it is for", async () => {
    const { board, calls } = fakeBoard([{ id: "user:u2", name: "Priya Shah" }]);
    const invoke = board.invoke;
    board.invoke = async (action, input) => ((action === "teamboard.task.create.v1" && (input as { assignee?: string }).assignee) ? { status: "error", error: { message: "no" } } : invoke(action, input));
    render(<Harness start={[{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA }) }]} board={board} />, host);
    await flush();
    await act(async () => { button(/Send to Tasks/)?.click(); });
    await flush();
    const made = calls.filter((c) => c.action === "teamboard.task.create.v1").map((c) => c.input);
    expect(made.at(-1)?.assignee).toBeUndefined();
    expect(String(made.at(-1)?.notes)).toContain("For Priya Shah.");
    expect(items()[0]?.task?.id).toBe("t1");
  });

  it("lets someone who can only read see stamps but not change or send them", async () => {
    const { board } = fakeBoard();
    render(<Harness readonly start={[{ id: "c1", value: card("Book the room", { lane: "actions" }) }, { id: "c2", value: card("Ask legal") }, { id: actionId("c2"), value: item("c2") }]} board={board} />, host);
    await flush();
    expect(button(/Who's on it\?/)).toBeUndefined();
    expect(button(/I'll take it/)).toBeUndefined();
    expect(button(/Send to Tasks/)).toBeUndefined();
    expect(document.querySelector(".ai-stamp")).toBeTruthy();
  });
  it("shows the action items in the recap on their own, and sends the rest from there", async () => {
    const { board, calls, opened } = fakeBoard();
    render(<Harness recap start={[
      { id: "c1", value: card("Book the room") }, { id: "c2", value: card("Send the notes") },
      { id: actionId("c1"), value: item("c1", { owner: PRIYA, due: "2026-12-20" }) },
      { id: actionId("c2"), value: item("c2", { owner: ME, at: 6 }) },
    ]} board={board} />, host);
    await flush();
    const recap = document.getElementById("recap") as HTMLElement;
    expect(recap.querySelector("h3")?.textContent).toBe("Action items");
    const rows = [...recap.querySelectorAll(".ai-recap-item")].map((li) => li.textContent);
    expect(rows[0]).toContain("Book the room");
    expect(rows[0]).toContain("Priya Shah");
    expect(rows[1]).toContain("You");
    await act(async () => { [...recap.querySelectorAll("button")].find((b) => /Send to Tasks/.test(b.textContent ?? ""))?.click(); });
    await flush();
    expect(calls.filter((c) => c.action === "teamboard.task.create.v1")).toHaveLength(2);
    expect(recap.querySelector("h3")?.textContent).toContain("All in Tasks");
    expect([...recap.querySelectorAll("button")].some((b) => /Send/.test(b.textContent ?? ""))).toBe(false);
    await act(async () => { recap.querySelector<HTMLButtonElement>(".ai-open")?.click(); });
    expect(opened).toHaveLength(1);
  });

  it("shows nothing in the recap while there are no action items", async () => {
    const { board } = fakeBoard();
    render(<Harness recap start={[{ id: "c1", value: card("Book the room") }]} board={board} />, host);
    await flush();
    expect(document.getElementById("recap")?.innerHTML).toBe("");
  });
});
