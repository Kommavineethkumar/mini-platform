// A session found by its title in Mini's launcher.
import { createTestHost } from "@mini/sdk/testing";
import { collabScopeKey } from "@mini/types/collab";
import { checkLauncherScreen, launcherActionAllowed, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readInvite } from "../src/invite";
import worker from "../src/worker";

const by = { id: "sam", name: "Sam Lee" };
const session = (title: string, at: number, more = {}) => ({ value: { title, kind: "brainstorm", by, at, ...more }, seq: at, by: "sam", at });
const TEAM = { account: "acc", org: "org", workspace: "acc/ws" };
const list = (key: string, entries: Record<string, unknown>) => Object.fromEntries(Object.entries(entries).map(([id, v]) => [`collab/v1/${key}/sessions/e/${id}`, v]));
const team = `t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "acc/ws" })}`, project = `t/${collabScopeKey("project", { account: "acc", orgId: "org", workspaceId: "acc/ws", projectId: "acc/p1" })}`;
const kv = {
  ...list("p", { c1: session("Names for the app", 1), c2: { tomb: true, seq: 9, by: "sam", at: 9 } }),
  ...list(team, { c3: session("Launch ideas", 1), c4: session("Launch review", 2, { starts: Date.now() - 1000, ends: Date.now() + 60_000 }), odd: { value: { title: "" }, seq: 1 } }),
  ...list(project, { c5: session("Project plan", 1) }),
};
const ask = async (context: { workspace: string }, o: object = {}, more: Record<string, unknown> = {}) => {
  const out = await createTestHost({ manifest, context, kv: { ...kv, ...more }, actor: { kind: "user" } }).run(worker, "creative.launcher.sessions.v1", { query: "launch" }, o) as unknown as { items: LauncherItem[] };
  expect(checkLauncherScreen(out)).toBeNull();
  return out.items;
};

describe("sessions in the launcher", () => {
  it("are those of the place in front, the one that is on first, and Return opens one from the live list", async () => {
    expect(launcherSearchOf(manifest)?.action).toBe("creative.launcher.sessions.v1");
    const items = await ask(TEAM);
    expect(items.map((i) => [i.title, i.subtitle, i.tags?.[0]?.text])).toEqual([["Launch review", "Brainstorm", "On now"], ["Launch ideas", "Brainstorm", undefined]]);
    const first = items[0]?.actions?.[0];
    if (first?.do !== "open") throw new Error("not an open");
    expect(launcherActionAllowed(manifest, first)).toBe(true);
    // The id alone: opening it never writes to the list, and a session that has gone is said to be gone.
    expect(readInvite(first.params)).toEqual({ session: "c4", place: null });
    expect((await ask({ ...TEAM, project: "acc/p1" } as never)).map((i) => i.title)).toEqual(["Project plan"]);
    expect((await ask({ workspace: "local:ws_1" })).map((i) => i.title)).toEqual(["Names for the app"]);
  });
  it("say nothing of who is in them, and nothing to anyone but the person", async () => {
    expect(JSON.stringify(await ask(TEAM))).not.toContain("Sam");
    for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }]) expect(await ask(TEAM, who)).toEqual([]);
  });
  it("are gone once the person was taken out of the place", async () => {
    expect(await ask(TEAM, {}, { [`collab/v1/${team}/sessions/access-removed`]: true })).toEqual([]);
  });
});
