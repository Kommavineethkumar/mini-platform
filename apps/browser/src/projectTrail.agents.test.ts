// The notes of which pages belong to a project are for the Browser's own lists. Nothing an agent or another app can call reads them.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { forgetSites } from "./siteData/bring";
import worker from "./worker";
import { KV } from "./core/types";

const MARK = "only-in-the-note.example";
const base = (): Record<string, unknown> => ({
  [KV.tabs]: { rev: 1, activeId: "a", groups: [], tabs: [{ id: "a", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: false, lastActive: 5 }] },
  [KV.history]: [{ url: "https://a.example/", title: "A", visitedAt: 5, by: "you" }],
  [KV.bookmarks]: { folders: [], items: [{ id: "b", url: "https://a.example/", title: "A", folder: null, addedAt: 5 }] },
});
const notes = { [`${KV.projectTrailPrefix}pj_a`]: { v: 1, used: 5, rows: [[MARK, 5], ["a.example", 5]] }, [KV.projectOnly]: true };
const input = { q: "", query: "", urls: ["https://a.example/"], subject: { kind: "page", url: "https://a.example/" }, url: "https://a.example/", html: "<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF='https://a.example/'>A</A></DL>", dryRun: true, batch: "none" };

async function run(id: string, stored: Record<string, unknown>, actor: string) {
  forgetSites(); // or the wait between two requests to one site counts here
  const kv = new Map(Object.entries(structuredClone(stored))), read: string[] = [];
  const ctx = {
    actor: { kind: actor },
    cap: async (cap: string, op: string, args: Record<string, never>) => {
      if (cap !== "storage.kv") return {};
      for (const k of [args.key, args.prefix, ...((args.keys as string[] | undefined) ?? [])]) if (typeof k === "string") read.push(k);
      if (op === "get") return { value: kv.get(args.key) ?? null };
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).flatMap((k) => (kv.has(k) ? [[k, kv.get(k)]] : []))) };
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (op === "compareExchange") return { swapped: true };
      return {};
    },
  };
  const act = (worker as Record<string, (i: unknown, c: unknown) => Promise<unknown>>)[id];
  const out = await act(input, ctx).then((v) => JSON.stringify(v), (e: Error) => `error: ${e.message}`);
  return { out: out?.replace(/"(id|batch)":"[^"]*"/g, "").replace(/\d{12,}/g, "T"), read };
}

describe("what agents and other apps can learn", () => {
  it.each(Object.keys(worker))("%s answers the same with the notes there, and never asks for them", async (id) => {
    for (const actor of ["agent", "app", "external", "user"]) {
      const without = await run(id, base(), actor), withNotes = await run(id, { ...base(), ...notes }, actor);
      expect(withNotes.out).toBe(without.out);
      expect(withNotes.out ?? "").not.toContain(MARK);
      expect(withNotes.read.filter((k) => k.startsWith("browser.project"))).toEqual([]);
    }
  });
  it("only the places that note a page and the lists themselves use the notes", () => {
    const files: string[] = [];
    const walk = (dir: string) => { for (const f of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && !/\.test\./.test(f.name)) files.push(p); } };
    walk(import.meta.dirname);
    const uses = files.filter((f) => /["'][./\w]*\/projectTrail["']|projectTrailPrefix|browser\.projectTrail/.test(readFileSync(f, "utf8"))).map((f) => relative(import.meta.dirname, f).replaceAll("\\", "/")).sort();
    expect(uses).toEqual(["bookmarkActions.ts", "core/types.ts", "pages.ts", "projectTrail.ts", "readLater.ts", "state.ts", "ui/Main.tsx", "ui/Pages.tsx", "ui/ProjectOnly.tsx"]);
  });
});
