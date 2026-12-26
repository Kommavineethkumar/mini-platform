// Which workspace a page was opened in is for the person's own History page. No action of the Browser's answers with it, asks the host for
// it or reads the choice, whoever calls (docs/design/history-by-workspace.md).
import { describe, expect, it } from "vitest";
import worker from "./worker";
import { KV } from "./core/types";

const stored = { [KV.history]: [{ url: "https://a.example/", title: "A", visitedAt: 5, by: "you" }], [KV.historyEverywhere]: true };
const input = { q: "", query: "", urls: ["https://a.example/"], subject: { kind: "page", url: "https://a.example/" }, url: "https://a.example/", html: "<!DOCTYPE NETSCAPE-Bookmark-file-1><DL></DL>", dryRun: true, batch: "none" };

describe("what agents and other apps can learn", () => {
  it.each(Object.keys(worker))("%s says nothing of workspaces and never reads the choice", async (id) => {
    for (const actor of ["agent", "app", "external", "user"]) {
      const asked: string[] = [];
      const ctx = { actor: { kind: actor }, cap: async (cap: string, op: string, args: Record<string, unknown>) => {
        asked.push(JSON.stringify([cap, op, args]));
        const kv = stored as Record<string, unknown>;
        if (op === "get") return { value: kv[args.key as string] ?? null };
        if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).flatMap((k) => (k in kv ? [[k, kv[k]]] : []))) };
        if (op === "list") return { keys: Object.keys(kv).filter((k) => k.startsWith((args.prefix as string) ?? "")) };
        return op === "compareExchange" ? { swapped: true } : {};
      } };
      const out = await (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[id](input, ctx).then((v) => JSON.stringify(v), (e: Error) => e.message);
      expect(asked.join()).not.toMatch(/historyEverywhere|api\/v1\/history/);
      expect(out ?? "").not.toContain('"workspace"');
    }
  });
});
