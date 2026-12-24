// @vitest-environment happy-dom
// "From your team" on the paired phone: the wire both ends share (src/teamcard.ts) and the cards (ui/TeamCards.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { TEAM_STATUS, lockedSays, parseTeamDigest, parseTeamWire, teamCommand, teamItem, type TeamDigest, type TeamEntry, type TeamWire } from "../src/teamcard";
import { TeamCards } from "../src/ui/TeamCards";

const plan: TeamEntry = { id: "t-1", kind: "handed", who: "Priya", title: "Launch plan", app: "Canvas", at: Date.now() - 120_000, reply: true };
const map: TeamEntry = { id: "t-2", kind: "join", who: "Ben", title: "The map", app: "Canvas", at: 0 };
const digest = (items: TeamEntry[] = [plan], over: Partial<TeamDigest> = {}): TeamDigest => ({ v: 1, items, count: items.length, last: null, ...over });

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: TeamWire = { team: 1, item: "t-1", press: "reply", cmd: "c1" };
    expect(teamCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "team", openIfClosed: false, target: "host", params: w });
    expect(parseTeamWire({ ...w, text: "my own words" })).toEqual(w);
    for (const bad of [null, {}, { ...w, team: 2 }, { ...w, item: "a b" }, { ...w, press: "delete" }, { ...w, cmd: "" }]) expect(parseTeamWire(bad)).toBeNull();
  });
  it("is taken out of the status items, so the top bar never shows it", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, teamItem(digest())] } });
    expect(snap.team).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: TEAM_STATUS, team: { v: 2 } }] } }).team).toBeNull();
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
    expect([button("On it").disabled, said()]).toEqual([false, "This phone may not do that. Pair it again with full access to answer from it."]);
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
});
