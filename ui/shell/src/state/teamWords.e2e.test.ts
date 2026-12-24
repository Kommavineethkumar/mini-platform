// @vitest-environment happy-dom
// A team's own words, with two people on one Portal (tools/e2e/two-people.ts): Ben asks what a word means, Asha is told and explains it,
// Ben reads it, also from a project. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/teamWords.e2e.test.ts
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

import { connection, contexts, toasts } from "./store";
import { explained, waiting } from "./teamWords";
import { addWords, askWord, keepWord, lookWords, resetWordsForTests, takeOut, teamWords, undoWords, wordsScope } from "./teamWordsStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("one asks, the other explains, and both look it up", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetWordsForTests(); connection.value = "online"; toasts.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = wordsScope.value;
      if (!scope) throw new Error("no team");
      await lookWords(true);
      return scope;
    };
    // Both are in the project; the words are the workspace's.
    let scope = await be(ben);
    expect([contexts.value?.active.project !== undefined, scope.kind]).toEqual([true, "workspace"]);
    expect(teamWords.value).toEqual([]);
    await askWord(scope, "NPI");
    await expect(askWord(scope, "npi")).rejects.toThrow("Somebody asked about “NPI” already.");
    expect(toasts.value).toEqual([]);

    scope = await be(asha);
    expect(toasts.value.map((x) => x.text)).toEqual(["Ben asks what “NPI” means"]);
    const q = waiting(teamWords.value ?? [])[0];
    const kept = await keepWord(scope, "NPI", "New product introduction", q);
    await expect(keepWord(scope, "NPI", "From an old window", q)).rejects.toThrow("A teammate changed this word");
    const many = await addWords(scope, Array.from({ length: 70 }, (_, i) => ({ word: `Word ${i}`, means: `Meaning ${i}` })), []);
    expect([many.length, teamWords.value?.length]).toEqual([70, 71]);
    await undoWords(scope, many);
    expect(teamWords.value?.length).toBe(1);

    scope = await be(ben);
    expect(toasts.value.map((x) => x.text)).toEqual(["Asha explained “NPI”"]);
    const [npi] = explained(teamWords.value ?? []);
    expect(npi).toMatchObject({ word: "NPI", means: "New product introduction", by: { id: asha.id, name: "Asha" }, asked: { id: ben.id } });
    // Her Undo would leave what he has changed since.
    await keepWord(scope, "NPI", "New product introduction, every Monday", npi);
    scope = await be(asha);
    await undoWords(scope, [kept]);
    expect(toasts.value.at(-1)?.text).toBe("Somebody has changed it since, so it stays as it is");
    expect(teamWords.value?.[0].means).toBe("New product introduction, every Monday");
    const gone = await takeOut(scope, (teamWords.value ?? [])[0]);
    expect(teamWords.value).toEqual([]);
    await undoWords(scope, [gone]);
    expect(teamWords.value?.map((w) => w.word)).toEqual(["NPI"]);
  } finally { await t.end(); }
}, 120_000);
