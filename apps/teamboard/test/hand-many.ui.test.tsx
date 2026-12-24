// @vitest-environment happy-dom
// My tasks over a small Portal: handing over several tasks at once, answering a group of them, and asking for them back.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askBackBody, handoverBody, takeBackBody, takeBody } from "@mini/briefs/handover";

const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), world: undefined as unknown }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle() {}, openView: sdk.openView, toast: sdk.toast, toastError: sdk.toastError } } }));
vi.mock("../src/api", async () => {
  const w = () => sdk.world as ReturnType<typeof import("./hand-world").world>;
  const bare = (s?: string) => (s ?? "").split("/").at(-1);
  return { whoAmI: async () => w().me, apiFor: (ctx: { workspace: string; project?: string }) => new Proxy({}, { get: (_, k) => k === "board" ? async () => w().board(`${bare(ctx.workspace)}/${ctx.project ?? ""}`) : (w().api as unknown as Record<string | symbol, unknown>)[k] }) };
});
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
import { MyTasks } from "../src/MyTasks";
import { forgetReads } from "../src/handReads";
import { asha, ben, cy, refused, world } from "./hand-world";

const root = document.createElement("div");
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}\n${document.body.textContent}`); return v; };
const text = () => document.body.textContent ?? "";
const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const find = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => name(b) === want).at(-1);
/** Reads, writes and the renders between them: each `act` draws once, at its end. */
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r)); }); };
const doing = async (run: () => void) => { await act(async () => { run(); }); await settle(); };
const press = (want: string) => doing(() => must(find(want), `button ${want}`).click());
const pick = async (list: string, who: string) => { await press(list); await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === who), who).click(); }); };
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const box = (label: string) => must(document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`), label);
const show = async (w: ReturnType<typeof world>) => { sdk.world = w; await doing(() => { render(<MyTasks ctx={{ account: "acct", org: "o", workspace: "acct/w1" }} />, root); }); };
beforeEach(() => { localStorage.clear(); forgetReads(); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); sdk.toast.mockReset(); sdk.toastError.mockReset(); sdk.openView.mockReset(); });

/** The "Give all to" list has a label of its own, so its button is found by that. */
const giveAllTo = async (who: string) => {
  await act(async () => { must(document.querySelector<HTMLButtonElement>(".hm-form > div .mini-listbox")).click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent === who), who).click(); });
};
const ready = async (w: ReturnType<typeof world>) => { await show(w); await press("More"); await press("Hand over my work"); };

describe("Hand over my work", () => {
  it("says who will be told and how many tasks each gets, then sends each task once with its words", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster"); w.add("Idea", { column: "todo" });
    await ready(w);
    expect(text()).toContain("2 of 3 tasks ticked");
    expect(must(find("Hand over 2 tasks")).disabled).toBe(true);
    expect(text()).toContain("Choose a person for 2 tasks.");
    await giveAllTo("Ben");
    await pick("Who gets Poster: Ben", "Cy");
    await type(must(document.querySelector<HTMLTextAreaElement>(".hm-form textarea")), "I am away until 5 January");
    await type(box("Where it stands: Page"), "Copy is done");
    expect(text()).toContain("Cy will be told about 1 task, Ben about 1 task.");
    expect(w.writes()).toEqual([]);
    const go = must(find("Hand over 2 tasks"));
    await doing(() => { go.click(); go.click(); });
    expect(w.said("Page")).toEqual([handoverBody("b", { stands: "Copy is done", know: "I am away until 5 January" })]);
    expect(w.said("Poster")).toEqual([handoverBody("c", { know: "I am away until 5 January" })]);
    expect(w.writes()).toHaveLength(4);
    expect(text()).toContain("2 tasks handed over.");
    expect(text()).toContain("Handed over to Cy");
    await press("Done");
    expect(find("Done")).toBeUndefined();
    expect(w.tasks.get("Idea")?.assignee).toBe("user:a");
  });
  it("offers nobody who does not work on a task's board, and says which tasks need somebody else", async () => {
    const w = world(asha, { "w1/": {}, "w2/": { people: [asha, cy] } }); w.add("Page"); w.add("Plan", { workspaceId: "w2" });
    await ready(w);
    await giveAllTo("Ben");
    expect(text()).toContain("Ben is not on the board of 1 task. Choose somebody else for it.");
    expect(must(find("Hand over 2 tasks")).disabled).toBe(true);
    await press("Who gets Plan: Choose a person");
    expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Cy"]);
  });
  it("leaves out boards that a viewer only looks at, and is not offered at all when that is this board", async () => {
    const w = world(asha, { "w1/": {}, "w2/": { write: false } }); w.add("Page"); w.add("Plan", { workspaceId: "w2" });
    await ready(w);
    expect(document.querySelector('[aria-label="Who gets Plan: Choose a person"]')).toBeNull();
    expect(text()).toContain("1 task left out: you can look at the board but not change it.");
    act(() => render(null, root));
    const v = world(asha, { "w1/": { write: false } }); v.add("Page"); v.add("Poster");
    await show(v);
    expect(find("More")).toBeUndefined();
  });
  it("says why a task was not changed, and does not offer to try that one again", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await ready(w); await giveAllTo("Ben");
    w.give("Page", cy, ben);
    await press("Hand over 2 tasks");
    expect(text()).toContain("Not changed. Somebody else has this task now, so it was left as it is.".replace("Somebody else", "Cy"));
    expect(text()).toContain("1 task handed over. 1 task was not changed.");
    expect([...document.querySelectorAll("button")].some((b) => /again/.test(b.textContent ?? ""))).toBe(false);
  });
  it("keeps the words of a note that was not sent, asks before closing, and sends it alone", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await ready(w); await giveAllTo("Ben");
    w.trouble.on = (c, id) => { if (c === "say" && id === "Page") throw refused("invalid_input", 400); return undefined; };
    await press("Hand over 2 tasks");
    expect(text()).toContain("Ben has this task now, but your note was not sent.");
    expect(text()).toContain("1 task handed over. 1 task went without its note.");
    await press("Done");
    expect(text()).toContain("One note was not sent. Close all the same?");
    await press("Go back");
    w.trouble.on = () => undefined;
    await press("Send the note again: Page");
    expect(w.said("Page")).toHaveLength(1);
    expect(w.calls.filter(([c]) => c === "give")).toHaveLength(2);
    expect(text()).toContain("2 tasks handed over.");
  });
  it("tries the rest again after the portal was out of reach, and repeats nothing that went", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster"); w.add("Plan");
    await ready(w); await giveAllTo("Ben");
    let down = false;
    w.trouble.on = (c) => { if (down) throw refused("network_error", 0); if (c === "say") down = true; return undefined; };
    await press("Hand over 3 tasks");
    expect(text()).toContain("Not tried yet, because the one before it could not go through.");
    w.trouble.on = () => undefined;
    await press("Try 2 tasks again");
    expect(text()).toContain("3 tasks handed over.");
    expect(w.calls.filter(([c]) => c === "give").map(([, id]) => id).sort()).toEqual(["Page", "Plan", "Poster"]);
    for (const id of ["Page", "Poster", "Plan"]) expect(w.said(id)).toHaveLength(1);
  });
  it("asks before it stops half way, waits for the answer, and finishes the task that is on its way", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster"); w.add("Plan");
    await ready(w); await giveAllTo("Ben");
    let go = () => {};
    w.trouble.on = (c) => (c === "say" && w.writes().length === 2 ? new Promise<undefined>((r) => { go = () => r(undefined); }) : undefined);
    await press("Hand over 3 tasks");
    await press("Close");
    expect(text()).toContain("3 tasks not handed over yet. Stop here?");
    await doing(() => { go(); });
    expect(w.writes()).toHaveLength(2); // the next one waits for the answer
    await press("Stop");
    expect(w.writes()).toHaveLength(2);
    expect(text()).toContain("1 task handed over. 2 tasks were not changed.");
    expect(text()).toContain("Not tried, because you stopped.");
    await press("Try 2 tasks again");
    expect(w.writes()).toHaveLength(6);
  });
  it("sends the note of the task on its way even if My tasks is closed, and begins no other", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await ready(w); await giveAllTo("Ben");
    let go = () => {};
    w.trouble.on = (c) => (c === "give" ? new Promise<undefined>((r) => { go = () => r(undefined); }) : undefined);
    await press("Hand over 2 tasks");
    act(() => render(null, root));
    await doing(() => { go(); });
    expect(w.writes().map(([c]) => c)).toEqual(["give", "say"]);
  });
  it("asks before it throws away what was chosen", async () => {
    const w = world(asha); w.add("Page"); w.add("Poster");
    await ready(w); await giveAllTo("Ben");
    await press("Cancel");
    expect(text()).toContain("Discard what you chose?");
    await press("Keep choosing");
    expect(find("Who gets Page: Ben")).toBeDefined();
    await press("Cancel"); await press("Discard");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(w.writes()).toEqual([]);
  });
});

describe("tasks a teammate handed me", () => {
  const handed = (ids: string[], more: { write?: boolean } = {}) => {
    const w = world(ben, { "w1/": more });
    for (const id of ids) { w.add(id, { by: asha }); w.say(id, asha, handoverBody("b", { stands: `${id} is half done`, know: "Away until 5 January" })); }
    return w;
  };
  it("shows one group with the shared line, opens a task, and answers all of them", async () => {
    const w = handed(["Page", "Poster", "Plan"]);
    await show(w);
    const card = must(document.querySelector<HTMLElement>('[aria-label="Asha handed you 3 tasks"]'));
    expect(card.textContent?.match(/Away until 5 January/g)).toHaveLength(1);
    expect(card.textContent).toContain("Asha will be told.");
    await act(async () => { must(card.querySelector<HTMLButtonElement>(".mine")).click(); });
    expect(sdk.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "Page" } }));
    const all = must(find("I have all of these"));
    await doing(() => { all.click(); all.click(); });
    for (const id of ["Page", "Poster", "Plan"]) expect(w.said(id).slice(1)).toEqual([takeBody("a")]);
    expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Asha knows that you have all 3.");
    expect(text()).not.toContain("Asha handed you");
  });
  it("keeps the ones that failed, says why, and sends only those again", async () => {
    const w = handed(["Page", "Poster"]);
    w.trouble.on = (c, id) => { if (c === "say" && id === "Poster") throw refused("invalid_input", 400); return undefined; };
    await show(w);
    await press("I have both of these");
    expect(text()).toContain("Asha handed you 1 task");
    expect(text()).toContain("Asha was not told about this one yet.");
    expect(sdk.toast).not.toHaveBeenCalled();
    w.trouble.on = () => undefined;
    await press("Try again");
    expect([w.said("Page").length, w.said("Poster").length]).toEqual([2, 2]);
    expect(text()).not.toContain("Asha handed you");
  });
  it("posts nothing on a task that was answered elsewhere or went to somebody else meanwhile", async () => {
    const w = handed(["Page", "Poster", "Plan"]);
    await show(w);
    w.say("Page", ben, takeBody("a"));
    w.give("Plan", cy, asha);
    await press("I have all of these");
    expect(w.writes().map(([, id]) => id)).toEqual(["Poster"]);
  });
  it("is not there for one task, for a viewer, or once every task was answered", async () => {
    await show(handed(["Page"]));
    expect(text()).not.toContain("handed you");
    act(() => render(null, root)); forgetReads();
    await show(handed(["Page", "Poster"], { write: false }));
    expect(text()).not.toContain("handed you");
    act(() => render(null, root)); forgetReads();
    const w = handed(["Page", "Poster"]); w.say("Page", ben, takeBody("a")); w.say("Poster", ben, takeBody("a"));
    await show(w);
    expect(text()).not.toContain("handed you");
  });
});

describe("Handed to others", () => {
  const away = (more: { write?: boolean } = {}) => {
    const w = world(asha, { "w1/": more });
    for (const id of ["Page", "Poster"]) { w.add(id, { holder: ben, by: asha }); w.say(id, asha, handoverBody("b", {})); }
    w.say("Page", ben, takeBody("a"));
    return w;
  };
  const open = async () => { await doing(() => { const d = must(document.querySelector<HTMLDetailsElement>(".handed")); d.open = true; d.dispatchEvent(new Event("toggle")); }); };
  it("reads comments only while it is open, and says who answered", async () => {
    const w = away();
    await show(w);
    expect(w.calls.some(([c]) => c === "comments")).toBe(false);
    await open();
    expect(text()).toContain("Ben has this");
    expect(text()).toContain("No answer yet");
    await press("Refresh my tasks");
    expect(w.calls.filter(([c]) => c === "comments")).toHaveLength(2);
  });
  it("asks for a task that somebody has, in a comment, and leaves it with them", async () => {
    const w = away();
    await show(w); await open();
    await press("Ask for it back: Page");
    expect(text()).toContain("Ben will be told: “Can I have this back?”");
    expect(w.writes()).toEqual([]);
    await press("Ask Ben");
    expect(w.writes()).toEqual([["say", "Page", askBackBody("b")]]);
    expect(w.tasks.get("Page")?.assignee).toBe("user:b");
    expect(text()).toContain("You asked Ben for it back");
    expect(find("Ask for it back: Page")).toBeUndefined();
  });
  it("takes back a task that nobody answered, after asking, and tells the holder", async () => {
    const w = away();
    await show(w); await open();
    await press("Take it back: Poster");
    await press("Take it back");
    expect(w.tasks.get("Poster")?.assignee).toBe("user:a");
    expect(w.said("Poster").at(-1)).toBe(takeBackBody("b"));
    expect(find("Take it back: Poster")).toBeUndefined();
  });
  it("does not take a task that was answered a moment ago", async () => {
    const w = away();
    await show(w); await open();
    await press("Take it back: Poster");
    w.say("Poster", ben, takeBody("a"));
    await press("Take it back");
    expect(text()).toContain("Ben answered a moment ago, so it stays with them.");
    expect(w.writes()).toEqual([]);
  });
  it("says that the holder was not told, keeps the row, and tells them on another press", async () => {
    const w = away();
    await show(w); await open();
    w.trouble.on = (c) => { if (c === "say") throw refused("invalid_input", 400); return undefined; };
    await press("Take it back: Poster"); await press("Take it back");
    expect(text()).toContain("You have this task again, but Ben was not told.");
    w.trouble.on = () => undefined;
    await press("Refresh my tasks");
    await press("Tell Ben again");
    expect(w.said("Poster").filter((b) => b === takeBackBody("b"))).toHaveLength(1);
    expect(w.calls.filter(([c]) => c === "give")).toHaveLength(1);
    expect(text()).not.toContain("was not told");
  });
  it("offers a viewer nothing to press", async () => {
    await show(away({ write: false })); await open();
    expect(text()).toContain("No answer yet");
    expect(document.querySelector(".hm-foot button")).toBeNull();
  });
});
