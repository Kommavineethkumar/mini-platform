// @vitest-environment happy-dom
// "How is it going?" in Board, over a small Portal: the giver's line and press in My tasks and in the open task, and the
// holder's answer where the hand-over card is.
import { act } from "preact/test-utils";
import { render } from "preact";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askHowBody, handoverBody, stuckBody, takeBody, trackBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";

const sdk = vi.hoisted(() => ({ world: undefined as unknown }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle() {}, openView() {}, toast() {}, toastError() {} } } }));
vi.mock("../src/api", async () => {
  const w = () => sdk.world as ReturnType<typeof import("./hand-world").world>;
  const bare = (s?: string) => (s ?? "").split("/").at(-1);
  return { whoAmI: async () => w().me, apiFor: (ctx: { workspace: string; project?: string }) => new Proxy({}, { get: (_, k) => k === "board" ? async () => w().board(`${bare(ctx.workspace)}/${ctx.project ?? ""}`) : (w().api as unknown as Record<string | symbol, unknown>)[k] }) };
});
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
import type { BoardData, Comment, Task } from "../src/core";
import { HowGoing } from "../src/HowGoing";
import { MyTasks } from "../src/MyTasks";
import { forgetReads } from "../src/handReads";
import { asha, ben, cy, lost, refused, world } from "./hand-world";

const DAY = 86_400_000, WEEK_AGO = Date.now() - 7 * DAY;
const root = document.createElement("div");
const text = () => root.textContent ?? "";
const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const find = (want: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => name(b) === want);
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r)); }); };
const press = async (want: string, times = 1) => { const b = find(want); if (!b) throw new Error(`no ${want}: ${text()}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const put = async (q: string, v: string) => { const el = root.querySelector<HTMLInputElement>(q); if (!el) throw new Error(`no ${q}`); await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const gone = () => act(() => render(null, root));
beforeEach(() => { localStorage.clear(); forgetReads(); forgetAnswers(); document.body.append(root); });
afterEach(() => { gone(); root.remove(); });

type World = ReturnType<typeof world>;
/** The part of the task sheet this is in: it reads the task's comments again when it is told that one was sent. */
async function sheet(w: World, more: { write?: boolean; column?: string } = {}) {
  function Host() {
    const [now, setNow] = useState({ task: w.tasks.get("Page") as Task, comments: null as Comment[] | null });
    const load = () => void w.api.task("Page").then((r) => setNow({ task: r.task, comments: r.comments }));
    const [first] = useState(load); void first;
    const data = { ...w.board("w1/"), can: { write: more.write !== false } } as BoardData;
    return <HowGoing api={w.api} task={{ ...now.task, ...(more.column ? { column: more.column } : {}) }} data={data} comments={now.comments} meId={w.me.id} locked={false} unsent={false} top={<p>Hand-over here</p>}
      onSaid={load} onTask={(task) => setNow((n) => ({ ...n, task }))} />;
  }
  await act(async () => { render(<Host />, root); });
  await settle();
}
const given = (me: typeof asha, more: Partial<Task> = {}) => { const w = world(me); w.add("Page", { holder: ben, by: asha, updatedAt: WEEK_AGO, commentCount: 1, ...more }); w.say("Page", asha, handoverBody("b", {}), { createdAt: WEEK_AGO }); return w; };
const ASK = "Ask Ben how it is going: Page";

describe("the person who gave it", () => {
  const list = async (w: World) => { localStorage.setItem("board.handed.open", "1"); sdk.world = w; await act(async () => { render(<MyTasks ctx={{ account: "acct", org: "o", workspace: "acct/w1" }} />, root); }); await settle(); };
  it("reads in My tasks that there is no news, asks with one press, and is not offered it again that day", async () => {
    const w = given(asha);
    w.say("Page", ben, takeBody("a"), { createdAt: WEEK_AGO + 1000 });
    await list(w);
    expect(text()).toContain("No news since");
    expect(find("Ask for it back: Page")).toBeDefined();
    await press(ASK, 2);
    expect(w.said("Page").slice(2)).toEqual([askHowBody("b")]);
    expect(text()).toContain("You asked today. No answer yet");
    expect(find(ASK)).toBeUndefined();
    gone(); await sheet(w);
    expect(text()).toContain("You asked today. No answer yet");
    expect(find(ASK)).toBeUndefined();
  });
  it("says that nobody answered at all, and asks nothing of a viewer", async () => {
    const w = given(asha);
    await sheet(w);
    expect(text()).toContain("Ben has not answered yet. No news since");
    gone(); await sheet(w, { write: false });
    expect(text()).toContain("No news since");
    expect(find(ASK)).toBeUndefined();
  });
  it("keeps the hand-over's own line while there is news, and once the task is done", async () => {
    const w = given(asha, { updatedAt: Date.now() });
    await sheet(w);
    expect(text()).toBe("Hand-over here");
    gone(); await sheet(given(asha), { column: "done" });
    expect(text()).toBe("Hand-over here");
  });
  it("reads the answer where it was asked", async () => {
    const w = given(asha);
    w.say("Page", asha, askHowBody("b"), { createdAt: Date.now() - 2000 });
    w.say("Page", ben, stuckBody("a", "waiting for the printer"), { createdAt: Date.now() - 1000 });
    await sheet(w);
    expect(text()).toBe("Ben, today: Stuck: waiting for the printer ");
    gone(); await list(w);
    expect(text()).toContain("Ben, today: Stuck: waiting for the printer");
    expect(find("Ask for it back: Page")).toBeDefined();
  });
  it("does not claim a question that was refused, and finds one whose answer was lost", async () => {
    const w = given(asha);
    w.trouble.on = (c) => { if (c === "say") throw refused("forbidden", 403); return undefined; };
    await sheet(w);
    await press(ASK);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Not sent.");
    expect(text()).not.toContain("You asked");
    w.trouble.on = (c) => (c === "say" ? "lost" : undefined);
    await press(ASK);
    expect(text()).toContain("You asked today");
    expect(w.said("Page")).toHaveLength(2);
  });
  it("asks nobody when the task went to somebody else meanwhile", async () => {
    const w = given(asha);
    await sheet(w);
    w.give("Page", cy, asha);
    await press(ASK);
    expect(w.said("Page")).toHaveLength(1);
  });
});

describe("the person who has it", () => {
  const asked = (more: Partial<Task> = {}) => { const w = given(ben, more); const q = w.say("Page", asha, askHowBody("b")); return { w, q }; };
  it("is asked before anything else, answers once with one press, and reads what they said", async () => {
    const { w, q } = asked();
    await sheet(w);
    expect(text()).toContain("Asha asks how it is going");
    expect(text()).toContain("Asha is told. Everyone on the board can read it.");
    expect(text()).not.toContain("Hand-over here");
    await press("On track", 2);
    expect(w.said("Page").slice(2)).toEqual([trackBody("a")]);
    expect((await w.api.comments("Page")).at(-1)?.thread?.parentId).toBe(q.id);
    expect(text()).toContain("You told Asha, today: On track");
  });
  it("says what is in the way in one line, and Cancel keeps the words", async () => {
    const { w } = asked();
    await sheet(w);
    await press("Stuck…");
    expect(document.activeElement).toBe(root.querySelector(".how input"));
    await put(".how input", "waiting for the printer");
    await press("Cancel");
    expect(document.activeElement).toBe(find("Stuck…"));
    await press("Stuck…");
    await press("Tell Asha");
    expect(w.said("Page").at(-1)).toBe(stuckBody("a", "waiting for the printer"));
  });
  it("moves the date first and tells both days, but not over a date a teammate just changed", async () => {
    const { w } = asked({ due: "2099-01-05" });
    await sheet(w);
    await press("Need more time…");
    await put('.how input[type="date"]', "2099-01-09");
    const t = w.tasks.get("Page"); if (t) w.tasks.set("Page", { ...t, due: "2099-01-07" });
    await press("Move it and tell Asha");
    expect(text()).toContain("Somebody changed the due date while you were choosing. It is Wednesday 7 January now, and Asha was not told. Choose again.");
    expect(w.said("Page")).toHaveLength(2);
    await press("Move it and tell Asha");
    expect(w.tasks.get("Page")?.due).toBe("2099-01-09");
    expect(text()).toContain("You told Asha, today: Moved to Friday 9 January, was Wednesday 7");
  });
  it("does not claim that the giver was told when only the date was changed", async () => {
    const { w } = asked({ due: "2099-01-05" });
    w.trouble.on = (c) => { if (c === "say") throw refused("forbidden", 403); return undefined; };
    await sheet(w);
    await press("Need more time…");
    await put('.how input[type="date"]', "2099-01-09");
    await press("Move it and tell Asha");
    expect(text()).toContain("The due date is changed, but Asha was not told yet.");
    gone(); await sheet(w); // it is still there when the task is opened again
    w.trouble.on = () => undefined;
    await press("Tell Asha");
    expect(w.calls.filter(([c]) => c === "due")).toHaveLength(1);
    expect(text()).toContain("You told Asha, today: Moved to Friday 9 January, was Monday 5");
  });
  it("can say how it is going without being asked, once they have it", async () => {
    const w = given(ben);
    await sheet(w);
    expect(text()).toBe("Hand-over here");
    w.say("Page", ben, takeBody("a"));
    gone(); await sheet(w);
    await press("Say how it is going");
    expect(text()).toContain("Tell Asha how it is going");
    await press("Not now");
    expect(text()).toContain("You have this");
    await press("Say how it is going");
    await press("On track");
    expect(w.said("Page").at(-1)).toBe(trackBody("a"));
    await press("Say how it is going");
    expect(find("On track")).toBeDefined();
  });
  it("only reads when they may not write, and is told when the answer could not be confirmed", async () => {
    const { w } = asked();
    await sheet(w, { write: false });
    expect(text()).toBe("Hand-over here");
    gone(); await sheet(w);
    let reads = 0;
    w.trouble.on = (c) => { if (c === "say") throw lost(); if (c === "comments") { reads++; throw lost(); } return undefined; };
    await press("On track");
    expect(reads).toBe(1);
    expect(text()).toContain("could not confirm that this arrived");
    w.trouble.on = () => undefined;
    await press("Check again");
    expect(text()).toContain("This did not arrive. You can send it again.");
    await press("On track");
    expect(w.said("Page").filter((b) => b === trackBody("a"))).toHaveLength(1);
  });
});
