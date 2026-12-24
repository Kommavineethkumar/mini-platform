// @vitest-environment happy-dom
// "How is this going?" in My tasks, over a small Portal: the giver's line and press under a task somebody else has. And that
// Board (howGoing.ts) and Portal (@mini/briefs/handover) read each other's questions and answers.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askedOf, askHowBody, asksHow, handoverBody, movedBody, progressNote, stuckBody, takeBody, trackBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";

const sdk = vi.hoisted(() => ({ world: undefined as unknown }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle() {}, openView() {}, toast() {}, toastError() {} } } }));
vi.mock("../src/api", async () => {
  const w = () => sdk.world as ReturnType<typeof import("./hand-world").world>;
  const bare = (s?: string) => (s ?? "").split("/").at(-1);
  return { whoAmI: async () => w().me, apiFor: (ctx: { workspace: string; project?: string }) => new Proxy({}, { get: (_, k) => k === "board" ? async () => w().board(`${bare(ctx.workspace)}/${ctx.project ?? ""}`) : (w().api as unknown as Record<string | symbol, unknown>)[k] }) };
});
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
import type { Comment, Task } from "../src/core";
import { answerBody, askBody, saidOf } from "../src/howGoing";
import { MyTasks } from "../src/MyTasks";
import { forgetReads } from "../src/handReads";
import { asha, ben, cy, refused, world } from "./hand-world";

const DAY = 86_400_000, WEEK_AGO = Date.now() - 7 * DAY;
const root = document.createElement("div");
const text = () => root.textContent ?? "";
const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const find = (want: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => name(b) === want);
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r)); }); };
const press = async (want: string, times = 1) => { const b = find(want); if (!b) throw new Error(`no ${want}: ${text()}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const gone = () => act(() => render(null, root));
beforeEach(() => { localStorage.clear(); forgetReads(); forgetAnswers(); document.body.append(root); });
afterEach(() => { gone(); root.remove(); });

type World = ReturnType<typeof world>;
const given = (me: typeof asha, more: Partial<Task> = {}) => { const w = world(me); w.add("Page", { holder: ben, by: asha, updatedAt: WEEK_AGO, commentCount: 1, ...more }); w.say("Page", asha, handoverBody("b", {}), { createdAt: WEEK_AGO }); return w; };
const list = async (w: World) => { localStorage.setItem("board.handed.open", "1"); sdk.world = w; await act(async () => { render(<MyTasks ctx={{ account: "acct", org: "o", workspace: "acct/w1" }} />, root); }); await settle(); };
const ASK = "Ask Ben how it is going: Page";

describe("the person who gave it, in My tasks", () => {
  it("reads that there is no news, asks with one press, and is not offered it again that day", async () => {
    const w = given(asha);
    w.say("Page", ben, takeBody("a"), { createdAt: WEEK_AGO + 1000 });
    await list(w);
    expect(text()).toContain("No news since");
    expect(find("Ask for it back: Page")).toBeDefined();
    await press(ASK, 2);
    expect(w.said("Page").slice(2)).toEqual([askHowBody("b")]);
    expect(text()).toContain("You asked today. No answer yet");
    expect(find(ASK)).toBeUndefined();
    gone(); await list(w);
    expect(text()).toContain("You asked today. No answer yet");
    expect(find(ASK)).toBeUndefined();
  });
  it("says that nobody answered at all, and says nothing of news while there is some", async () => {
    await list(given(asha));
    expect(text()).toContain("No answer yet. No news since");
    gone(); await list(given(asha, { updatedAt: Date.now() }));
    expect(text()).not.toContain("No news");
    expect(find(ASK)).toBeUndefined();
  });
  it("reads the answer where it was asked", async () => {
    const w = given(asha);
    w.say("Page", asha, askHowBody("b"), { createdAt: Date.now() - 2000 });
    w.say("Page", ben, stuckBody("a", "waiting for the printer", "Doing"), { createdAt: Date.now() - 1000 });
    await list(w);
    expect(text()).toContain("Ben, today: Stuck: waiting for the printer");
    expect(find("Ask for it back: Page")).toBeDefined();
  });
  it("does not claim a question that was refused, and finds one whose answer was lost", async () => {
    const w = given(asha);
    await list(w);
    w.trouble.on = (c) => { if (c === "say") throw refused("forbidden", 403); return undefined; };
    await press(ASK);
    expect([...root.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join()).toContain("Not sent.");
    expect(text()).not.toContain("You asked");
    w.trouble.on = (c) => (c === "say" ? "lost" : undefined);
    await press(ASK);
    expect(text()).toContain("You asked today");
    expect(w.said("Page")).toHaveLength(2);
  });
  it("asks nobody when the task went to somebody else meanwhile", async () => {
    const w = given(asha);
    await list(w);
    w.give("Page", cy, asha);
    await press(ASK);
    expect(w.said("Page")).toHaveLength(1);
  });
});

it("reads the same question and the same answers in Board and in Portal", () => {
  let n = 0;
  const by = (who: string, body: string): Comment => ({ id: `c${++n}`, taskId: "t", author: { id: who, name: who }, via: null, body, createdAt: n });
  expect(askHowBody("b")).toBe(askBody("b"));
  expect(asksHow(askBody("b"))).toBe("b");
  for (const [body, say] of [[trackBody("a", "Doing"), "ok"], [stuckBody("a", "no paper", "Doing"), "stuck"], [movedBody("a", "2027-01-04", "2027-01-08", "Doing"), "slow"]] as const) {
    const said = saidOf([by("a", askHowBody("b")), by("b", body)]);
    expect(said).toMatchObject({ open: [], last: { by: "b", say, place: "Doing" } });
  }
  for (const say of ["ok", "slow", "stuck"] as const) {
    const body = answerBody({ to: ["a", "c"], say, words: "with legal", place: "Doing", due: "2027-03-04" }), rows = [by("a", askBody("b")), by("b", body)];
    expect(progressNote(rows[1] as Comment)?.words).toContain("with legal");
    expect(askedOf(rows.slice(0, 1), "b")?.by.id).toBe("a");
    expect(askedOf(rows, "b")).toBeUndefined();
  }
});
