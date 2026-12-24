// @vitest-environment happy-dom
// "Meet your team" with two people on one Portal (tools/e2e/two-people.ts): Asha writes a few words about herself from a project, Ben
// reads them in his workspace and finds her in the command bar, nobody can write in her name, and Undo takes her words back. Opt in:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/about.e2e.test.ts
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
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { starterPaletteCommands } from "../frame/starterCommands";
import { aboutId, aboutValue } from "./aboutPeople";
import { aboutOf, abouts, crew, keepAbout, lastSaid, lookAbout, notSaidYet, resetAboutForTests, teamScope, undoAbout } from "./aboutStore";
import { teamRoomPath, writeCoreRoom } from "./coreRooms";
import { dropEvent, putEvent, readTimes } from "./firstDayStore";
import { helloEvent, helloTimes } from "./firstDayTimes";
import { connection, contexts, toasts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("one writes, the other reads", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: ["dev.mini.schedule"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; resetAboutForTests(); connection.value = "online"; toasts.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = teamScope.value;
      if (!scope) throw new Error("no team");
      await lookAbout(true);
      return scope;
    };
    let scope = await be(asha);
    expect([scope.kind, abouts.value, notSaidYet.value, lastSaid(scope)]).toEqual(["workspace", [], true, null]);
    expect(crew.value?.map((m) => m.name).sort()).toEqual(["Asha", "Ben", "Operator"]);
    const hours = { from: 540, to: 1020, zone: "Asia/Kolkata" };
    const kept = await keepAbout(scope, { does: "Billing", reach: "Call me", hours }, null);
    expect([notSaidYet.value, lastSaid(scope)]).toEqual([false, { at: scope.label.workspace, said: { does: "Billing", reach: "Call me", hours } }]);
    // An old window of hers does not write over it.
    await expect(keepAbout(scope, { does: "Old" }, null)).rejects.toThrow("You changed this somewhere else");

    scope = await be(ben);
    expect([notSaidYet.value, lastSaid(scope)]).toEqual([true, null]);
    expect(aboutOf(asha.id)).toMatchObject({ name: "Asha", does: "Billing", reach: "Call me", hours });
    expect(starterPaletteCommands().filter((r) => r.name.startsWith("starter.mate:")).map((r) => [r.title, r.sub])).toEqual([["About Asha", "Billing"]]);
    // What Ben writes under her name is his, and is not read as hers.
    await writeCoreRoom(scope, "about", "ben", [{ op: "set", id: aboutId(asha.id), value: aboutValue({ does: "Nothing" }, "Asha") }]).catch(() => null);
    await lookAbout(true);
    expect(aboutOf(asha.id)?.does).not.toBe("Nothing");
    const own = await keepAbout(scope, { note: "New here" }, null);
    await undoAbout(scope, own);
    expect(toasts.value.at(-1)?.text).toBe("What you say about yourself is as it was");
    await lookAbout(true);
    expect(aboutOf(ben.id)).toBeUndefined();

    // A time with Asha goes in the workspace's Schedule, is in the way of the next one, and Undo leaves what she moved.
    const cal = async () => { const r = await readTimes(scope); return { ...r, slots: helloTimes({ ...r, me: { id: ben.id, name: "Ben" }, them: { id: asha.id, name: "Asha", hours }, now: Date.now() }).slots }; };
    const [free] = (await cal()).slots, slot = { start: free.start, end: free.end }, event = helloEvent({ me: { id: ben.id, name: "Ben" }, them: { id: asha.id, name: "Asha" }, slot, words: "", title: "Invoices", live: false });
    const put = await putEvent(scope, event);
    expect((await cal()).slots.some((s) => s.start < slot.end && s.end > slot.start)).toBe(false);
    expect([await dropEvent(scope, put), (await cal()).events.length]).toEqual([true, 0]);
    const moved = await putEvent(scope, event);

    scope = await be(asha);
    await as.call?.("POST", teamRoomPath(scope, "dev.mini.schedule", "schedule", "/ops")?.replace(/^\/api\/v1/, "") ?? "", { session: "asha", ops: [{ op: "set", id: moved.id, value: { ...event, end: event.end + 9e5 }, ifSeq: moved.seq }] });
    expect([await dropEvent(scope, moved), (await cal()).events.length]).toEqual([false, 1]);
    // Somebody wrote under her name since, so her Undo leaves it; she can write hers again.
    await undoAbout(scope, kept);
    expect(toasts.value.at(-1)?.text).toBe("You have changed it since, so it stays as it is");
    await keepAbout(scope, { does: "Billing again" }, null);
    expect(aboutOf(asha.id)?.does).toBe("Billing again");
  } finally { await t.end(); }
}, 120_000);
