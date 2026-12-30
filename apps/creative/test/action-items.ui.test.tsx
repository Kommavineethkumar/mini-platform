// @vitest-environment happy-dom
// Action items (Labs; ActionStamps.tsx): a card becomes an action item from its words, everyone sees its stamp, the line
// under the session counts them, and Send to Tasks makes each its card's one task on the Board, marks it In Tasks and opens the
// task. The same over a whole session, with Make a task beside it, is in one-task.test.tsx.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useEffect, useMemo, useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ call: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => "reduced" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: {
  settings: {}, on: () => () => {}, visible: true, call: fx.call, ui: { openView: fx.openView },
  cap: async () => ({ actions: [{ id: "teamboard.tasks.list.v1" }, { id: "teamboard.task.create.v1" }] }),
} }));
import { actionId, type ActionItem } from "../src/actionItems";
import { ActionItemsContext, ActionItemsLayer, ActionItemsRecap, ActionStamp, useActionItems } from "../src/ActionStamps";
import { useCardTasks } from "../src/CardTask";
import { cardTaskId } from "../src/cardTaskItems";
import type { Card, CardView, Entry, Item } from "../src/model";
import type { Room } from "../src/rooms";

const ME = { id: "u1", name: "Vinny Kumar" };
const PRIYA = { id: "u2", name: "Priya Shah" };
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };

let host: HTMLDivElement, shared: ReturnType<typeof sharedRoom>;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); fx.openView.mockReset(); });
afterEach(async () => { await act(() => render(null, host)); host.remove(); document.body.innerHTML = ""; });

function Harness({ roomVisit = 0, readonly = false, ended = false, recap = false, onCard }: { roomVisit?: number; readonly?: boolean; ended?: boolean; recap?: boolean; onCard?: (id: string) => void }) {
  const room = useMemo(() => { const r = shared.as(ME, readonly); return { ...r, scope: { ...r.scope, account: "acc", workspaceId: "ws_1" } } as unknown as Room<Item>; }, [roomVisit]);
  const [entries, setEntries] = useState(room.entries());
  useEffect(() => room.subscribe("change", () => setEntries(room.entries())), [room]);
  const cards = useMemo(() => {
    const m = new Map<string, CardView>();
    for (const e of entries) if ((e.value as Card).t === "card") m.set(e.id, { id: e.id, card: e.value as Card, votes: 0, mine: false, voters: [] } as unknown as CardView);
    return m;
  }, [entries]);
  const tasks = useCardTasks({ room, entries, ready: true, back: { session: "s1", title: "Launch retro", kind: "meeting" }, me: ME, readonly, said: () => {}, tell: () => {}, failed: () => {}, focus: () => {} });
  const ai = useActionItems({ on: true, room, entries, cards, me: ME, here: [ME, PRIYA], hues: new Map(), kind: "meeting", readonly, ended, tasks: tasks.value, making: tasks.many });
  return (
    <ActionItemsContext.Provider value={ai}>
      <ul>{[...cards.values()].map((v) => <li key={v.id} data-card={v.id}><p>{v.card.text}</p><ActionStamp card={v.id} view={v.card} /></li>)}</ul>
      <ActionItemsLayer cardText={(id) => cards.get(id)?.card.text ?? ""} />
      {recap && <div id="recap"><ActionItemsRecap onCard={onCard} /></div>}
      <button type="button" id="make" onClick={(e) => ai?.edit("c1", e.currentTarget)}>Make it an action</button>
    </ActionItemsContext.Provider>
  );
}
const show = async (start: Entry<Item>[], props: Parameters<typeof Harness>[0] = {}) => { shared = sharedRoom(start); await act(async () => { render(<Harness {...props} />, host); }); await flush(); };

const card = (text: string, more: Partial<Card> = {}): Card => ({ t: "card", lane: "notes", text, by: ME, at: Date.now(), ...more } as Card);
const item = (c: string, more: Partial<ActionItem> = {}): ActionItem => ({ t: "todo", card: c, owner: null, due: null, by: ME, at: 5, ...more });
const button = (name: RegExp) => [...document.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "") || name.test(b.getAttribute("aria-label") ?? ""));
const items = () => shared.ids().map((id) => shared.value(id) as ActionItem).filter((v) => v.t === "todo");
const taskOf = (id: string) => (shared.value(cardTaskId(id)) as { task?: string } | undefined)?.task;

function fakeBoard(people: { id: string; name: string }[] = [], create: (input: Record<string, unknown>) => void = () => {}) {
  const calls: { action: string; input: Record<string, unknown> }[] = [], tasks: Record<string, unknown>[] = [];
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    calls.push({ action, input });
    if (action === "teamboard.project.people.v1") return { people };
    if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    if (action !== "teamboard.task.create.v1") return {};
    create(input);
    const task = { id: `t${tasks.length + 1}`, title: input.title, columnId: "todo" };
    tasks.push(task);
    return { task };
  });
  return { calls, made: () => calls.filter((c) => c.action === "teamboard.task.create.v1").map((c) => c.input) };
}

describe("action items", () => {
  it("makes a card an action item with who and when from its words, and stamps it for everyone", async () => {
    fakeBoard();
    await show([{ id: "c1", value: card("Priya to book the room tomorrow") }]);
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
    fakeBoard();
    await show([{ id: "c1", value: card("Book the room", { lane: "actions" }) }, { id: "c2", value: card("Ask legal") }, { id: actionId("c2"), value: item("c2") }]);
    expect(button(/Who's on it\?/)).toBeTruthy();
    await act(async () => { button(/I'll take it/)?.click(); });
    await flush();
    expect(items().find((a) => a.card === "c2")?.owner).toEqual(ME);
  });

  it("sends each item to Tasks once, assigns owners the board knows, and opens the task", async () => {
    const { made } = fakeBoard([{ id: "user:u2", name: "Priya Shah" }]);
    await show([
      { id: "c1", value: card("Priya to book the room\nThe big one") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA, due: "2026-12-19" }) },
      { id: "c2", value: card("I'll send the deck") }, { id: actionId("c2"), value: item("c2", { owner: ME, at: 6 }) },
    ], { ended: true });
    // The session has ended: the line opens by itself and says what everyone leaves with.
    expect(document.querySelector(".ai-tray")?.textContent).toContain("You leave with 2 action items");
    await act(async () => { button(/Send to Tasks/)?.click(); });
    await flush();
    // As Make a task words it, with its way back, and labelled.
    const back = (id: string) => ({ from: "creative", title: "A card in Launch retro", back: { session: "s1", title: "Launch retro", kind: "meeting", card: id } });
    expect(made()).toEqual([
      { title: "Priya to book the room", notes: "The big one\n\nFrom the session “Launch retro”.", due: "2026-12-19", assignee: "user:u2", labels: ["creative"], work: back("c1") },
      { title: "I'll send the deck", notes: "From the session “Launch retro”.", assignee: "me", labels: ["creative"], work: back("c2") },
    ]);
    // Each in its card's own place; the item keeps no copy.
    expect([taskOf("c1"), taskOf("c2"), ...items().map((a) => a.task)]).toEqual(["t1", "t2", undefined, undefined]);
    expect(button(/Send to Tasks/)).toBeUndefined();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Sent 2 action items to Tasks.");
    // Nothing is left to send; In Tasks opens the task in Board (yours are listed first).
    await act(async () => { [...document.querySelectorAll(".ai-open")][0]?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.teamboard", view: "main", params: { task: "t2" } });
  });

  it("still sends a task when the board turns its owner down, and says who it is for", async () => {
    const { made } = fakeBoard([{ id: "user:u2", name: "Priya Shah" }], (input) => { if (input.assignee) throw Object.assign(new Error("no"), { code: "worker_error" }); });
    await show([{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA }) }]);
    await act(async () => { button(/Send to Tasks/)?.click(); });
    await flush();
    expect(made().map((x) => [x.assignee, x.notes])).toEqual([["user:u2", "From the session “Launch retro”."], [undefined, "From the session “Launch retro”.\nFor Priya Shah."]]);
    expect(taskOf("c1")).toBe("t1");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Sent 1 action item to Tasks. 1 owner is not on the board, so the task says who it is for.");
  });

  it("never sends a second time when the Board's answer was lost, and says where to look", async () => {
    const { made } = fakeBoard([{ id: "u2", name: "Priya Shah" }], () => { throw Object.assign(new Error("timed out"), { code: "timeout" }); });
    await show([{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA }) }]);
    await act(async () => { button(/Send to Tasks/)?.click(); });
    await flush();
    expect(made()).toHaveLength(1);
    expect(document.querySelector(".ai-problem")?.textContent).toBe("1 could not be sent. Mini could not confirm the task. Look on the Board before you try again.");
  });

  it("lets someone who can only read see stamps but not change or send them", async () => {
    fakeBoard();
    await show([{ id: "c1", value: card("Book the room", { lane: "actions" }) }, { id: "c2", value: card("Ask legal") }, { id: actionId("c2"), value: item("c2") }], { readonly: true });
    expect(button(/Who's on it\?/)).toBeUndefined();
    expect(button(/I'll take it/)).toBeUndefined();
    expect(button(/Send to Tasks/)).toBeUndefined();
    expect(document.querySelector(".ai-stamp")).toBeTruthy();
  });
  it("closes the action item's local editor when the session becomes view only and does not reopen it", async () => {
    const mock = fakeBoard();
    await show([{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: ME }) }]);
    const stamp = () => document.querySelector<HTMLButtonElement>(".ai-stamp");
    const edit = () => document.querySelector(".ai-edit");
    const stored = () => shared.as(ME).get(actionId("c1"));
    const before = stored();
    expect(stamp()?.disabled).toBe(false);
    await act(async () => { stamp()?.click(); }); await flush();
    expect(edit()).not.toBeNull();
    expect(stored()).toEqual(before);

    await act(async () => { render(<Harness readonly />, host); }); await flush();
    expect(stamp()?.disabled).toBe(true);
    expect(edit()).toBeNull();
    expect(button(/Send to Tasks/)).toBeUndefined();

    await act(async () => { render(<Harness />, host); }); await flush();
    expect(stamp()?.disabled).toBe(false);
    expect(edit()).toBeNull();
    await act(async () => { stamp()?.click(); }); await flush();
    expect(edit()).not.toBeNull();
    expect(stored()).toEqual(before);
    expect(mock.made()).toEqual([]);
    expect(fx.openView).not.toHaveBeenCalled();
  });

  it("shows the action items in the recap on their own, and sends the rest from there", async () => {
    const { made } = fakeBoard();
    await show([
      { id: "c1", value: card("Book the room") }, { id: "c2", value: card("Send the notes") },
      { id: actionId("c1"), value: item("c1", { owner: PRIYA, due: "2026-12-20" }) },
      { id: actionId("c2"), value: item("c2", { owner: ME, at: 6 }) },
    ], { recap: true });
    const recap = document.getElementById("recap") as HTMLElement;
    expect(recap.querySelector("h3")?.textContent).toBe("Action items");
    const rows = [...recap.querySelectorAll(".ai-recap-item")].map((li) => li.textContent);
    expect(rows[0]).toContain("Book the room");
    expect(rows[0]).toContain("Priya Shah");
    expect(rows[1]).toContain("You");
    await act(async () => { [...recap.querySelectorAll("button")].find((b) => /Send to Tasks/.test(b.textContent ?? ""))?.click(); });
    await flush();
    expect(made()).toHaveLength(2);
    expect(recap.querySelector("h3")?.textContent).toContain("All in Tasks");
    expect([...recap.querySelectorAll("button")].some((b) => /Send/.test(b.textContent ?? ""))).toBe(false);
    await act(async () => { recap.querySelector<HTMLButtonElement>(".ai-open")?.click(); });
    expect(fx.openView).toHaveBeenCalledTimes(1);
  });

  it("goes from an action item in the recap to its card, and from its task's button to the task", async () => {
    fakeBoard();
    const onCard = vi.fn();
    await show([
      { id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: PRIYA }) },
    ], { recap: true, onCard });
    const row = document.querySelector<HTMLElement>("#recap .ai-recap-item");
    await act(async () => { row?.click(); });
    expect(onCard.mock.lastCall?.slice(0, 2)).toEqual(["c1", row]);
    await act(async () => { button(/^Show on the board: Book the room$/)?.click(); });
    expect(onCard).toHaveBeenCalledTimes(2);
  });


  it("retires the editor when its room visit is replaced on the same visible card", async () => {
    const mock = fakeBoard();
    await show([{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: ME }) }]);
    const stamp = () => document.querySelector<HTMLButtonElement>(".ai-stamp");
    const edit = () => document.querySelector(".ai-edit");
    const stored = () => shared.as(ME).get(actionId("c1"));
    const before = stored();
    expect(stamp()?.disabled).toBe(false);
    await act(async () => { stamp()?.click(); }); await flush();
    expect(edit()).not.toBeNull();
    expect(stored()).toEqual(before);

    // Only the local room object is replaced; the same actor and authorized synthetic rows remain.
    await act(async () => { render(<Harness roomVisit={1} />, host); }); await flush();
    expect(stamp()?.disabled).toBe(false);
    expect(edit()).toBeNull();
    await act(async () => { render(<Harness />, host); }); await flush();
    expect(stamp()?.disabled).toBe(false);
    expect(edit()).toBeNull();

    await act(async () => { stamp()?.click(); }); await flush();
    expect(edit()).not.toBeNull();
    expect(stored()).toEqual(before);
    expect(mock.made()).toEqual([]);
    expect(fx.openView).not.toHaveBeenCalled();
  });

  it("keeps the action editor open through an ordinary same-room rerender", async () => {
    const mock = fakeBoard();
    await show([{ id: "c1", value: card("Book the room") }, { id: actionId("c1"), value: item("c1", { owner: ME }) }]);
    const edit = () => document.querySelector(".ai-edit");
    const stored = () => shared.as(ME).get(actionId("c1"));
    const before = stored();
    await act(async () => { document.querySelector<HTMLButtonElement>(".ai-stamp")?.click(); }); await flush();
    expect(edit()).not.toBeNull();
    expect(document.querySelector("#recap")).toBeNull();

    // Repaint the same mounted room and actor while changing unrelated presentation.
    await act(async () => { render(<Harness recap />, host); }); await flush();
    expect(document.querySelector("#recap")).not.toBeNull();
    expect(edit()).not.toBeNull();
    await act(async () => { render(<Harness />, host); }); await flush();
    expect(document.querySelector("#recap")).toBeNull();
    expect(edit()).not.toBeNull();
    expect(stored()).toEqual(before);
    expect(mock.made()).toEqual([]);
    expect(fx.openView).not.toHaveBeenCalled();
  });

  it("shows nothing in the recap while there are no action items", async () => {
    fakeBoard();
    await show([{ id: "c1", value: card("Book the room") }], { recap: true });
    expect(document.getElementById("recap")?.innerHTML).toBe("");
  });
});
