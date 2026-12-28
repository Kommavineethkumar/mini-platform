// @vitest-environment happy-dom
// The apps a team made in a week's recap, with three real people on one Portal (tools/e2e/two-people.ts) and two of Builder's ready-made
// apps: one shares the recap, everybody reads the week with their own access, and who may not open an app learns nothing of it.
// Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/madeWeek.e2e.test.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import type { CollabScope, ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { req } from "../api/client";
import { resetAppRecordsForTests } from "./appRecords";
import { readApp, sayRole, type RolesSheet } from "./appRolesStore";
import { readTeamRoom, teamRoomPath, writeCoreRoom } from "./coreRooms";
import { resetGoalsForTests } from "./goalsStore";
import { activeTeamScope } from "./itemDiscussions";
import { isQuiet } from "./madeWeek";
import { readMade, resetMadeForTests, type MadeRead } from "./madeWeekStore";
import { PROJECT_APPS, workspaceOf } from "./projectApps";
import { moveOps } from "./projectAppsModel";
import { connection, contexts } from "./store";
import { dayKey } from "./starterSets";
import { weekKey } from "./weekRecap";
import { readWeek, resetWeekForTests, shareRecap } from "./weekRecapStore";

const DESK = "local.livedesk", GEAR = "local.liveequipment", desk = "livedesk", gear = "liveequipment";
/** Builder's own code makes them, in a process of its own: here it would take this page's DOM for Mini's window. */
const packages = (ids: string[], dir: string): string[] => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e",
  `import { madePackages } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, "../../../../tools/team-live.mjs")).href)}; console.log(JSON.stringify((await madePackages(${JSON.stringify(ids)}, ${JSON.stringify(dir)})).map((m) => m.file)));`], { encoding: "utf8" })) as string[];
/** Added, finished and late, by app and kind of record. */
const said = (r: MadeRead) => { expect(r.missed).toBe(false); return Object.fromEntries(r.parts.map((p) => [p.appName, Object.fromEntries(p.kinds.map(({ kind, week }) => { expect(isQuiet(week)).toBe(false); return [kind.many, [week.added, week.finished, week.late].map((x) => x.map((i) => i.name))]; }))])); };

const LINES = { goals: [], done: [], decided: [], open: [] }, NOW = Date.now(), WEEK = weekKey(NOW), session = "e2e-week";
type Team = Awaited<ReturnType<typeof team>>;
/** Every person has a computer of their own, which knows nothing of what another one found out. */
const be = async (t: Team, name: string) => {
  const p = t.of(name);
  as.call = p.call as Call; localStorage.clear(); resetGoalsForTests(); resetWeekForTests(); resetMadeForTests(); resetAppRecordsForTests();
  connection.value = "online"; contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
  const scope = activeTeamScope.value, whole = scope && workspaceOf(contexts.value, scope);
  if (!scope || !whole) throw new Error("no workspace");
  return { scope, whole };
};
const put = async (scope: CollabScope, app: string, room: string, all: Record<string, unknown>) => {
  const r = (await req("POST", teamRoomPath(scope, app, room, "/ops") ?? "", { session, ops: Object.entries(all).map(([id, value]) => ({ op: "set", id, value })) })) as { rejected?: unknown[] };
  expect(r.rejected ?? []).toEqual([]);
};
/** Asha shares a lamp to fix and paper that is late in one app, and a camera in the other. */
const fill = async (whole: CollabScope) => {
  for (const [app, key] of [[DESK, desk], [GEAR, gear]]) await put(whole, app, `${key}.sharing`, { sharing: { v: 1, on: true, by: { id: whole.self?.id, name: "Asha" } } });
  await put(whole, DESK, `${desk}.t-requests`, { r1: { request: "Fix the lamp", status: "New", createdAt: NOW }, r2: { request: "Order paper", status: "New", createdAt: NOW - 30 * 86_400_000, due: dayKey(NOW - 86_400_000) } });
  await put(whole, GEAR, `${gear}.t-items`, { i1: { name: "Camera", createdAt: NOW } });
};
const people = [{ name: "Asha", role: "admin" as const }, "Ben", { name: "Vera", role: "viewer" as const }];
const start = async (project?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-made-week-")), t = await team({ people, apps: [], ...(project ? { project } : {}) });
  const end = async () => { await t.end(); rmSync(dir, { recursive: true, force: true }); };
  try { for (const file of packages(["desk", "equipment"], dir)) for (const p of t.people) await p.install(file); } catch (e) { await end(); throw e; }
  return { t, end };
};

it.skipIf(!process.env.MINI_E2E_BINARY)("a recap tells each person what the week brought in the made apps that they may open", async () => {
  const { t, end } = await start();
  try {
    const { scope: asha } = await be(t, "Asha");
    await fill(asha);
    const sheet: RolesSheet = { scope: asha, appId: GEAR, name: "Equipment log", key: gear };
    expect(await sayRole(sheet, await readApp(sheet), "none", { id: t.of("Ben").id, name: "Ben" })).toBeNull();
    await put(asha, DESK, `${desk}.t-requests`, { r1: { request: "Fix the lamp", status: "Done", createdAt: NOW } });

    const all = await readMade(asha, WEEK, null);
    expect(said(all)).toMatchObject({ "Request desk": { requests: [["Fix the lamp"], ["Fix the lamp"], ["Order paper"]] }, "Equipment log": { items: [["Camera"], [], []] } });
    await shareRecap(asha, WEEK, { words: "", lines: LINES, made: all.parts.map((p) => p.mark) }, null);

    // What everybody can read says nothing of the apps.
    const raw = JSON.stringify((await readTeamRoom(asha, "core", "goals")).map((e) => e.value));
    expect(raw).toContain(all.parts[0].mark);
    for (const word of ["desk", "Desk", "quipment", "Camera", "lamp", "items"]) expect(raw).not.toContain(word);

    // Ben may not open one of them, and it is not there for him: not in the recap, and not among what he could put in one.
    const { scope: ben } = await be(t, "Ben"), his = (await readWeek(ben)).recaps[0];
    expect(his).toMatchObject({ week: WEEK, by: "Asha", made: all.parts.map((p) => p.mark) });
    for (const only of [his.made, null]) expect(Object.keys(said(await readMade(ben, WEEK, only)))).toEqual(["Request desk"]);

    // Vera, who only looks, sees what stands in it now.
    const { scope: vera } = await be(t, "Vera");
    expect(said(await readMade(vera, WEEK, (await readWeek(vera)).recaps[0].made))).toEqual(said(all));
  } finally { await end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("the recap of a project offers the apps that were put into it", async () => {
  const { t, end } = await start("Launch");
  try {
    const { scope: asha, whole } = await be(t, "Asha");
    expect([asha.kind, whole.kind]).toEqual(["project", "workspace"]);
    await fill(whole);
    expect(said(await readMade(asha, WEEK, null))).toEqual({});
    await writeCoreRoom(whole, PROJECT_APPS, session, moveOps([{ project: asha.projectId ?? "", app: DESK, on: true }]));
    resetMadeForTests();
    const all = await readMade(asha, WEEK, null);
    expect(said(all)).toEqual({ "Request desk": { requests: [["Fix the lamp"], [], ["Order paper"]] } });
    await shareRecap(asha, WEEK, { words: "", lines: LINES, made: all.parts.map((p) => p.mark) }, null);

    const { scope: ben } = await be(t, "Ben");
    expect(said(await readMade(ben, WEEK, (await readWeek(ben)).recaps[0].made))).toEqual(said(all));
  } finally { await end(); }
}, 120_000);
