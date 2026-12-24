// @vitest-environment happy-dom
// "Send to…" in an answer's ⋯ menu: the panel it opens, what each row sends and to which app, what stays here for a private run,
// and the keyboard.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Source } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { MessageMenu, type MessageMenuProps } from "../src/ui/MessageMenu";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule";
const here = { view: "main", params: { conversationId: "c1", seamItem: "i", seam: true } };
const back = { view: "main", params: { conversationId: "c1" } };
const chat = { id: "c1", title: "The move" };
const source: Source = { title: "Lease", url: "https://a.example/lease" } as Source;
const answer = "# Moving house\n\nIt takes a week.\n\n## Next steps\n\n- Sign the lease\n- Order boxes\n- Tell the bank";
const shared = { id: "r1", context: { workspace: "w" }, steps: [] };

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); document.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

function ctl(p: { apps?: string[]; context?: unknown; run?: unknown } = {}) {
  const heard: ((c: unknown) => void)[] = [];
  const mini = {
    context: "context" in p ? p.context : { workspace: "local:w" },
    ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() },
    request: vi.fn(async () => [{ id: CANVAS, enabled: true }]),
    intents: { send: vi.fn(async (_r: unknown): Promise<unknown> => ({ ok: true, status: "ok", handler: "h" })) },
    invokeOrWait: vi.fn(async (_a: string, i: { title: string }, _o?: unknown): Promise<unknown> => ({ status: "ok", output: { task: { id: `t_${i.title}` } }, invocation: "i" })),
    on: vi.fn((_e: string, f: (c: unknown) => void) => { heard.push(f); return () => { heard.splice(heard.indexOf(f), 1); }; }),
  };
  const c = { state: { conv: { id: "c1", items: [{ kind: "run", id: "i", runId: "r1", at: 1 }] }, runs: { r1: p.run ?? shared }, actions: (p.apps ?? [NOTES, CANVAS, BOARD]).map((appId) => ({ id: `${appId}.x`, appId })) }, set: vi.fn(), mini } as unknown as Controller;
  return { c, mini, press: (action: string) => { for (const f of [...heard]) f({ name: "toast.action", args: { action } }); } };
}
const more = () => must(root.querySelector<HTMLButtonElement>(".ag-msg-more button"));
const press = (el: HTMLElement | null | undefined) => act(async () => { must(el).click(); await new Promise((r) => setTimeout(r)); });
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const row = (id: string) => document.querySelector<HTMLButtonElement>(`[data-send="${id}"]`);
const rows = () => [...document.querySelectorAll("[data-send]")].map((r) => [...r.querySelectorAll(".t > span")].map((x) => x.textContent));
const menu = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More actions for this answer"][role="menu"] [role="menuitem"]')];
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);
const said = () => document.querySelector(".ag-send [role='alert']")?.textContent;

async function open(c: Controller, p: Partial<MessageMenuProps> = {}, o: { select?: string; panel?: boolean } = {}) {
  await act(() => render(<div data-item="i"><div class="body msg-agent">{(p.text ?? answer).split("\n").map((l, i) => <p key={i}>{l.replace(/^[-#]+ /, "")}</p>)}</div><MessageMenu c={c} itemId="i" text={answer} what="answer" notes={chat} sources={[source]} board {...p} /></div>, root));
  if (o.select) {
    const r = document.createRange(), p = must([...root.querySelectorAll(".body p")].find((x) => x.textContent === o.select));
    r.selectNodeContents(p);
    document.getSelection()?.addRange(r);
  }
  await press(more());
  if (o.panel !== false) await press(document.querySelector<HTMLElement>("[data-send-to]"));
}

describe("the panel", () => {
  it("has a row for each place that is here, and one for the rest", async () => {
    await open(ctl().c);
    expect(rows()).toEqual([["Save to Notes", "You choose which note"], ["Put on a board", "Its points and sources as stickies"], ["Make 3 tasks", "You choose which"], ["Save as slides", "A PowerPoint file you can edit"], ["Another app…"]]);
    expect(document.querySelector(".ag-send h3")?.textContent).toBe("Send to");
    expect(must(document.querySelector('.ag-send [role="separator"]')).nextElementSibling).toBe(row("other"));
  });
  it("leaves out an app that is not here, and is one row of the menu when only another app is left", async () => {
    await open(ctl({ apps: [NOTES] }).c, { text: "Use a ring." });
    expect(rows().map((r) => r[0])).toEqual(["Save to Notes", "Another app…"]);
    await act(() => render(null, root));
    const { c, mini } = ctl({ apps: ["dev.mini.people"] });
    await open(c, { text: "Use a ring.", sources: [] }, { panel: false });
    expect(document.querySelector("[data-send-to]")).toBeNull();
    await press(menu().find((b) => b.textContent === "Send to…"));
    expect(mini.intents.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { text: "Use a ring.", title: "The move", back: here } });
  });
  it("keeps the ⋯ menu within ten rows with every optional row there, from the button and from a right-click", async () => {
    const { c } = ctl();
    const run = { ...shared, sources: [], segments: [], steps: [{ id: "s", kind: "tool", action: "browser.page.read.v1", status: "ok", input: { url: "https://a.example/lease" }, output: { url: "https://a.example/lease", text: "It takes a week to sign the lease and move. ".repeat(4) } }] } as never;
    const all = { run, onRoutine: () => {}, onRegenerate: () => {} };
    await open(c, all, { panel: false, select: "It takes a week." });
    const words = menu().map((b) => b.querySelector(".l")?.textContent);
    expect(words).toEqual(["Copy as plain text", "Copy with sources", "Quote in reply", "Keep this answer", "Send to…", "Where does this come from?", "Check against its sources", "Make this a routine…", "Regenerate", "Fork from here"]);
    await press(more());
    document.getSelection()?.removeAllRanges();
    await act(async () => { must(root.querySelector("[data-item]")).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(menu().map((b) => b.querySelector(".l")?.textContent)).toEqual(["Copy", ...words.filter((w) => w !== "Where does this come from?")]);
    expect(menu()).toHaveLength(10);
  });
});

describe("another app", () => {
  it("gets the answer with its sources and the way back, from Mini's chooser every time", async () => {
    const { c, mini } = ctl();
    await open(c);
    await press(row("other"));
    expect(mini.intents.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { text: `${answer}\n\n## Sources\n\n1. [Lease](https://a.example/lease)`, title: "Moving house", back: here } });
    expect(document.querySelector(".ag-send")).toBeNull();
    // Mini says where it went.
    expect(mini.ui.toast).not.toHaveBeenCalled();
  });
  it("gets just the part that was selected, and the panel says so", async () => {
    const { c, mini } = ctl();
    await open(c, { sources: [] }, { select: "It takes a week." });
    expect(document.querySelector(".ag-send h3")?.textContent).toBe("The part you selected");
    await press(row("other"));
    expect(mini.intents.send.mock.calls[0]?.[0]).toEqual({ intent: "share.text", choose: true, data: { text: "It takes a week.", title: "Moving house", back: here } });
  });
  it("gets no source, no name of the chat and no way back from a run that may not share, nor a way back into a chat that had one", async () => {
    const { c, mini } = ctl();
    await open(c, { board: false, text: "Use a ring." });
    expect(row("canvas")).toBeNull();
    await press(row("other"));
    expect(mini.intents.send.mock.calls[0]?.[0]).toEqual({ intent: "share.text", choose: true, data: { text: "Use a ring.", title: "Answer" } });
    await act(() => render(null, root));
    const later = ctl({ run: { ...shared, context: { workspace: "w", private: true } } });
    await open(later.c, { sources: [] });
    await press(row("other"));
    expect(must(later.mini.intents.send.mock.calls[0]?.[0] as { data: object }).data).not.toHaveProperty("back");
  });
  it("says it when nothing could be asked", async () => {
    const { c, mini } = ctl();
    mini.intents.send.mockRejectedValue(new Error("no shell"));
    await open(c);
    await press(row("other"));
    expect(mini.ui.toastError).toHaveBeenCalledExactlyOnceWith("Could not send this. Try again.");
  });
});

describe("an event", () => {
  it("opens Schedule with the title and the answer, and guesses no time", async () => {
    const { c, mini } = ctl({ apps: [NOTES, SCHEDULE] });
    await open(c, { sources: [] });
    expect(rows()).toContainEqual(["Plan it", "You pick the day and time there"]);
    await press(row("schedule"));
    expect(mini.intents.send).toHaveBeenCalledExactlyOnceWith({ intent: "create.event", data: { title: "Moving house", notes: answer, back } });
    expect(document.querySelector(".ag-send")).toBeNull();
  });
  it("is not offered without Schedule, and carries no way back from a run that may not share", async () => {
    await open(ctl().c);
    expect(row("schedule")).toBeNull();
    await act(() => render(null, root));
    const { c, mini } = ctl({ apps: [SCHEDULE] });
    await open(c, { board: false, text: "Use a ring." });
    await press(row("schedule"));
    expect(mini.intents.send.mock.calls[0]?.[0]).toEqual({ intent: "create.event", data: { title: "Use a ring." } });
  });
});

describe("one task", () => {
  const field = () => must(document.querySelector<HTMLInputElement>('input[aria-label="What the task is called"]'));
  const type = (v: string) => act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); });

  it("shows its title to change, and sends nothing before the press", async () => {
    const { c, mini } = ctl();
    await open(c, { text: "Call the plumber about the tap.\n\nBefore noon.", sources: [] });
    expect(rows()).toContainEqual(["Make a task", "You can change its name first"]);
    await press(row("board"));
    expect(field().value).toBe("Call the plumber about the tap.");
    expect(document.activeElement).toBe(field());
    expect(mini.intents.send).not.toHaveBeenCalled();
    await type("  ");
    expect(must(button("Make the task")).disabled).toBe(true);
    await type("Call Sam");
    await press(button("Make the task"));
    expect(mini.intents.send).toHaveBeenCalledExactlyOnceWith({ intent: "create.task", data: { title: "Call Sam", notes: "Call the plumber about the tap.\n\nBefore noon.", back } });
    expect(document.querySelector(".ag-send")).toBeNull();
    expect(mini.ui.toast).not.toHaveBeenCalled();
  });
  it("keeps what was typed when the chooser was closed or the send was refused", async () => {
    const { c, mini } = ctl();
    mini.intents.send.mockResolvedValueOnce({ ok: false, status: "cancelled", handler: null });
    await open(c, { text: "Call Ana." });
    await press(row("board"));
    await type("Call Bo");
    await press(button("Make the task"));
    expect(field().value).toBe("Call Bo");
    mini.intents.send.mockRejectedValueOnce(new Error("x"));
    await press(button("Make the task"));
    expect(said()).toBe("The task could not be sent from here. Try again.");
  });
  it("says who can see it on a team's board, and nothing of others on the person's own", async () => {
    const team = ctl({ context: { account: "a1", org: "o1", workspace: "ws1", project: "p1" } });
    await open(team.c, { text: "Call Ana." });
    expect(row("board")?.textContent).toBe("Make a taskEveryone in this project can see it");
    await press(row("board"));
    expect(document.querySelector(".ag-send-form")?.textContent).toContain("Everyone in this project can see it on Board.");
    await act(() => render(null, root));
    await open(ctl().c, { text: "Call Ana." });
    await press(row("board"));
    expect(document.querySelector(".ag-send-form")?.textContent).not.toMatch(/everyone/i);
  });
});

describe("several tasks", () => {
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.ag-send-todos input[type="checkbox"]')];
  it("are ticked but for the done ones, and made with Board's own action where the panel was opened", async () => {
    const at = { workspace: "local:w", project: "p1" }, { c, mini, press: toastPress } = ctl({ context: at });
    await open(c, { text: "- [ ] Call Ana\n- [x] Book the room\n- [ ] Pay" });
    await press(row("board"));
    expect(boxes().map((b) => b.checked)).toEqual([true, false, true]);
    expect(document.activeElement).toBe(boxes()[0]);
    await press(boxes()[1]);
    await press(boxes()[0]);
    await press(button("Make 2 tasks"));
    expect(mini.invokeOrWait.mock.calls.map((x) => [x[0], x[1], (x[2] as { context: unknown }).context])).toEqual([["teamboard.task.create.v1", { title: "Book the room" }, at], ["teamboard.task.create.v1", { title: "Pay" }, at]]);
    expect(mini.intents.send).not.toHaveBeenCalled();
    expect(mini.ui.toast).toHaveBeenCalledExactlyOnceWith("2 tasks made on Board", "Open Board");
    expect(document.querySelector(".ag-send")).toBeNull();
    toastPress("Something else");
    expect(mini.ui.openView).not.toHaveBeenCalled();
    toastPress("Open Board");
    toastPress("Open Board");
    expect(mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: BOARD, view: "main", slot: "pane" });
  });
  it("stops at one that Board did not take, keeps what is left, and never makes one again by itself", async () => {
    const { c, mini } = ctl();
    await open(c);
    await press(row("board"));
    mini.invokeOrWait.mockResolvedValueOnce({ status: "ok", output: { task: { id: "t1" } }, invocation: "i" }).mockRejectedValueOnce({ code: "timeout", message: "x" });
    await press(button("Make 3 tasks"));
    expect(mini.invokeOrWait).toHaveBeenCalledTimes(2);
    expect(said()).toBe("1 task made. Mini could not hear back from Board. Look there before you make “Order boxes” again.");
    expect([...document.querySelectorAll(".ag-send-todos li")].map((l) => l.textContent)).toEqual(["Order boxes", "Tell the bank"]);
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
    await press(button("Make 1 task"));
    expect(mini.invokeOrWait.mock.calls.at(-1)?.[1]).toEqual({ title: "Tell the bank" });
    expect(mini.ui.toast).toHaveBeenCalledExactlyOnceWith("2 tasks made on Board", "Open Board");
  });
  it("begins no other task once the panel is closed, and says how many were made", async () => {
    const { c, mini } = ctl();
    let finish = (_v: unknown) => {};
    mini.invokeOrWait.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    await open(c);
    await press(row("board"));
    await press(button("Make 3 tasks"));
    expect(document.querySelector(".ag-send [role='status']")?.textContent).toBe("Making 1 of 3");
    await press(more());
    await act(async () => { finish({ status: "ok", output: { task: { id: "t1" } }, invocation: "i" }); await new Promise((r) => setTimeout(r)); });
    expect(mini.invokeOrWait).toHaveBeenCalledTimes(1);
    expect(mini.ui.toast).toHaveBeenCalledExactlyOnceWith("Task made on Board. 2 not made", "Open Board");
  });
});

describe("the keyboard", () => {
  it("moves through the rows, and Escape goes back a step at a time, then to the button", async () => {
    await open(ctl().c);
    expect(document.activeElement).toBe(row("notes"));
    await key("ArrowDown");
    expect(document.activeElement).toBe(row("canvas"));
    await key("End");
    expect(document.activeElement).toBe(row("other"));
    await key("ArrowDown");
    expect(document.activeElement).toBe(row("notes"));
    await key("ArrowUp");
    await key("Home");
    expect(document.activeElement).toBe(row("notes"));
    await press(row("board"));
    await key("Escape");
    expect(document.activeElement).toBe(row("board"));
    await key("Escape");
    expect(document.activeElement).toBe(document.querySelector("[data-send-to]"));
    await key("Escape");
    expect(document.querySelector(".rowmenu")).toBeNull();
    expect(document.activeElement).toBe(more());
  });
  it("comes back to the button when a row was pressed", async () => {
    await open(ctl().c);
    await press(row("notes"));
    expect(document.activeElement).toBe(more());
  });
});
