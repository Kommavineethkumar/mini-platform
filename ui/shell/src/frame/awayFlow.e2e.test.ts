// @vitest-environment happy-dom
// One absence from start to end, on the screens people press, with real people on one Portal (tools/e2e/two-people.ts): Asha shares her
// days away in Schedule and from them asks Ben to cover; Ben finds one list and says yes; Chen asks Asha for a look and is offered Ben;
// Ben finishes one task and takes one on; Asha comes back and reads what happened. Vic can only look. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/frame/awayFlow.e2e.test.ts
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
import { team, until } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { teamRoomPath } from "../state/coreRooms";
import { resetAwayDaysForTests, wireAwayDays } from "../state/awayDays";
import { canGoAway, lookCover, resetCoverForTests, wireCover } from "../state/coverStore";
import { openDiscussion, resetDiscussionsForTests } from "../state/itemDiscussions";
import { readAnew } from "../state/sameRead";
import { apps, connection, contexts, layout, toasts } from "../state/store";
import { resetStatusForTests, statusOf, statusScope, wireStatus } from "../state/teamStatus";
import { dayAfter } from "../state/teamStatusLogic";
import { AwayDialog } from "./AwayDialog";
import { CoverCard } from "./CoverCard";
import { ItemDiscussion } from "./ItemDiscussion";

const SCHEDULE = "dev.mini.schedule", DASHBOARD = "dev.mini.dashboard", BOARD = "dev.mini.teamboard", HOUR = 3_600_000;
const app = (id: string, name: string, views: string[]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, views: views.map((v) => ({ id: v, title: v, slots: ["pane"] })) } });

it.skipIf(!process.env.MINI_E2E_BINARY)("one absence, from the days in Schedule to what came of it", async () => {
  const t = await team({ people: [{ name: "Lead", role: "admin" }, "Asha", "Ben", "Chen", { name: "Vic", role: "viewer" }, { name: "Gus", role: "guest" }], apps: [], project: "Launch" });
  const root = document.body.appendChild(document.createElement("div"));
  let stop = (): void => {};
  try {
    const lead = t.of("Lead"), asha = t.of("Asha"), ben = t.of("Ben"), chen = t.of("Chen"), vic = t.of("Vic"), gus = t.of("Gus"), who = (p: typeof asha) => ({ id: p.id, name: p.name });
    const flush = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
    const words = () => document.body.textContent ?? "";
    const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name || (b.role === "menuitem" && b.textContent?.startsWith(name)));
    const see = async (what: string | RegExp) => { try { await vi.waitFor(async () => { await flush(); expect(words()).toMatch(typeof what === "string" ? new RegExp(what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : what); }, 15_000); } catch { throw new Error(`Never saw ${what}:\n${words()}`); } };
    const press = async (name: string) => { const b = await until(`button ${name}`, () => button(name)); await act(async () => { b.click(); }); await flush(); };
    /** This person's own window, with Home up. */
    const be = async (p: typeof asha): Promise<CollabScope> => {
      stop(); await act(async () => { render(null, root); });
      as.call = p.call as Call; localStorage.clear(); readAnew(); resetStatusForTests(); resetCoverForTests(); resetAwayDaysForTests(); resetDiscussionsForTests();
      connection.value = "online"; toasts.value = []; layout.value = { mode: 1, items: [] } as never; apps.value = [app(BOARD, "Board", ["main", "mine"]), app(SCHEDULE, "Schedule", ["main"]), app(DASHBOARD, "Dashboard", ["main"])] as never;
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      await act(async () => { wireStatus(); const a = wireCover(), b = wireAwayDays(); stop = () => { a(); b(); }; render(h("div", {}, h(CoverCard, { quiet: false }), h(AwayDialog, {}), h(ItemDiscussion, {})), root); });
      if (!statusScope.value) throw new Error("no team");
      return statusScope.value;
    };
    const put = async (p: typeof asha, scope: CollabScope, a: string, room: string, id: string, value: unknown) => { const r = await p.call("POST", (teamRoomPath(scope, a, room, "/ops") ?? "").replace(/^\/api\/v1/, ""), { session: "test-session-1", ops: [{ op: "set", id, value }] }) as { applied: unknown[] }; expect(r.applied).toHaveLength(1); };

    // What is Asha's this week: three tasks, a meeting she runs, one she does not, and a week on duty.
    let scope = await be(lead);
    const ws = scope.workspaceId?.split("/")[1] ?? "", now = Date.now(), today = dayAfter(now, 0), tomorrow = dayAfter(now, 1), last = dayAfter(now, 3), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const make = async (title: string, due: string, to: typeof asha) => ((await lead.call("POST", `/portal/${lead.account}/workspaces/${ws}/tasks`, { title, assignee: `user:${to.id}`, due })) as { task: { id: string } }).task.id;
    const venue = await make("Pay the venue", tomorrow, asha), agenda = await make("Send the agenda", dayAfter(now, 2), asha);
    await make("Order chairs", last, asha); await make("Ben's own", tomorrow, ben);
    const at = new Date(`${dayAfter(now, 2)}T10:00`).getTime(), meeting = (title: string, host: typeof asha) => ({ title, kind: "meeting", start: at, end: at + HOUR, host: who(host), attendees: [who(ben), who(asha)] });
    await put(lead, scope, SCHEDULE, "schedule", "launch", meeting("Launch review", asha));
    await put(lead, scope, SCHEDULE, "schedule", "other", meeting("Not hers to run", chen));
    await put(lead, scope, DASHBOARD, "duties", "duty.support", { title: "Support desk", people: [who(asha)], every: "week", start: today, zone, name: "Lead" });

    // 1. She says it once, in Schedule, and asks Ben with what she said there.
    scope = await be(asha);
    await put(asha, scope, SCHEDULE, "schedule-away", `x1~${asha.id}`, { from: today, to: last, name: "Asha", words: "On holiday", cover: who(ben) });
    scope = await be(asha);
    await see("Ben is not told yet that you count on them");
    await press("Ask Ben to cover…");
    await see("Filled in from your days away in Schedule.");
    await see(/Teammates read: “Asha says: On holiday, until .+\. Ben covers”/);
    await press("Ask Ben to cover");
    await see("They have not answered yet");
    // The dialog closes once what is due is kept too: the next person's window must not cut that off.
    await vi.waitFor(async () => { await flush(); expect(document.querySelector(".going-away")).toBeNull(); }, 15_000);

    // 2. Ben is told once, has one list and nothing else, and says yes.
    await be(ben);
    await see(/You cover for Asha until /);
    await see(/3 tasks, 1 meeting and \d duty days? before then/);
    expect(toasts.value.filter((x) => x.text.startsWith("You cover for Asha"))).toHaveLength(1);
    const more = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show all"));
    await act(async () => { more?.click(); });
    const rows = [...document.querySelectorAll(".cover-things .home-row-title")].map((x) => x.textContent);
    expect([...rows].sort()).toEqual(["Launch review", "Order chairs", "Pay the venue", "Send the agenda", "Support desk"]);
    expect(words()).not.toMatch(/Not hers|Ben's own/);
    await press("I’ll cover");
    await see("You said yes");
    await be(asha);
    await see("They said yes");

    // Vic can only look: nothing is offered that would fail, and nothing is asked of them.
    await be(vic);
    await vi.waitFor(() => expect(statusOf(asha.id)).toBeTruthy(), 10_000);
    expect(document.querySelector(".cover")).toBeNull();

    // 3. Chen asks Asha, reads that she is away, and chooses Ben. Nothing was chosen before that press.
    scope = await be(chen);
    await vi.waitFor(() => expect(statusOf(asha.id)).toBeTruthy(), 10_000);
    await act(async () => { openDiscussion({ appId: "dev.mini.canvas", key: "poster", title: "Poster", scope }, { look: true }); });
    const box = await until("Asha in the list", () => [...document.querySelectorAll<HTMLInputElement>('.idisc input[type="checkbox"]')].find((b) => b.closest("label")?.textContent?.startsWith("Asha")));
    await act(async () => { box.click(); });
    await see(/Asha says: On holiday, until .+\. Ben covers/);
    await press("Ask Ben, who covers for Asha");
    expect(button("Ask Ben, who covers for Asha")).toBeUndefined();
    await press("Ask");
    await see("Waiting for Ben");

    // Vic and Gus are told why they cannot read along, and are offered no answer and no ask: either would be refused.
    for (const p of [vic, gus]) {
      const place = await be(p);
      expect(canGoAway.value).toBe(false);
      await act(async () => { openDiscussion({ appId: "dev.mini.canvas", key: "poster", title: "Poster", scope: place }); });
      await see("You are not in this discussion yet");
      for (const name of ["Looks good", "Needs changes…", "Ask again…", "Ask for a look…", "Choose Ben instead"]) expect(button(name)).toBeUndefined();
    }

    // Ben finishes one, takes one on, and writes it down.
    await be(ben);
    const { board } = (await ben.call("GET", `/portal/${ben.account}/workspaces/${ws}/board`)) as { board: { doneColumn?: string; columns: { id: string }[] } };
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${venue}`, { column: board.doneColumn ?? board.columns.at(-1)?.id });
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${agenda}`, { assignee: `user:${ben.id}` });
    await press("Note something for Asha…");
    const note = await until("the note", () => document.querySelector<HTMLTextAreaElement>(".cover-write textarea"));
    await act(async () => { note.value = "The venue is paid."; note.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Keep it for Asha");
    await see("For Asha when they are back");

    // 4. She is back, on another computer, and reads what happened until she has it. A plain member can put it away.
    await be(asha);
    await press("I am back");
    await see("1 done, 1 with Ben now, 1 still yours");
    await see("The venue is paid.");
    await press("Back to work…");
    expect(JSON.stringify(layout.value)).toContain(venue);
    await be(asha);
    await see("1 done, 1 with Ben now, 1 still yours");
    await press("Got it: what came of your tasks");
    await vi.waitFor(async () => { await flush(); expect(document.querySelector(".cover")).toBeNull(); }, 10_000);

    // Nothing is left with Ben, and what Asha asks for next goes to her again.
    await be(ben);
    await lookCover(true); await flush(200);
    expect(document.querySelector(".cover")).toBeNull();
    expect(statusOf(asha.id)).toBeUndefined();
  } finally { stop(); await act(async () => { render(null, root); }); root.remove(); as.call = null; await t.end(); }
}, 240_000);
