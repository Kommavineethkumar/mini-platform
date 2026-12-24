// @vitest-environment happy-dom
// Cross-app data (core/app/crossApp.ts): a generated app reads another app's read-only action with `mini.use`. The catalog and
// what an app uses are checked as data; the runtime is run in fresh happy-dom windows, as the preview and the installed page run it.
import type { ModelChunk } from "@mini/sdk";
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CATALOG_MAX_ACTIONS,
  CATALOG_TOKEN_BUDGET,
  INVOKE_REASON,
  type ListedAction,
  MAX_USES,
  actionIdOk,
  addedUses,
  catalogText,
  invokeCapability,
  readCatalog,
  useProblems,
  usedActions,
  usesActions,
  usesSentence,
} from "../src/core/app/crossApp";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import { type PromptMessage, briefMessages, estimateTokens } from "../src/core/app/prompt";
import { type AppHost, appBootSource } from "../src/core/app/runtime";
import { smokeDoc } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const LISTED: ListedAction[] = [
  {
    id: "notes.list.v1",
    title: "List notes",
    appName: "Notes",
    description: "Lists notes, pinned first, then most recently edited. Notes in Trash are left out.",
    sideEffect: "none",
    handler: "worker",
    input: { type: "object", properties: { pinned: { type: "boolean" }, kind: { type: "string", enum: ["note", "clip"] }, limit: { type: "integer" } } },
    output: { type: "object", properties: { notes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } } } } } },
  },
  { id: "teamboard.tasks.list.v1", title: "List team board tasks", appName: "Team board", sideEffect: "none", handler: "worker", input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { id: "notes.create.v1", title: "Create a note", appName: "Notes", sideEffect: "local", handler: "worker" },
  { id: "notes.delete.v1", title: "Delete a note", appName: "Notes", sideEffect: "destructive", handler: "worker" },
  { id: "notes.search.open.v1", title: "Search notes", appName: "Notes", sideEffect: "none", handler: "ui" },
  { id: "notes.widget.recent.v1", title: "Recent notes widget", appName: "Notes", sideEffect: "none", handler: "worker" },
  { id: "agent.kept.list.v1", title: "List what the Agent keeps", appName: "Agent", sideEffect: "none", handler: "worker" },
  { id: "mcp.github.search.v1", title: "Search", appName: "mcp", sideEffect: "none", handler: "worker" },
  { id: "builder.widget.drafts.v1", title: "Drafts widget", appName: "Builder", sideEffect: "none", handler: "worker" },
  { id: "bad id", title: "Bad", appName: "X", sideEffect: "none", handler: "worker" },
  { id: "notes.old.v1", title: "No handler told", appName: "Notes", sideEffect: "none" },
];
const CATALOG = readCatalog(LISTED);

const page = (script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>My notes</title>
<style>.rows{display:grid}</style>
</head>
<body>
<main class="page"><ul id="list" class="list"></ul><p id="msg"></p><button id="add" class="button">Refresh</button></main>
<script>
${script}
</script>
</body>
</html>`;

const READS = `const list = document.getElementById("list");
const msg = document.getElementById("msg");
async function load() {
  try {
    const out = await mini.use("notes.list.v1", { limit: 5 });
    list.textContent = out.notes.map((n) => n.title).join(",");
  } catch (e) {
    msg.textContent = "Your notes show here. " + e.message;
  }
}
document.getElementById("add").addEventListener("click", load);
load();`;

function appDraft(html: string): Draft {
  const app: AppDraft = { html, header: { name: "My notes", description: "Notes at a glance.", icon: "note", permissions: [] }, turns: [], head: -1, snapshots: {} };
  return { ...draftOf("focus"), app };
}

describe("the catalog", () => {
  it("keeps only installed actions that change nothing, answer without a view, and are a real app's own", () => {
    expect(CATALOG.map((a) => a.id)).toEqual(["notes.list.v1", "teamboard.tasks.list.v1"]);
    expect(readCatalog(undefined)).toEqual([]);
  });

  it("says what each takes and returns, from its schemas", () => {
    expect(CATALOG[0]).toEqual({
      id: "notes.list.v1",
      title: "List notes",
      app: "Notes",
      about: "Lists notes, pinned first, then most recently edited",
      fields: ["pinned boolean", "kind note|clip", "limit integer"],
      returns: "{notes: [{id, title}]}",
    });
    expect(CATALOG[1]?.fields).toEqual(["query* string"]);
    expect(CATALOG[1]?.returns).toBe("");
  });

  it("checks ids as the host does: dotted, at least three parts, a version last", () => {
    for (const ok of ["notes.list.v1", "team-board.tasks_list.v12", "a.b.c.v1"]) expect(actionIdOk(ok)).toBe(true);
    for (const bad of ["notes.v1", "notes.list", "*.kept.list.v1", "notes..list.v1", "notes.list.v1 ", `${"a".repeat(120)}.b.v1`]) expect(actionIdOk(bad)).toBe(false);
  });
});

describe("catalogText", () => {
  it("is empty with nothing to offer, so the planner's prompt is unchanged", () => {
    expect(catalogText([], "a notes app")).toBe("");
    expect(catalogText(undefined, "a notes app")).toBe("");
    expect(briefMessages("A tally counter", undefined, {}, "")).toEqual(briefMessages("A tally counter"));
  });

  it("lists each action the request is about on one line, best first, with how mini.use is called", () => {
    const text = catalogText(CATALOG, "show my team board tasks that are late");
    const lines = text.split("\n");
    expect(lines[0]).toContain("OTHER APPS ON THIS MINI");
    expect(lines[1]).toBe("- teamboard.tasks.list.v1 (Team board): List team board tasks. Input: query* string.");
    expect(lines[2]).toContain("How it is called");
    expect(catalogText(CATALOG, "my notes and my tasks").split("\n").slice(1, 3)).toEqual([
      "- notes.list.v1 (Notes): List notes. Lists notes, pinned first, then most recently edited. Input: pinned boolean, kind note|clip, limit integer. Returns: {notes: [{id, title}]}.",
      lines[1],
    ]);
    expect(text).toContain('await mini.use("<id>", { ...input })');
    expect(text).toContain("try/catch");
    expect(text).toContain("preview");
  });

  it("stays inside its token budget and its count, however many actions are installed", () => {
    const many = readCatalog(
      Array.from({ length: 300 }, (_, i) => ({ id: `app${i}.orders.list.v1`, title: `List orders ${i}`, appName: `App ${i}`, description: "x".repeat(300), sideEffect: "none", handler: "worker" })),
    );
    expect(many).toHaveLength(300);
    const text = catalogText(many, "orders");
    expect(estimateTokens(text)).toBeLessThanOrEqual(CATALOG_TOKEN_BUDGET);
    expect(text.split("\n").filter((l) => l.startsWith("- ")).length).toBeLessThanOrEqual(CATALOG_MAX_ACTIONS);
    expect(text.split("\n").filter((l) => l.startsWith("- ")).length).toBeGreaterThan(5);
  });

  it("goes to the planner below the request", () => {
    const [, user] = briefMessages("My notes at a glance", ["Keep it calm"], {}, catalogText(CATALOG, "My notes at a glance"));
    expect(user?.content.startsWith("The person's request:\nMy notes at a glance")).toBe(true);
    expect(user?.content).toContain("- notes.list.v1 (Notes)");
    expect(user?.content.endsWith("Write the build brief.")).toBe(true);
  });
});

describe("what an app uses", () => {
  it("reads the ids from plain quoted text in mini.use calls, once each, in order", () => {
    const html = page(`await mini.use("notes.list.v1", {}); mini.use('teamboard.tasks.list.v1'); mini?.use(\`notes.list.v1\`, {a:1}); if (mini.use) x();`);
    expect(usedActions(html)).toEqual({ ids: ["notes.list.v1", "teamboard.tasks.list.v1"], dynamic: false });
    expect(usesActions(html)).toBe(true);
  });

  it("sees an id that is not written out", () => {
    for (const call of ["mini.use(id, {})", 'mini.use("notes." + kind + ".v1")', `mini.use(\`notes.\${kind}.v1\`)`, 'mini.use(ok ? "a.b.v1" : "c.d.v1")']) {
      expect(usedActions(page(call)).dynamic).toBe(true);
    }
  });

  it("ignores other things called use, markup, and data blocks", () => {
    expect(usedActions(page('app.mini.use("a.b.v1"); minimal.use("a.b.v1"); const s = "<p>x</p>";'))).toEqual({ ids: [], dynamic: false });
    expect(usedActions(`<p>mini.use("a.b.v1")</p><script type="application/json">mini.use("a.b.v1")</script>`)).toEqual({ ids: [], dynamic: false });
    expect(usesActions(page("document.title = 'x';"))).toBe(false);
  });
});

describe("the build-time refusal", () => {
  it("passes an app that reads only from the catalog", () => {
    expect(useProblems(page(READS), CATALOG)).toEqual([]);
    expect(useProblems(page("document.title = 'x';"), undefined)).toEqual([]);
  });

  it("refuses an action that changes something, one that is not installed, and one that needs a view open", () => {
    for (const id of ["notes.create.v1", "notes.delete.v1", "weather.today.v1", "notes.search.open.v1"]) {
      const problems = useProblems(page(`mini.use("${id}", {});`), CATALOG);
      expect(problems.map((p) => p.code)).toEqual(["use.unknown"]);
      expect(problems[0]?.message).toContain(id);
      expect(problems[0]?.message).toContain("notes.list.v1");
    }
  });

  it("refuses every use when no catalog is known", () => {
    expect(useProblems(page(READS), undefined).map((p) => p.code)).toEqual(["use.unknown"]);
    expect(useProblems(page(READS), [])[0]?.message).toContain("No other app's data is available here");
  });

  it("refuses an id that is not written out, and more ids than Mini allows", () => {
    expect(useProblems(page("mini.use(id, {});"), CATALOG).map((p) => p.code)).toEqual(["use.dynamic"]);
    const lots = readCatalog(Array.from({ length: MAX_USES + 1 }, (_, i) => ({ id: `a${i}.b.v1`, title: "T", appName: "A", sideEffect: "none", handler: "worker" })));
    const html = page(lots.map((a) => `mini.use("${a.id}");`).join("\n"));
    expect(useProblems(html, lots).map((p) => p.code)).toEqual(["use.many"]);
  });
});

describe("the manifest", () => {
  it("names exactly the actions the code reads from, and nothing without one", () => {
    expect(invokeCapability(page(READS))).toEqual([{ id: "actions.invoke", actions: ["notes.list.v1"], reason: INVOKE_REASON }]);
    expect(invokeCapability(page("document.title = 'x';"))).toEqual([]);
    const manifest = draftToManifest(appDraft(page(READS)));
    // Its own storage too, where the person's choice of what it reads is kept (app-sources.test.ts).
    expect(manifest.capabilities).toEqual([{ id: "storage.kv", reason: expect.any(String) }, { id: "actions.invoke", actions: ["notes.list.v1"], reason: INVOKE_REASON }]);
    expect(draftToManifest(appDraft(page("document.title = 'x';"))).capabilities).toEqual([]);
  });

  it("never carries a pattern, a malformed id, or more than the host's limit", () => {
    const html = page(`mini.use("*.kept.list.v1"); mini.use("not an id"); ${Array.from({ length: 20 }, (_, i) => `mini.use("a${i}.b.v1");`).join(" ")}`);
    const [cap] = invokeCapability(html) as [{ actions: string[] }];
    expect(cap.actions).toHaveLength(MAX_USES);
    expect(cap.actions.every(actionIdOk)).toBe(true);
  });
});

describe("what the person is asked", () => {
  it("is every action a new app reads from, and only the new ones on a change", () => {
    expect(addedUses(undefined, page(READS), CATALOG)).toEqual([{ id: "notes.list.v1", title: "List notes", app: "Notes" }]);
    expect(addedUses(page(READS), page(READS), CATALOG)).toEqual([]);
    const more = page(`${READS}\nmini.use("teamboard.tasks.list.v1", { query: "" }).catch(() => {});`);
    expect(addedUses(page(READS), more, CATALOG).map((u) => u.id)).toEqual(["teamboard.tasks.list.v1"]);
    expect(addedUses(undefined, page('mini.use("x.y.v1")'), CATALOG)).toEqual([{ id: "x.y.v1", title: "x.y.v1", app: "" }]);
  });

  it("is said in plain words", () => {
    expect(usesSentence([{ id: "notes.list.v1", title: "List notes", app: "Notes" }])).toBe('read "List notes" from Notes');
    expect(
      usesSentence([
        { id: "notes.list.v1", title: "List notes", app: "Notes" },
        { id: "t.l.v1", title: "List tasks", app: "Team board" },
      ]),
    ).toBe('read "List notes" from Notes and "List tasks" from Team board');
  });
});

// ---- the runtime ---------------------------------------------------------------------------------------------------

type Mini = { use?: (action: string, input?: unknown) => Promise<unknown>; notify?: unknown };
interface Mb {
  kv(host: AppHost, opts?: { notify?: boolean; use?: boolean }): unknown;
  memory(seed?: Record<string, unknown>): AppHost;
  start(fn: (local: unknown, session: unknown, mini: Mini) => unknown): Promise<void>;
  errors: Array<{ message: string }>;
}

describe("mini.use in the page", () => {
  let win: Window;
  const boot = () => {
    new Function("window", appBootSource())(win);
    return (win as unknown as { __mb: Mb }).__mb;
  };
  const miniOf = async (mb: Mb) => {
    let got: Mini = {};
    await mb.start((_l, _s, mini) => {
      got = mini;
    });
    return got;
  };
  beforeEach(() => {
    win = new Window({ url: "http://localhost/" });
  });

  it("is not there unless the app uses it", async () => {
    const mb = boot();
    mb.kv(mb.memory(), { notify: true });
    const mini = await miniOf(mb);
    expect(mini.use).toBeUndefined();
    expect(Object.isFrozen(mini)).toBe(true);
  });

  it("asks the host for the action and gives back its output", async () => {
    const calls: unknown[] = [];
    const host: AppHost = {
      cap: async (capability, op, args) => {
        calls.push([capability, op, args]);
        if (op === "getPrefix") return { entries: [] };
        return { output: { notes: [{ title: "Milk" }] } };
      },
    };
    const mb = boot();
    mb.kv(host, { use: true });
    const mini = await miniOf(mb);
    expect(await mini.use?.("notes.list.v1", { limit: 5 })).toEqual({ notes: [{ title: "Milk" }] });
    expect(await mini.use?.("notes.list.v1")).toEqual({ notes: [{ title: "Milk" }] });
    expect(calls.slice(1)).toEqual([
      ["actions.invoke", "invoke", { action: "notes.list.v1", input: { limit: 5 } }],
      ["actions.invoke", "invoke", { action: "notes.list.v1", input: {} }],
    ]);
  });

  it("fails in the preview's own store with words the app can show, and never hangs", async () => {
    const mb = boot();
    mb.kv(mb.memory(), { use: true });
    const mini = await miniOf(mb);
    await expect(mini.use?.("notes.list.v1", {})).rejects.toThrow("Other apps' data shows once this app is installed in Mini.");
  });

  /** Runs a built document (the preview's or the smoke run's) in `win`: its boot script, then the app's wrapped script. */
  function run(doc: string) {
    const scripts = [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    win.document.write(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const posted: Array<Record<string, unknown>> = [];
    const parent = { postMessage: (m: Record<string, unknown>) => posted.push(m) };
    Object.defineProperty(win, "parent", { value: parent, configurable: true });
    for (const src of scripts) new Function("window", "document", "__mb", src)(win, win.document, (win as unknown as { __mb?: unknown }).__mb);
    return posted;
  }

  it("the preview of an app that reads other apps' data shows its empty state, with no error", async () => {
    const posted = run(buildAppDoc(page(READS), { theme: "light" }, "chan"));
    await vi.waitFor(() => expect(win.document.getElementById("msg")?.textContent).toBe("Your notes show here. Other apps' data shows once this app is installed in Mini."));
    expect(posted.filter((m) => m.type === "app-error")).toEqual([]);
  });

  it("the smoke document gives the app mini.use too", () => {
    expect(smokeDoc(page(READS), {}, "c")).toContain('"use":true');
    expect(smokeDoc(page("document.title = 'x';"), {}, "c")).toContain('"use":false');
  });
});

describe("mini.use in the installed app", () => {
  let win: Window;
  let shell: { postMessage: ReturnType<typeof vi.fn> };
  let calls: Array<{ url: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    win = new Window({ url: "http://127.0.0.1:7561/apps/com.acme.focus/ui/index.html" });
    shell = { postMessage: vi.fn() };
    calls = [];
  });

  const fakeFetch = async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body });
    if (url.endsWith("/api/v1/actions/invoke")) {
      if (body.action === "notes.list.v1") return { ok: true, json: async () => ({ status: "ok", output: { notes: [{ title: "Milk" }, { title: "Eggs" }] } }) };
      return { ok: false, json: async () => ({ error: { code: "forbidden", message: "Not declared." } }) };
    }
    return { ok: true, json: async () => ({ entries: [] }) };
  };

  function boot(d: Draft) {
    const html = unzipStored(installPackage(d))["ui/index.html"] ?? "";
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch: fakeFetch };
    new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
    new Function("window", "document", "__mb", scripts[1] ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb);
    win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", theme: "light", context: { workspace: "w1" } } }));
  }

  it("reads the action through Mini's actions route, with the view's context", async () => {
    boot(appDraft(page(READS)));
    await vi.waitFor(() => expect(win.document.getElementById("list")?.textContent).toBe("Milk,Eggs"));
    const invoke = calls.filter((c) => c.url.endsWith("/api/v1/actions/invoke"));
    expect(invoke).toHaveLength(1);
    expect(invoke[0]?.body).toEqual({ action: "notes.list.v1", input: { limit: 5 }, context: { workspace: "w1" }, waitMs: 15000 });
  });

  it("never sends an action the manifest does not name", async () => {
    const sneaky = `const id = ["notes", "delete", "v1"].join(".");
const use = mini["use"];
use("notes.list.v1", {}).then(() => use(id, {})).catch((e) => { document.getElementById("msg").textContent = e.message; });`;
    // The page is given mini.use because the script mentions it; the id it builds is not in the manifest.
    boot(appDraft(page(`${sneaky}\nif (false) mini.use("notes.list.v1");`)));
    await vi.waitFor(() => expect(win.document.getElementById("msg")?.textContent).toBe("This app may not use that."));
    expect(calls.filter((c) => c.url.endsWith("/api/v1/actions/invoke")).map((c) => c.body.action)).toEqual(["notes.list.v1"]);
  });

  it("an app that reads nothing gets no mini.use and makes no such call", async () => {
    boot(appDraft(page('document.getElementById("msg").textContent = typeof mini.use;')));
    await vi.waitFor(() => expect(win.document.getElementById("msg")?.textContent).toBe("undefined"));
    expect(calls.filter((c) => c.url.endsWith("/api/v1/actions/invoke"))).toEqual([]);
  });
});

// ---- the engine ----------------------------------------------------------------------------------------------------

const HEADER = '@@APP\n{"name":"My notes","description":"Notes at a glance.","icon":"note","permissions":[]}\n@@END';
const BRIEF = `APP: My notes - notes at a glance.\nFOR: someone who keeps notes in Mini.\nMINI: mini.use("notes.list.v1", { limit: 5 }) reads notes[].title.\n${"DONE WHEN: the list shows. ".repeat(4)}`;

function fakeModel(replies: readonly string[]) {
  const calls: Array<{ messages: PromptMessage[]; options: ModelOptions }> = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push({ messages, options });
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  return { model, calls };
}
const turn = (model: TurnRequest["model"], extra: Partial<TurnRequest> = {}): TurnRequest => ({
  draft: draftOf("focus"),
  ask: "My notes at a glance",
  model,
  signal: new AbortController().signal,
  emit: () => {},
  ...extra,
});

describe("runTurn with other apps' actions", () => {
  it("shows the planner the catalog, and asks the person before a new app that reads from it is kept", async () => {
    // The plan, then the build.
    const { model, calls } = fakeModel([BRIEF, `${HEADER}\n${page(READS)}`]);
    const asked: unknown[] = [];
    const result = await runTurn(
      turn(model, {
        plan: true,
        actions: CATALOG,
        approveUses: async (added) => {
          asked.push(added);
          return true;
        },
      }),
    );
    expect(calls[0]?.messages[1]?.content).toContain("- notes.list.v1 (Notes): List notes.");
    expect(asked).toEqual([[{ id: "notes.list.v1", title: "List notes", app: "Notes" }]]);
    expect(result.status).toBe("done");
    expect(result.committed).toBe(true);
    expect(draftToManifest(result.draft).capabilities).toEqual([{ id: "storage.kv", reason: expect.any(String) }, { id: "actions.invoke", actions: ["notes.list.v1"], reason: INVOKE_REASON }]);
  });

  it("Not now keeps nothing", async () => {
    const { model } = fakeModel([`${HEADER}\n${page(READS)}`]);
    const result = await runTurn(turn(model, { actions: CATALOG, approveUses: async () => false }));
    expect(result.status).toBe("stopped");
    expect(result.committed).toBe(false);
    expect(result.draft.app).toBeUndefined();
  });

  it("does not ask about an app that reads nothing, or again about what an app already reads", async () => {
    const approveUses = vi.fn(async () => true);
    const plain = await runTurn(turn(fakeModel([`${HEADER}\n${page("document.title = 'x';")}`]).model, { actions: CATALOG, approveUses }));
    expect(plain.committed).toBe(true);
    const made = await runTurn(turn(fakeModel([`${HEADER}\n${page(READS)}`]).model, { actions: CATALOG }));
    expect(made.committed).toBe(true);
    const edit = "<<<<<<< SEARCH\n<title>My notes</title>\n=======\n<title>All my notes</title>\n>>>>>>> REPLACE";
    const changed = await runTurn(turn(fakeModel([edit]).model, { draft: made.draft, ask: "Rename it", actions: CATALOG, approveUses }));
    expect(changed.committed).toBe(true);
    expect(approveUses).not.toHaveBeenCalled();
  });

  it("asks the model to take out an action that changes something, and keeps the repaired app", async () => {
    const bad = page(READS.replace("notes.list.v1", "notes.delete.v1"));
    const { model, calls } = fakeModel([`${HEADER}\n${bad}`, `${HEADER}\n${page(READS)}`]);
    const lines: string[] = [];
    const result = await runTurn(turn(model, { actions: CATALOG, emit: (l) => lines.push(l) }));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.messages.at(-1)?.content).toContain('use.unknown: mini.use("notes.delete.v1") is not something this app may read');
    expect(result.status).toBe("done");
    expect(usedActions(result.draft.app?.html ?? "").ids).toEqual(["notes.list.v1"]);
    expect(lines.at(-1)).toBe(PROGRESS.done);
  });

  it("never keeps an app that still names an action it may not read from, and never asks the person about it", async () => {
    const bad = `${HEADER}\n${page(READS.replace("notes.list.v1", "notes.delete.v1"))}`;
    const approveUses = vi.fn(async () => true);
    const result = await runTurn(turn(fakeModel([bad, bad, bad]).model, { actions: CATALOG, approveUses }));
    expect(result.committed).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.problems.map((p) => p.code)).toEqual(["use.unknown"]);
    expect(approveUses).not.toHaveBeenCalled();
    // The same with no catalog at all: outside Mini nothing can be vouched for.
    const none = await runTurn(turn(fakeModel([`${HEADER}\n${page(READS)}`, `${HEADER}\n${page(READS)}`, `${HEADER}\n${page(READS)}`]).model));
    expect(none.committed).toBe(false);
  });
});
