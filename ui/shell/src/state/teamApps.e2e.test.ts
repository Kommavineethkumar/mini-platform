// @vitest-environment happy-dom
// Apps the team works in, with two real people on one Portal (tools/e2e/two-people.ts): Asha keeps a board for the team, Ben does not
// have that app, is offered it, and has it after one press. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/teamApps.e2e.test.ts
import { expect, it, vi } from "vitest";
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
  return { ...m, req, api: { ...m.api,
    portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body),
    shellApps: () => req("GET", "/api/v1/apps?context=current&view=slim"), catalog: () => req("GET", "/api/v1/catalog?context=current"),
    install: (source: unknown, { trustFirstParty, ...scope }: { kind: string; trustFirstParty?: boolean }) => req("POST", "/api/v1/apps/install", { source, scope, trustFirstParty }),
  } };
});

import { resetBundledAppsForTest } from "./bundledApps";
import { activeTeamScope } from "./itemDiscussions";
import { appById, connection, contexts, refreshApps, toasts } from "./store";
import { resetActivityForTests } from "./teamActivity";
import { addTeamApps, appsOffered, lookTeamApps, resetTeamAppsForTests } from "./teamAppsStore";
import { keepQuietly, loadShelf, resetShelfForTests } from "./teamShelf";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes";

it.skipIf(!process.env.MINI_E2E_BINARY)("somebody without an app the team works in is offered it, and has it after one press", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [BOARD, NOTES], project: "Launch" });
  try {
    const be = async (p: ReturnType<typeof t.of>) => {
      as.call = p.call as Call; localStorage.clear(); toasts.value = [];
      resetShelfForTests(); resetActivityForTests(); resetBundledAppsForTest(); resetTeamAppsForTests();
      connection.value = "online"; contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      await refreshApps();
      const scope = activeTeamScope.value; if (!scope) throw new Error("no team");
      return scope;
    };
    const ben = t.of("Ben");
    await ben.call("DELETE", `/apps/${BOARD}?scope=user`);

    const hers = await be(t.of("Asha"));
    expect(await keepQuietly(hers, { appId: BOARD, viewId: "main", key: "task/t1", title: "Launch plan" })).toBe("put");
    lookTeamApps(); await loadShelf(hers); lookTeamApps();
    expect(appsOffered.value).toEqual([]);

    const his = await be(ben);
    expect(appById.value.has(BOARD)).toBe(false);
    await loadShelf(his); lookTeamApps();
    await vi.waitFor(() => expect(appsOffered.value).toMatchObject([{ id: BOARD, things: ["Launch plan"] }]), 10_000);
    await addTeamApps();
    expect(toasts.value.map((x) => x.text)).toEqual([`Added ${appById.value.get(BOARD)?.manifest.name}`]);
    expect(appsOffered.value).toEqual([]);
    const now = (await ben.call("GET", "/apps?context=current")) as { id: string; enabled: boolean }[];
    expect(now.find((a) => a.id === BOARD)?.enabled).toBe(true);
  } finally { await t.end(); }
}, 180_000);
