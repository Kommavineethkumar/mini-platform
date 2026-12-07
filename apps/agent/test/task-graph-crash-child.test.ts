// The subprocess half of the opt-in app-token crash fixture. The normal suite never spawns it.
import { appendFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { expect, it } from "vitest";
import { claimGraph, loadGraph, runGraph, writeGraphOwner } from "../src/core/task-graph";
import { runTurn } from "../src/core/loop";
import { sanitizeToolName } from "../src/core/tools";
import type { KvStore, Run } from "../src/core/types";
import { action, done, FakePlatform, opts, tool } from "./fake";

const base = process.env.MINI_P82_CHILD_BASE;

it.skipIf(!base)("runs the crash fixture child against a disposable Mini store", async () => {
  const url = new URL(base ?? "");
  const { MINI_P82_CHILD_TOKEN: token, MINI_P82_MARKERS: marker, MINI_P82_MODE: mode } = process.env;
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/api/v1"
    || !token || !marker || !isAbsolute(marker) || (mode !== "apply" && mode !== "reopen")) {
    throw new Error("Only the loopback crash fixture is supported.");
  }
  const cap = async (op: string, body: unknown) => {
    const response = await fetch(`${url.href}/cap/storage.kv/${op}`, { method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`Fixture storage request failed: ${op} (${response.status})`);
    return response.json();
  };
  const wrap = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
  const kv: KvStore = {
    get: async key => (await cap("get", { key })).value ?? undefined,
    set: async (key, value) => { await cap("set", { key, value }); },
    compareExchange: async (key, expected, replacement) => (await cap("compareExchange",
      { key, expected: wrap(expected), replacement: wrap(replacement) })).swapped,
  };
  const id = "fixture_crash_graph";
  if (mode === "reopen") {
    const graph = await loadGraph(kv, id, { readOnly: true });
    expect(graph?.nodes.find(n => n.id === "apply")).toMatchObject({ status: "running", attempts: 1 });
    await expect(claimGraph(kv, id, "fixture_reopen_owner")).rejects.toThrow(/outcome must be checked|running in another pane/);
    await appendFile(marker, "reopen_refused\n");
    return;
  }

  const ownerId = "fixture_crash_run";
  const owner = { id: ownerId, conversationId: "fixture_chat", status: "done", startedAt: 1, endedAt: 2, steps: [] } as unknown as Run;
  await kv.set(`run:${ownerId}`, owner);
  const p = new FakePlatform({
    actions: [action("editor.write.v1", "local")],
    invoke: async (name) => {
      if (name !== "editor.write.v1") throw new Error("Fixture supports only the inert marker write.");
      await appendFile(marker, "write\n");
      return { status: "ok", output: { marker: "written" } };
    },
  });
  Object.assign(p, { store: kv, asyncChildren: true });
  p.script = [
    async () => {
      await appendFile(marker, `admit:${process.pid}\n`);
      return [tool("fixture_action", sanitizeToolName("editor.write.v1"), { path: "fixture.txt", content: "marker" }), done("tool_use")];
    },
    async () => {
      await appendFile(marker, "reply_held\n");
      return await new Promise<never>(() => {});
    },
  ];
  const tokenOwner = "fixture_original_owner";
  const graph = await claimGraph(kv, id, tokenOwner);
  await runGraph({ platform: p, runTurn, options: opts({ mode: "full" }), ownerRunId: ownerId,
    persistGraph: g => writeGraphOwner(kv, id, tokenOwner, g),
  }, graph);
  throw new Error("Fixture apply finished before the independent observer cut the process.");
}, 65_000);
