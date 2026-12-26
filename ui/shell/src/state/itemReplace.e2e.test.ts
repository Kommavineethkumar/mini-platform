// @vitest-environment happy-dom
// A decision in the place of an earlier one, with real people on one Portal (tools/e2e/two-people.ts): Asha decides, Ben replaces it, both
// read what it was before, and two people who replace the same one at once lose neither. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/itemReplace.e2e.test.ts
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

import { activeTeamScope, entryOf, loadIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { decide, openThread, sendWords, thread, undecide } from "./itemThread";
import { connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("a decision takes the place of another for everyone, says what it was before, and gives the place back", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: [] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const nameOf = (a: string) => (a === `user:${ben.id}` ? "Ben" : "Asha");
    const onScreen = () => { const on = thread.value; if (!on) throw new Error("no discussion"); return on; };
    /** This person, with the note's discussion open. */
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetDiscussionsForTests(); thread.value = null; connection.value = "online";
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      await loadIndex(scope);
      await openThread({ scope, appId: "dev.mini.notes", key: "plan", title: "Spring plan" });
      return onScreen();
    };
    const says = async (p: typeof asha, body: string) => {
      const said = await sendWords(await be(p), [], body, `c-${body.length}-${p.id.slice(-6)}`, () => {});
      expect(said).toMatchObject({ ok: true });
      const on = onScreen(), m = on.messages.find((x) => x.body === body);
      if (!m) throw new Error("not said");
      return { on, m };
    };
    const reads = async (p: typeof asha) => (entryOf((await be(p)).item)?.decided ?? []).map((d) => [d.text, d.by.name, d.was?.text, d.was?.by.name]);

    const first = await says(asha, "Ship on Friday.");
    expect(await decide(first.on, first.m, nameOf)).toBeNull();
    const second = await says(ben, "Friday is a holiday. Ship on Monday.");
    expect(await decide(second.on, second.m, nameOf, { instead: first.m.id })).toBeNull();
    const now = [["Friday is a holiday. Ship on Monday.", "Ben", "Ship on Friday.", "Asha"]];
    expect([await reads(asha), await reads(ben)]).toEqual([now, now]);

    // Asha has replaced it too, from an index that is behind: hers is one more, and Ben's stays as it is.
    const third = await says(asha, "Print 500 copies.");
    expect(await decide(third.on, third.m, nameOf, { instead: first.m.id })).toBeNull();
    expect(await reads(ben)).toEqual([["Print 500 copies.", "Asha", undefined, undefined], ...now]);

    // Her Undo would bring back the one that Ben replaced: it says so, and changes nothing.
    expect(await undecide(await be(asha), third.m.id, { ...third.m, id: first.m.id, text: "Ship on Friday.", by: { id: asha.id, name: "Asha" } })).toContain("moment ago");
    expect(await reads(ben)).toHaveLength(2);

    // Ben takes his back, and Asha's first one stands again, in her name.
    const his = await be(ben), old = entryOf(his.item)?.decided?.find((d) => d.id === second.m.id)?.was;
    expect(old?.id).toBe(first.m.id);
    expect(await undecide(his, second.m.id, old)).toBeNull();
    expect(await reads(asha)).toEqual([["Print 500 copies.", "Asha", undefined, undefined], ["Ship on Friday.", "Asha", undefined, undefined]]);
  } finally { as.call = null; await t.end(); }
}, 120_000);
