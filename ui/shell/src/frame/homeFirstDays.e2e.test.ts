// @vitest-environment happy-dom
// The first days of a project as two people see them on Home, on one real Portal (tools/e2e/two-people.ts): every card of a first day is up
// and looks for itself, and the style sheets decide which of them show. At most one suggestion shows at a time, and nobody is told of
// their own doing.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/frame/homeFirstDays.e2e.test.ts
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { h, render, type FunctionComponent } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, shellApps: () => Promise.resolve([]), portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { resetComingForTests } from "../state/comingStore";
import { resetCoverForTests } from "../state/coverStore";
import { freeTasks } from "../state/firstDay";
import { giveFirstDay, readFirstDay, resetFirstDayForTests } from "../state/firstDayStore";
import { keepSteps, resetStepsForTests, tick } from "../state/firstStepsStore";
import { handWork, readWork } from "../state/handWorkDo";
import { workOf } from "../state/handWork";
import { resetHandForTests } from "../state/handWorkStore";
import { activeTeamScope } from "../state/itemDiscussions";
import { kickOff, readKick, resetKickForTests } from "../state/kickOffStore";
import { resetNewHereForTests } from "../state/newHereStore";
import { readAnew } from "../state/sameRead";
import { makeStarter } from "../state/starterMake";
import { dayKey, planStarter, STARTER_SETS } from "../state/starterSets";
import { resetStartersForTests } from "../state/starters";
import { apps, connection, contexts, status } from "../state/store";
import { resetTeamAppsForTests } from "../state/teamAppsStore";
import { resetShelfForTests } from "../state/teamShelf";
import { tellMissing } from "../state/stepsMissingStore";
import { resetWeekForTests } from "../state/weekInStore";
import { resetAskForTests } from "../state/whoToAskStore";
import { readWrap, wrapUp } from "../state/wrapUpDo";
import { resetWrapForTests } from "../state/wrapUpStore";
import { ComingCard } from "./ComingCard";
import { CoverCard } from "./CoverCard";
import { FinishedCard, ReadyCard } from "./FinishedCard";
import { FirstDayCard } from "./FirstDayCard";
import { FirstStepsCard } from "./FirstStepsCard";
import { HandedWorkCard } from "./HandedWorkCard";
import { KickOffCard, KickReadyCard } from "./KickOffCard";
import { NewHereCard } from "./NewHereCard";
import { StarterCard } from "./StarterCard";
import { TeamAppsCard } from "./TeamAppsCard";
import { WeekInCard } from "./WeekInCard";
import { WorkLeftCard } from "./WorkLeftCard";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule", "dev.mini.canvas"];
/** As Home has them (Home.tsx). */
const CARDS = [NewHereCard, CoverCard, HandedWorkCard, FinishedCard, KickOffCard, FirstStepsCard, FirstDayCard, WorkLeftCard, ReadyCard, ComingCard, WeekInCard, TeamAppsCard, KickReadyCard, StarterCard] as unknown as FunctionComponent<{ quiet?: boolean }>[];
const SUGGESTS = ".ready-place, .coming, .week-in, .team-apps, .kick-ready, .starter-offer";
/** The rules of the cards that take another one off Home. */
const HIDES = ["newHere", "firstSteps", "firstDay", "handWork", "wrapUp", "kickOff", "coming", "weekIn", "teamApps", "nextThing"].flatMap((f) => { try { return [...readFileSync(`${__dirname}/${f}.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|\})\s*([^{}]*~[^{}]*)\{\s*display:\s*none;?\s*\}/g)].map((m) => m[1].trim()); } catch { return []; } });

it.skipIf(!process.env.MINI_E2E_BINARY)("a project from its first hour to a hand-over, on the Home of both", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: APPS, project: "Launch" });
  const root = document.body.appendChild(document.createElement("div")), kept = new Map<string, string>();
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), me = { id: asha.id, name: "Asha" }, him = { id: ben.id, name: "Ben" };
    status.value = { ...(status.value ?? {}), startedAt: 1 } as never;
    let now = "";
    const be = async (p: typeof asha) => {
      await act(async () => { render(null, root); });
      if (now) kept.set(now, JSON.stringify({ ...localStorage })); // each has a computer of their own
      now = p.id; localStorage.clear(); for (const [k, v] of Object.entries(JSON.parse(kept.get(now) ?? "{}") as Record<string, string>)) localStorage.setItem(k, v);
      as.call = p.call as Call; readAnew();
      for (const reset of [resetShelfForTests, resetStartersForTests, resetNewHereForTests, resetStepsForTests, resetFirstDayForTests, resetComingForTests, resetWeekForTests, resetHandForTests, resetKickForTests, resetWrapForTests, resetCoverForTests, resetTeamAppsForTests, resetAskForTests]) reset();
      connection.value = "online";
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    /** What shows on the Home of whoever is there, a line for each card. */
    const home = async () => {
      await act(async () => { render(h("div", {}, CARDS.map((C) => h(C, { quiet: false }))), root); });
      await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
      const gone = new Set(HIDES.flatMap((q) => [...root.querySelectorAll(q)])), shown = [...(root.firstElementChild?.children ?? [])].filter((c) => !gone.has(c));
      expect(shown.filter((c) => c.matches(SUGGESTS)).length).toBeLessThanOrEqual(1);
      return shown.map((c) => c.querySelector("h2, h3, strong, b, p")?.textContent ?? c.textContent);
    };
    const press = async (words: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent === words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 300)); }); };

    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1], portal = (p: typeof asha, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const { project } = (await portal(asha, "POST", `workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    const goTo = async (p: typeof asha) => {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    };
    await goTo(asha);
    // Asha alone, in a project with nothing in it; then with a set, but no word on what it is for.
    scope = await be(asha);
    expect(await home()).toEqual(["Nothing is in Atlas yet"]);
    const plan = planStarter(STARTER_SETS[0], { name: "Atlas", date: dayKey(Date.now() + 40 * 864e5), now: Date.now() }) ?? [];
    await makeStarter(scope, STARTER_SETS[0], "Atlas", plan);
    await keepSteps(scope, [{ id: "a", text: "Read the brief" }, { id: "b", text: "Say hello" }], null);
    await be(asha);
    expect(await home()).toEqual(["Nothing says what Atlas is for yet"]);

    // Ben is added: that comes before what is missing. She says what it is for and gets him started, and her Home is quiet.
    await portal(asha, "POST", `projects/${project.id}/members`, { userId: ben.id, role: "member" }); await goTo(ben);
    scope = await be(asha);
    expect(await home()).toEqual(["Ben joined Atlas"]);
    await kickOff(scope, await readKick(scope), { aim: "A new site", due: "2099-02-01" }, null);
    const day = await readFirstDay(scope), free = freeTasks(day.board).shown, to = day.members.find((m) => m.userId === ben.id);
    if (!to) throw new Error("no Ben");
    await giveFirstDay(scope, to, { task: free[0], words: "Ask me anything" });
    await be(asha);
    expect(await home()).toEqual([]);

    // Ben finds the welcome with his first task and her words, and the steps with it. What started before he came waits until Got it.
    await be(ben);
    expect(await home()).toEqual(["Welcome to Atlas", "First steps in Atlas"]);
    expect(root.textContent).toContain("Ask me anything"); expect(root.textContent).toContain(free[0].title);
    await press("Got it");
    expect(await home()).toEqual(["Atlas has started", "First steps in Atlas"]);
    await press("Got it");
    expect(await home()).toEqual(["First steps in Atlas"]);
    await act(async () => { await tick("a", true); await tick("b", true); });
    expect(await home()).toEqual(["You have done the first steps in Atlas"]);
    scope = activeTeamScope.value as typeof scope; await tellMissing(scope, "Where the logo files are");

    // Asha hears what was missing, and hands her work to him. He finds it with her note.
    scope = await be(asha);
    expect(await home()).toEqual(["Ben missed something in your first steps"]);
    // Then that he has done them all, which waited behind it.
    await press("Put it away");
    expect(await home()).toEqual(["Ben has done the first steps in Atlas"]);
    await press("Got it");
    expect(await home()).toEqual([]);
    const { tasks } = (await portal(asha, "GET", `projects/${project.id}/board`)) as { tasks: { id: string; assignee: string | null }[] }, hers = tasks.find((x) => !x.assignee);
    await portal(asha, "PATCH", `tasks/${hers?.id}`, { assignee: `user:${asha.id}` });
    const work = await readWork(scope);
    await handWork(scope, me, him, workOf(asha.id, { board: work.board, talks: work.talks ?? [], topics: work.ask?.topics ?? [] }, (d) => d), "The plan is half done.");
    await be(ben);
    expect(await home()).toEqual(["Asha handed work over to you"]);
    await press("Got it");

    // And the end of it: Asha wraps it up, and Ben reads her last words.
    scope = await be(asha);
    const w = await readWrap(scope, (d) => d);
    await wrapUp(scope, w.facts, "We made it.", null);
    await be(ben);
    expect(await home()).toEqual(["Atlas is finished"]);
  } finally { await act(async () => { render(null, root); }); await t.end(); }
}, 180_000);
