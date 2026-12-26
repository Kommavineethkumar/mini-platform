// @vitest-environment happy-dom
// What each guest can open, on one real Portal (tools/e2e/two-people.ts): what the list says of a guest is held against what the Portal
// then lets that guest read, before, after and once it is undone. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/guests.e2e.test.ts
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

import { teamScope } from "./aboutStore";
import { endStays, guestsScope, readGuests } from "./guestsStore";
import { connection, contexts, toasts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("says what a guest can open, ends it, and puts it back, as the Portal has it", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Gia", role: "guest" }], apps: [], project: "Launch" });
  try {
    connection.value = "online";
    const be = async (name: string) => {
      const p = t.of(name);
      as.call = p.call as Call;
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      return guestsScope.value;
    };
    // An admin of the workspace does not run the organisation: not every place in it is theirs to read, so they are not offered it.
    expect([await be("Asha"), teamScope.value?.kind]).toEqual([null, "workspace"]);
    await t.admin("PATCH", `/orgs/${t.org}/members/${t.of("Asha").id}`, { role: "admin" });
    const acme = await be("Asha");
    if (!acme) throw new Error("Asha runs Acme and is not offered its guests");

    const gia = t.of("Gia"), said = async () => (await readGuests(acme)).map((g) => [g.name, g.stays.map((s) => s.place.name)]);
    /** What the Portal lets Gia read, asked as Gia. */
    const opens = async () => {
      const can = (path: string) => gia.call("GET", `/portal/${gia.account}/${path}`).then(() => true, () => false);
      return { Studio: await can(`workspaces/${t.workspace}`), Launch: await can(`projects/${t.project}`) };
    };
    expect(await said()).toEqual([["Gia", ["Studio", "Launch"]]]);
    expect(await opens()).toEqual({ Studio: true, Launch: true });

    const [before] = await readGuests(acme);
    await endStays(acme, before, [before.stays[0]]);
    expect(await said()).toEqual([["Gia", ["Launch"]]]);
    expect(await opens()).toEqual({ Studio: false, Launch: true });
    toasts.value.at(-1)?.onAction?.();
    await vi.waitFor(async () => expect(await readGuests(acme)).toEqual([before]));

    await endStays(acme, before, before.stays);
    expect(await said()).toEqual([["Gia", []]]);
    expect(await opens()).toEqual({ Studio: false, Launch: false });
    toasts.value.at(-1)?.onAction?.();
    await vi.waitFor(async () => expect(await readGuests(acme)).toEqual([before]));
    expect(await opens()).toEqual({ Studio: true, Launch: true });

    // Somebody who does not run it is offered nothing, and would be refused.
    expect(await be("Ben")).toBeNull();
    await endStays(acme, before, before.stays);
    expect(await opens()).toEqual({ Studio: true, Launch: true });
  } finally { await t.end(); }
}, 90_000);
