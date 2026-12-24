// @vitest-environment happy-dom
// What Home asks the Portal for in a project where nothing is up: every card looks, and what several of them need is asked for once.
import { expect, it, vi } from "vitest";
import { h, render, type FunctionComponent } from "preact";
import { act } from "preact/test-utils";
import { apps, connection, contexts, handleEvent, status } from "../state/store";
import { startersIn } from "../state/coreRooms";
import { shared } from "../state/sameRead";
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

const seen = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const ask = async (method: string, path: string) => {
    seen.calls.push(`${method} ${decodeURIComponent(path)}`); await new Promise((r) => setTimeout(r, 5));
    if (path.includes("members")) return { members: [{ userId: "u_me", name: "Asha", role: "owner" }, { userId: "u_ben", name: "Ben", role: "member" }] };
    return path.includes("rooms") ? { head: 1, entries: {} } : {};
  };
  return { ...m, req: ask, api: { ...m.api, portal: (_account: string, method: string, path: string) => ask(method, path), shellApps: () => Promise.resolve([]) } };
});

const CARDS = [NewHereCard, CoverCard, HandedWorkCard, FinishedCard, KickOffCard, FirstStepsCard, FirstDayCard, WorkLeftCard, ReadyCard, ComingCard, WeekInCard, TeamAppsCard, KickReadyCard, StarterCard] as unknown as FunctionComponent<{ quiet?: boolean }>[];
const asked = (part: string) => seen.calls.filter((c) => c.includes(part));

it("asks once for the room and the people that several cards need, and anew after somebody else's change", async () => {
  shared.afterMs = 250; connection.value = "online"; status.value = { ...(status.value ?? {}), startedAt: 1 } as never;
  apps.value = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule"].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws", project: "p1" }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Asha" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [{ id: "p1", name: "Atlas", role: "member" }] }] }] }] } as never;
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h("div", {}, CARDS.map((C) => h(C, { quiet: false }))), root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(asked("project/p1/starters?")).toHaveLength(1);
  expect(asked("p1/members")).toHaveLength(1);
  expect(seen.calls.length).toBeLessThanOrEqual(13);

  const scope = { account: "acc", orgId: "org", workspaceId: "acc/ws", projectId: "p1", kind: "project", key: "k", self: { id: "u_me", name: "Asha" } } as never;
  seen.calls = [];
  const before = startersIn(scope); handleEvent({ type: "portal.collab.ops", at: 1 } as never);
  await Promise.all([before, startersIn(scope), startersIn(scope)]);
  expect(asked("/starters?")).toHaveLength(2);
  await act(async () => { render(null, root); });
});
