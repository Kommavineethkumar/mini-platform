// @vitest-environment happy-dom
// "From your team" on the paired phone: the wire both ends share (src/teamcard.ts) and the cards (ui/TeamCards.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { TEAM_REPLY_MAX, TEAM_STATUS, lockedSays, parseTeamDigest, parseTeamWire, teamCommand, teamItem, type TeamDigest, type TeamEntry, type TeamWire } from "../src/teamcard";
import { TeamCards } from "../src/ui/TeamCards";

const plan: TeamEntry = { id: "t-1", kind: "handed", who: "Priya", title: "Launch plan", app: "Canvas", at: Date.now() - 120_000, reply: true };
const map: TeamEntry = { id: "t-2", kind: "join", who: "Ben", title: "The map", app: "Canvas", at: 0 };
const ask: TeamEntry = { id: "t-3", kind: "said", who: "Ben", did: "mentioned you in", title: "general", app: "Acme", at: Date.now() - 60_000, words: "Is 3 PM fine?", reply: true, read: true };
const digest = (items: TeamEntry[] = [plan], over: Partial<TeamDigest> = {}): TeamDigest => ({ v: 1, items, count: items.length, last: null, ...over });

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: TeamWire = { team: 1, item: "t-1", press: "reply", cmd: "c1" };
    expect(teamCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "team", openIfClosed: false, target: "host", params: w });
    expect(parseTeamWire({ ...w, text: "my own words" })).toEqual(w);
    for (const bad of [null, {}, { ...w, team: 2 }, { ...w, item: "a b" }, { ...w, press: "delete" }, { ...w, cmd: "" }]) expect(parseTeamWire(bad)).toBeNull();
  });
  it("carries a reply with its lines, cut to its length, and never an empty one", () => {
    const w: TeamWire = { team: 1, item: "t-3", press: "answer", text: "Yes.\nRoom 2\u202e", cmd: "c1" };
    expect(parseTeamWire(w)).toEqual({ ...w, text: "Yes.\nRoom 2" });
    expect(parseTeamWire({ ...w, text: "\u{1F468}\u200d\u{1F467} is  here" })?.text).toBe("\u{1F468}\u200d\u{1F467} is  here");
    expect(parseTeamWire({ ...w, text: "x".repeat(TEAM_REPLY_MAX + 5) })?.text).toHaveLength(TEAM_REPLY_MAX);
    for (const text of [undefined, "", " \n ", 4]) expect(parseTeamWire({ ...w, text })).toBeNull();
  });
  it("carries which answers were picked, by their place, and nothing that is not one", () => {
    const w: TeamWire = { team: 1, item: "t-3", press: "pick", picks: [0, 2], cmd: "c1" };
    expect(parseTeamWire({ ...w, text: "words" })).toEqual(w);
    for (const picks of [undefined, [], [5], [-1], [1.5], ["0"], [1, 1], [0, 1, 2, 3, 4, 0]]) expect(parseTeamWire({ ...w, picks })).toBeNull();
  });
  it("keeps a question's answers in their places, or none of them", () => {
    const pick = { answers: ["Blue", "Green"], sees: "Design" };
    expect(parseTeamDigest(digest([{ ...ask, pick }]))?.items[0].pick).toEqual(pick);
    for (const bad of [{ ...pick, answers: ["Blue", "\u202e"] }, { ...pick, answers: ["Blue"] }, { ...pick, answers: ["1", "2", "3", "4", "5", "6"] }, { answers: pick.answers }]) expect(parseTeamDigest(digest([{ ...ask, pick: bad as TeamEntry["pick"] }]))?.items).toEqual([ask]);
  });
  it("is taken out of the status items, so the top bar never shows it", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, teamItem(digest())] } });
    expect(snap.team).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: TEAM_STATUS, team: { v: 2 } }] } }).team).toBeNull();
  });
  it("keeps what was said, and who would read a reply", () => {
    const read = { ...ask, take: true as const, reads: "Ben is told." };
    expect(parseTeamDigest(digest([read]))).toEqual(digest([read]));
  });
  it("drops what is not an entry, and every word while Mini is locked", () => {
    expect(parseTeamDigest({ v: 1, items: [plan, { ...plan, id: "no id" }, { ...plan, kind: "x" }, { ...plan, title: "\u202e" }, 4], count: 9 })).toEqual(digest([plan], { count: 9 }));
    expect(parseTeamDigest({ v: 1, items: [plan], count: 1, locked: true })).toEqual(digest([], { count: 1, locked: true }));
  });
});

describe("the cards", () => {
  let root: HTMLElement, sent: TeamWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: TeamWire) => { sent.push(p); return answer; };
  const show = (d: TeamDigest | null, online = true) => act(async () => { render(<TeamCards digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
  const said = () => root.querySelector("[role=status]")?.textContent;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("shows nothing while nothing waits", async () => {
    await show(null);
    expect(root.innerHTML).toBe("");
    await show(digest([], { last: { cmd: "another phone's", ok: true, say: "Put away." } }));
    expect(root.innerHTML).toBe("");
  });
  it("says who handed what, with its answers, and names the one pressed", async () => {
    await show(digest([map, plan]));
    expect([...root.querySelectorAll("article")].map((a) => a.getAttribute("aria-label"))).toEqual(["Ben asks you to join them: The map in Canvas", "Priya handed this to you: Launch plan in Canvas"]);
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Join on computer", "Not now", "On it", "Open on computer", "Not now"]);
    await act(async () => { button("On it").click(); });
    expect(sent).toEqual([{ team: 1, item: "t-1", press: "reply", cmd: "c1" }]);
  });
  it("waits for the computer's answer before that one can be pressed again, then says what became of it", async () => {
    await show(digest([map, plan]));
    await act(async () => { button("On it").click(); });
    expect([button("On it").disabled, button("Join on computer").disabled]).toEqual([true, false]);
    await show(digest([map, plan], { last: { cmd: "c1", ok: false, say: "Mini could not reach the Portal." } }));
    expect([button("On it").disabled, said()]).toEqual([false, "Mini could not reach the Portal."]);
    await show(digest([], { last: { cmd: "c1", ok: true, say: "Priya can see that you are on it." } }));
    expect(said()).toBe("Priya can see that you are on it.");
    expect(root.querySelector("article")).toBeNull();
  });
  it("says why when the computer refused, and offers it again", async () => {
    answer = { ok: false, status: "denied", error: { code: "forbidden", message: "This command is outside your paired access scope." } } as RemoteCommandResult;
    await show(digest());
    await act(async () => { button("On it").click(); });
    expect([button("On it").disabled, said()]).toEqual([false, "This phone may not do that. Connect it again with full access to answer from it."]);
  });
  it("cannot be pressed while the computer is away", async () => {
    await show(digest(), false);
    expect([...root.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(said()).toBe("Waiting for your computer.");
  });
  it("says only that something waits while Mini is locked, and how many more there are", async () => {
    await show(digest([], { count: 2, locked: true }));
    expect(root.textContent).toContain(lockedSays(2));
    expect(root.querySelector("button")).toBeNull();
    await show(digest([plan], { count: 3 }));
    expect(root.textContent).toContain("2 more on your computer.");
  });
  const type = (words: string) => act(async () => { const box = root.querySelector("textarea") as HTMLTextAreaElement; box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  it("shows what was said, asks who reads a reply when one is begun, and sends the words", async () => {
    await show(digest([ask]));
    expect(root.querySelector("article")?.getAttribute("aria-label")).toBe("Ben mentioned you in: general");
    expect(root.querySelector(".tm-words")?.textContent).toBe("Is 3 PM fine?");
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Reply", "Mark read"]);
    await act(async () => { button("Reply").click(); });
    expect(sent).toEqual([{ team: 1, item: "t-3", press: "look", cmd: "c1" }]);
    expect(document.activeElement).toBe(root.querySelector("textarea"));
    expect([root.textContent?.includes("Checking who can read it"), button("Send").disabled]).toEqual([true, true]);
    await show(digest([{ ...ask, reads: "Ben is told. Everyone in general can read it." }]));
    expect(root.textContent).toContain("Everyone in general can read it.");
    await type(" Yes ");
    await act(async () => { button("Send").click(); });
    expect(sent[1]).toEqual({ team: 1, item: "t-3", press: "answer", text: "Yes", cmd: "c2" });
  });
  it("keeps the words while the reply is on its way, when it failed and when the row went, and lets go once it is there", async () => {
    await show(digest([ask]));
    await act(async () => { button("Reply").click(); });
    await type("Yes");
    await act(async () => { button("Send").click(); });
    await show(digest([ask], { last: { cmd: "c2", ok: false, say: "Not sent." } }));
    expect([root.querySelector("textarea")?.value, said(), button("Send").disabled]).toEqual(["Yes", "Not sent.", false]);
    await show(digest([]));
    expect(root.querySelector("textarea")?.value).toBe("Yes");
    await act(async () => { button("Send").click(); });
    await show(digest([], { last: { cmd: "c3", ok: true, say: "Ben has your reply." } }));
    expect([root.querySelector("textarea"), said()]).toEqual([null, "Ben has your reply."]);
  });
  it("keeps what is being written when nothing waits any more, and while another one is answered first", async () => {
    const other: TeamEntry = { ...ask, id: "t-9", who: "Cy", words: "Who has the key?" };
    await show(digest([ask]));
    await act(async () => { button("Reply").click(); });
    await type("Half a thou");
    // The computer sends nothing at all once nothing waits.
    await show(null);
    expect(root.querySelector("textarea")?.value).toBe("Half a thou");
    await show(digest([other, ask]));
    await act(async () => { button("Reply").click(); });
    await type("I do");
    await act(async () => { button("Send").click(); });
    await show(digest([ask], { last: { cmd: `c${n}`, ok: true, say: "Cy has your reply." } }));
    expect(root.querySelector("textarea")).toBeNull();
    await act(async () => { button("Reply").click(); });
    expect(root.querySelector("textarea")?.value).toBe("Half a thou");
    await act(async () => { button("Cancel").click(); });
    await act(async () => { button("Reply").click(); });
    expect(root.querySelector("textarea")?.value).toBe("");
  });
  it("offers I have this for a task, without Mark read where it is the person's to do, and no Send where nobody may write", async () => {
    await show(digest([{ ...ask, read: undefined, take: true, closed: "This conversation is closed." } as TeamEntry]));
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["I have this", "Reply"]);
    await act(async () => { button("Reply").click(); });
    expect([root.textContent?.includes("This conversation is closed."), root.querySelector("textarea")?.disabled]).toEqual([true, true]);
  });
  const question: TeamEntry = { ...ask, did: "asked you about", title: "Launch plan", words: "Blue or green?", pick: { answers: ["Blue", "Green"], sees: "Design" } };
  it("offers a question's answers, says who sees a pick, and sends the one pressed", async () => {
    await show(digest([question]));
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Blue", "Green", "Reply", "Mark read"]);
    expect(root.textContent).toContain("Everyone in Design sees who picked what.");
    await act(async () => { button("Green").click(); });
    expect(sent).toEqual([{ team: 1, item: "t-3", press: "pick", picks: [1], cmd: "c1" }]);
    expect(button("Blue").disabled).toBe(true);
    await show(digest([], { last: { cmd: "c1", ok: true, say: "Ben sees your answer." } }));
    expect(said()).toBe("Ben sees your answer.");
  });
  it("lets several be chosen first and sends them together", async () => {
    await show(digest([{ ...question, pick: { answers: ["Mon", "Tue", "Wed"], several: true, sees: "Design" } }]));
    expect(button("Send answer").disabled).toBe(true);
    for (const a of ["Wed", "Tue", "Mon", "Tue"]) await act(async () => { button(a).click(); });
    expect(["Mon", "Tue", "Wed"].map((a) => button(a).getAttribute("aria-pressed"))).toEqual(["true", "false", "true"]);
    expect(sent).toEqual([]);
    await act(async () => { button("Send answer").click(); });
    expect(sent).toEqual([{ team: 1, item: "t-3", press: "pick", picks: [0, 2], cmd: "c1" }]);
  });
  it("says what came of a question that closed, with nothing to pick", async () => {
    await show(digest([{ ...question, pick: undefined, over: "Closed. Most picked Blue." } as TeamEntry]));
    expect(root.textContent).toContain("Closed. Most picked Blue.");
    expect(button("Blue")).toBeUndefined();
  });
  it("offers what the inbox does for a look, a task somebody wants back and words that ask nothing", async () => {
    const look = { ...ask, good: true as const }, back = { ...ask, id: "t-4", take: true as const, back: true as const, read: undefined }, told = { ...ask, id: "t-5", nod: "Got it" as const };
    expect(parseTeamDigest(digest([look, told]))).toEqual(digest([look, told]));
    expect(parseTeamDigest(digest([{ ...told, nod: "Buy now" } as unknown as TeamEntry]))?.items[0]).not.toHaveProperty("nod");
    await show(digest([look, back, told] as TeamEntry[]));
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Looks good", "Reply", "Mark read", "Give back", "I still have this", "Reply", "Got it", "Reply", "Mark read"]);
    for (const name of ["Looks good", "Give back", "Got it"]) await act(async () => { button(name).click(); });
    expect(sent.map((w) => [w.item, w.press])).toEqual([["t-3", "good"], ["t-4", "back"], ["t-5", "nod"]]);
    expect(sent.map((w) => parseTeamWire(w)?.press)).toEqual(["good", "back", "nod"]);
  });
  it("says who is done with what, to open or to put away", async () => {
    const done: TeamEntry = { id: "t-6", kind: "done", who: "Ben", title: "Guest list", app: "Notes", at: Date.now() - 60_000 };
    expect(parseTeamDigest(digest([done]))).toEqual(digest([done]));
    await show(digest([done]));
    expect(root.querySelector("article")?.getAttribute("aria-label")).toBe("Ben is done with this: Guest list in Notes");
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Open on computer", "OK"]);
    await act(async () => { button("OK").click(); });
    expect(sent).toEqual([{ team: 1, item: "t-6", press: "later", cmd: "c1" }]);
  });
});
