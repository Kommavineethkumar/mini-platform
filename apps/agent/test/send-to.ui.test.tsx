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
  const mini = {
    context: "context" in p ? p.context : { workspace: "local:w" },
    ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() },
    request: vi.fn(async () => [{ id: CANVAS, enabled: true }]),
    intents: { send: vi.fn(async (_r: unknown): Promise<unknown> => ({ ok: true, status: "ok", handler: "h" })) },
    on: vi.fn(() => () => {}),
  };
  const c = { state: { conv: { id: "c1", items: [{ kind: "run", id: "i", runId: "r1", at: 1 }] }, runs: { r1: p.run ?? shared }, actions: (p.apps ?? [NOTES, CANVAS, BOARD]).map((appId) => ({ id: `${appId}.x`, appId })) }, set: vi.fn(), mini } as unknown as Controller;
  return { c, mini };
}
const more = () => must(root.querySelector<HTMLButtonElement>(".ag-msg-more button"));
const press = (el: HTMLElement | null | undefined) => act(async () => { must(el).click(); await new Promise((r) => setTimeout(r)); });
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const row = (id: string) => document.querySelector<HTMLButtonElement>(`[data-send="${id}"]`);
const rows = () => [...document.querySelectorAll("[data-send]")].map((r) => [...r.querySelectorAll(".t > span")].map((x) => x.textContent));
const menu = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More actions for this answer"][role="menu"] [role="menuitem"]')];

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
    expect(rows()).toEqual([["Save to Notes", "You choose which note"], ["Put on a board", "Its points and sources as stickies"], ["Make 3 tasks", "You check it on Board first"], ["Save as slides", "A PowerPoint file you can edit"], ["Another app…"]]);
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
  it("stands for five rows of the ⋯ menu, which has eleven with every optional row there, from the button and from a right-click", async () => {
    const { c } = ctl();
    const run = { ...shared, sources: [], segments: [], steps: [{ id: "s", kind: "tool", action: "browser.page.read.v1", status: "ok", input: { url: "https://a.example/lease" }, output: { url: "https://a.example/lease", text: "It takes a week to sign the lease and move. ".repeat(4) } }] } as never;
    const all = { run, onRoutine: () => {}, onRegenerate: () => {} };
    await open(c, all, { panel: false, select: "It takes a week." });
    const words = menu().map((b) => b.querySelector(".l")?.textContent);
    expect(words).toEqual(["Copy as plain text", "Copy with sources", "Quote in reply", "Keep this answer", "Send to…", "Read aloud", "Where does this come from?", "Check against its sources", "Make this a routine…", "Regenerate", "Fork from here"]);
    await press(more());
    document.getSelection()?.removeAllRanges();
    await act(async () => { must(root.querySelector("[data-item]")).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(menu().map((b) => b.querySelector(".l")?.textContent)).toEqual(["Copy", ...words.filter((w) => w !== "Where does this come from?")]);
    expect(menu()).toHaveLength(11);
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

const shown = (mini: ReturnType<typeof ctl>["mini"]) => { expect(mini.intents.send).not.toHaveBeenCalled(); expect(mini.ui.openView).toHaveBeenCalledOnce(); return mini.ui.openView.mock.calls[0]?.[0] as { app: string; context?: unknown; params: { intent: string; from: string; data: Record<string, unknown> } }; };

describe("tasks", () => {
  it("open Board's own list, filled in with what is still to do, and make nothing", async () => {
    const { c, mini } = ctl();
    await open(c, { text: "Here:\n\n- [ ] Call Ana\n- [x] Book the room\n- [ ] Pay", sources: [] });
    expect(row("board")?.textContent).toContain("Make 2 tasks");
    await press(row("board"));
    expect(shown(mini)).toEqual({ app: BOARD, view: "main", slot: "pane", params: { intent: "share.text", from: "dev.mini.agent", data: { title: "The move", text: "- [ ] Call Ana\n- [ ] Pay", back: here } } });
    expect(document.querySelector(".ag-send")).toBeNull();
  });
  it("are one task with the answer and its sources when it lists nothing to do", async () => {
    const { c, mini } = ctl();
    await open(c, { text: "Use a ring." });
    expect(row("board")?.textContent).toContain("Make a task");
    await press(row("board"));
    expect(shown(mini).params.data).toEqual({ title: "The move", text: "Use a ring.\n\n## Sources\n\n1. [Lease](https://a.example/lease)", back: here });
  });
  it("say who can see them on a team's board, and carry no source and no way back from a run that may not share", async () => {
    const { c, mini } = ctl({ context: { workspace: "a/w", org: "o", project: "p" } });
    await open(c, { board: false, text: "Use a ring." });
    expect(row("board")?.textContent).toContain("Everyone in this project can see it");
    await press(row("board"));
    expect(shown(mini).params.data).toEqual({ title: "Answer", text: "Use a ring." });
  });
});

describe("an event", () => {
  it("opens Schedule's own form with the title and the answer, and guesses no time", async () => {
    const { c, mini } = ctl({ apps: [NOTES, SCHEDULE] });
    await open(c, { sources: [] });
    expect(rows()).toContainEqual(["Plan it", "You check the day and time there"]);
    await press(row("schedule"));
    expect(shown(mini)).toMatchObject({ app: SCHEDULE, params: { intent: "create.event", from: "dev.mini.agent" } });
    expect(mini.ui.openView.mock.calls[0]?.[0].params.data).toEqual({ title: "Moving house", notes: answer, back: here });
  });
  it("is not offered without Schedule, and carries no way back from a run that may not share", async () => {
    await open(ctl().c);
    expect(row("schedule")).toBeNull();
    await act(() => render(null, root));
    const { c, mini } = ctl({ apps: [SCHEDULE] });
    await open(c, { board: false, text: "Use a ring." });
    await press(row("schedule"));
    expect(shown(mini).params.data).toEqual({ title: "Answer", notes: "Use a ring." });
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
