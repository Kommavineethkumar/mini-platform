// @vitest-environment happy-dom
// Comments written without a connection, with real people on one Portal (tools/e2e/two-people.ts): two are away and write on the same
// item while a third writes and settles it, one has two windows, and one is taken out of the workspace meanwhile. Opt in:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/waitingComments.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 502); throw new m.HostError(status, { code: status >= 500 ? "upstream_error" : "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { activeTeamScope, entryOf, loadIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { mark, openThread, sendComment, thread } from "./itemThread";
import { connection, contexts, toasts } from "./store";
import { resetWaitingForTests, sendWaiting, waitingComments } from "./waitingComments";

const STORE = "mini.discussions.waiting.v1";

it.skipIf(!process.env.MINI_E2E_BINARY)("everybody's words arrive once, whatever the others did meanwhile", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cy"], apps: [] });
  try {
    const [asha, ben, cy] = ["Asha", "Ben", "Cy"].map((n) => t.of(n)), disk = new Map<string, string>(), item = { appId: "dev.mini.notes", key: "plan", title: "Spring plan" };
    let who = "";
    /** Their Mini, opened anew with what their own computer kept. */
    const be = async (p: typeof asha) => {
      if (who) disk.set(who, localStorage.getItem(STORE) ?? "[]");
      who = p.name; as.call = p.call as Call; localStorage.clear(); localStorage.setItem(STORE, disk.get(who) ?? "[]");
      resetDiscussionsForTests(); thread.value = null; connection.value = "online"; toasts.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      resetWaitingForTests();
      const scope = activeTeamScope.value;
      if (scope) await loadIndex(scope);
      return scope;
    };
    const open = async (p: typeof asha) => {
      const scope = await be(p);
      if (!scope) throw new Error("no team");
      await openThread({ ...item, scope });
      const now = thread.value;
      if (!now) throw new Error("no discussion");
      return now;
    };
    const said = async () => (await open(asha)).messages.map((m) => m.body);
    const says = async (p: typeof asha, ...words: string[]) => { const at = await open(p); connection.value = "reconnecting"; for (const text of words) expect(await sendComment(at, { text, picked: [] })).toEqual({ ok: true, later: true }); };

    expect(await sendComment(await open(asha), { text: "Ready?", picked: [] })).toEqual({ ok: true });
    await says(ben, "Ben one", "Ben two"); await says(cy, "Cy one");
    // Asha goes on without them, and settles it.
    const hers = await open(asha);
    await sendComment(hers, { text: "Then it is settled", picked: [] });
    expect(await mark(thread.value ?? hers, "resolve")).toBeNull();
    expect(await said()).toEqual(["Ready?", "Then it is settled"]);

    // Ben is back, in two windows that both have what he wrote.
    await be(ben);
    const both = localStorage.getItem(STORE) ?? "";
    await sendWaiting();
    expect([waitingComments.value, toasts.value.map((x) => x.text)]).toEqual([[], ["2 comments you wrote offline are sent."]]);
    disk.set("Ben", both); who = ""; await be(ben);
    expect(waitingComments.value).toHaveLength(2);
    await sendWaiting();
    await be(cy); await sendWaiting();
    expect(waitingComments.value).toEqual([]);
    expect(await said()).toEqual(["Ready?", "Then it is settled", "Ben one", "Ben two", "Cy one"]);
    const scope = activeTeamScope.value;
    expect(scope && entryOf({ ...item, scope })).toMatchObject({ lastSeq: 5, count: 5, last: { id: cy.id } });

    // Cy writes once more, and is taken out of the workspace before it goes.
    await says(cy, "Cy two");
    await t.admin("DELETE", `/workspaces/${t.workspace}/members/${cy.id}`);
    await vi.waitFor(async () => { await cy.call("POST", `/accounts/${cy.account}/refresh`, {}).catch(() => {}); expect(JSON.stringify(await cy.call("GET", "/contexts"))).not.toContain('"Studio"'); }, { timeout: 15_000, interval: 300 });
    await be(cy); await sendWaiting();
    expect(waitingComments.value.map((w) => [w.text, w.why])).toEqual([["Cy two", "You are no longer in this workspace."]]);
    expect(await said()).toHaveLength(5);
  } finally { as.call = null; await t.end(); }
}, 120_000);
