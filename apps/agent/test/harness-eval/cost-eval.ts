/** The jobs the cost eval runs through the real loop. Each is played by a script, so both versions of the agent do the same work. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runTurn } from "../../src/core/loop";
import type { ActionInfo, CompleteRequest, ContentBlock } from "../../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "../fake";
import { costOf, type Cost } from "./cost-model";

export interface CostJob { name: string; what: string; run: () => Promise<CompleteRequest[]> }

/** Every action of the apps in this repository, as a person with all of them installed has it. */
export function realActions(): ActionInfo[] {
  const apps = join(__dirname, "../../..");
  return readdirSync(apps).sort().flatMap((dir) => {
    const file = join(apps, dir, "manifest.json");
    if (!existsSync(file)) return [];
    const m = JSON.parse(readFileSync(file, "utf8")) as { id: string; name: string; actions?: ActionInfo[] };
    return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
  });
}

const offers = (req: CompleteRequest, name: string) => (req.tools ?? []).some((t) => t.name === name);
const file = (n: number) => Array.from({ length: 90 }, (_, i) => `Line ${i + 1} of chapter ${n}: the harbour ledger for week ${n * 7 + i} was checked twice.`).join("\n");
/** What an app's list answers: 40 rows of the same few fields. */
const rows = (kind: string, n = 40) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `${kind}_${1000 + i}`, title: `${kind} number ${i + 1}`, updatedAt: 1_790_000_000_000 + i * 60_000, pinned: i % 9 === 0, tags: ["work", `area-${i % 5}`], excerpt: `A short opening line for ${kind} ${i + 1}.` })), total: n });

export const JOBS: CostJob[] = [
  {
    name: "Checklist job", what: "12 files read one by one with a checklist kept up to date",
    async run() {
      const items = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, text: `Check part ${i + 1}`, status: "pending" }));
      const p = new FakePlatform({
        actions: [action("files.read.v1"), action("files.list.v1")],
        script: [
          [tool("todo", "todo", { items }), done("tool_use")],
          ...Array.from({ length: 12 }, (_, i) => [
            ...(i % 2 === 1 ? [tool(`m${i}`, "todo_update", { ops: [{ op: "set", id: `t${(i - 1) / 2}`, status: "done" }] })] : []),
            tool(`r${i}`, "files__read__v1", { path: `chapter-${i}.md` }), done("tool_use")]),
          [text("All parts were checked."), done()],
        ],
        invoke: (_a, input) => ({ status: "ok", output: { path: (input as { path: string }).path, content: file(Number(/\d+/.exec((input as { path: string }).path)?.[0])) } }),
      });
      await runTurn(p, { text: "Check every chapter", options: opts({ maxSteps: 60, contextWindow: 200_000 }) });
      return p.requests;
    },
  },
  {
    name: "One page on the web", what: "every app installed; opens one page, reads it, answers",
    async run() {
      const p = new FakePlatform({
        actions: realActions(),
        script: [
          (req) => [offers(req, "find_tools") ? tool("f", "find_tools", { query: "open a web page and read its text" }) : tool("a", "activate_tools", { namespaces: ["browser"] }), done("tool_use")],
          [tool("o", "browser__open__v1", { url: "https://example.com/tides" }), done("tool_use")],
          [tool("r", "browser__read__v1", {}), done("tool_use")],
          [text("High tide is at 6 PM."), done()],
        ],
        invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? { title: "Tides", url: "https://example.com/tides", text: file(3) } : { opened: true, tabId: "t1" } }),
      });
      await runTurn(p, { text: "When is high tide?", options: opts({ contextWindow: 200_000 }) });
      return p.requests;
    },
  },
  {
    name: "Lists from three apps", what: "three lists of 40 rows, then an answer",
    async run() {
      const kinds = ["notes", "tasks", "events"];
      const p = new FakePlatform({
        actions: kinds.map((k) => action(`${k}.list.v1`)),
        script: [...kinds.map((k) => [tool(k, `${k}__list__v1`, {}), done("tool_use")]), [text("Here is the week."), done()]],
        invoke: (a) => ({ status: "ok", output: rows(a.split(".")[0]) }),
      });
      await runTurn(p, { text: "What is on this week?", options: opts({ contextWindow: 200_000 }) });
      return p.requests;
    },
  },
  {
    name: "Reading the same files again", what: "3 files read, then the same 3 read again unchanged",
    async run() {
      const p = new FakePlatform({
        actions: [action("files.read.v1")],
        script: [...[0, 1, 2, 0, 1, 2].map((n, i) => [tool(`r${i}`, "files__read__v1", { path: `chapter-${n}.md` }), done("tool_use")]), [text("Compared."), done()]],
        invoke: (_a, input) => ({ status: "ok", output: { content: file(Number(/\d+/.exec((input as { path: string }).path)?.[0])) } }),
      });
      await runTurn(p, { text: "Compare the chapters", options: opts({ contextWindow: 200_000 }) });
      return p.requests;
    },
  },
  {
    name: "A long output, read in parts", what: "one 60,000-character output, two look-ups in it, 4 more steps",
    async run() {
      const p = new FakePlatform({
        actions: [action("files.read.v1"), action("notes.list.v1")],
        script: [
          [tool("n0", "notes__list__v1", {}), done("tool_use")],
          [tool("n1", "files__read__v1", { path: "chapter-1.md" }), done("tool_use")],
          [tool("big", "files__read__v1", { path: "all.md" }), done("tool_use")],
          (req) => [tool("g1", "read_output", { ref: refIn(req), grep: "chapter 7" }), done("tool_use")],
          (req) => [tool("g2", "read_output", { ref: refIn(req), grep: "chapter 9" }), done("tool_use")],
          [tool("n2", "files__read__v1", { path: "chapter-2.md" }), done("tool_use")],
          [text("Found both."), done()],
        ],
        invoke: (a, input) => ({ status: "ok", output: a === "notes.list.v1" ? rows("notes") : (input as { path: string }).path === "all.md" ? Array.from({ length: 10 }, (_, n) => file(n)).join("\n") : { content: file(Number(/\d+/.exec((input as { path: string }).path)?.[0])) } }),
      });
      await runTurn(p, { text: "Find chapters 7 and 9", options: opts({ contextWindow: 200_000 }) });
      return p.requests;
    },
  },
  {
    name: "Four messages in one chat", what: "every app installed; each message reads two files",
    async run() {
      const turn = (n: number) => [
        ...(n === 0 ? [(req: CompleteRequest) => [offers(req, "find_tools") ? tool("f", "find_tools", { query: "read a file" }) : tool("a", "activate_tools", { namespaces: ["files"] }), done("tool_use")]] : []),
        [tool(`x${n}`, "files__read__v1", { path: `chapter-${2 * n}.md` }), done("tool_use")],
        [tool(`y${n}`, "files__read__v1", { path: `chapter-${2 * n + 1}.md` }), done("tool_use")],
        [text(`Summary ${n}.`), done()],
      ];
      const p = new FakePlatform({
        actions: realActions(), script: [0, 1, 2, 3].flatMap(turn),
        invoke: (_a, input) => ({ status: "ok", output: { content: file(Number(/\d+/.exec((input as { path?: string }).path ?? "0")?.[0])) } }),
      });
      let conversationId: string | undefined;
      for (let n = 0; n < 4; n++) conversationId = (await runTurn(p, { text: `Summarise part ${n + 1}`, conversationId, options: opts({ contextWindow: 200_000 }) })).conversation.id;
      return p.requests;
    },
  },
];

function refIn(req: CompleteRequest): string {
  const all = req.messages.flatMap((m) => (typeof m.content === "string" ? [] : (m.content as ContentBlock[]))).map((b) => JSON.stringify(b)).join("\n");
  return /out:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+/.exec(all)?.[0] ?? "out:none:none";
}

export async function measure(): Promise<{ job: CostJob; cost: Cost }[]> {
  const out: { job: CostJob; cost: Cost }[] = [];
  for (const job of JOBS) out.push({ job, cost: costOf(await job.run()) });
  return out;
}

export function renderCosts(rows: { job: CostJob; cost: Cost }[]): string {
  return ["| Job | Model calls | Tokens sent | Read from cache | Written to cache | Fresh | In full-price tokens |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(({ job, cost: c }) => `| ${job.name} | ${c.requests} | ${c.sent} | ${c.read} | ${c.written} | ${c.fresh} | ${c.weighted} |`)].join("\n");
}
