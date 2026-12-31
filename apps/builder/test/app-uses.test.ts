import type { ModelChunk } from "@mini/sdk";
import { CAPABILITY_GUIDE } from "@mini/types";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { type ModelOptions, runTurn, type TurnRequest } from "../src/core/app/engine";
import { parseReply } from "../src/core/app/format";
import { reviveApp } from "../src/core/app/history";
import { briefSystemPrompt, EDIT_INSTRUCTION, type PromptMessage, systemPrompt } from "../src/core/app/prompt";
import { ASK_MAX_TOKENS } from "../src/core/app/reach";
import { appBootSource } from "../src/core/app/runtime";
import {
  addedUses,
  APP_USES,
  calledUses,
  checkUses,
  effectiveUses,
  hostProblem,
  isPreviewNote,
  NEVER_USES,
  parseUses,
  PREVIEW_NOTES,
  usesCapabilities,
  WORKSPACE_ROOT,
} from "../src/core/app/uses";
import { draftOf } from "../src/core/blueprints";
import { asksSentence, newCapability, review } from "../src/core/capabilities";
import { APP_CAPABILITY_RULES, appCapabilityBrief } from "../src/core/capabilityBrief";
import { appCapabilities, draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { unzipStored } from "../src/core/zip";
import { previewConfig } from "../src/core/preview";
import type { CapDraft, Draft } from "../src/core/types";

const WEATHER_USE = '{"id":"net.fetch","hosts":["api.open-meteo.com"],"reason":"Get the forecast for the place you type."}';
/** `uses`: the JSON of the header's "uses" list, or null for a header without one. */
const header = (uses: string | null, permissions = "[]") =>
  `@@APP\n{"name":"Weather","description":"Shows the forecast.","icon":"chart","permissions":${permissions}${uses === null ? "" : `,"uses":${uses}`}}\n@@END`;
const page = (script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Weather</title>
<style>
body { margin: 0; font-family: system-ui; }
</style>
</head>
<body>
<main>
<h1>Weather</h1>
<button id="go">Show the forecast</button>
<p id="out"></p>
</main>
<script>
${script}
</script>
</body>
</html>`;
const WEATHER_SCRIPT = `const out = document.getElementById("out");
document.getElementById("go").addEventListener("click", async () => {
  out.textContent = "Loading";
  try {
    const r = await mini.net.fetch("https://api.open-meteo.com/v1/forecast?latitude=52.5&longitude=13.4&current=temperature_2m");
    const data = await r.json();
    out.textContent = String(data.current.temperature_2m);
  } catch (e) {
    out.textContent = e.message;
  }
});`;
const TALLY_SCRIPT = `const out = document.getElementById("out");
document.getElementById("go").addEventListener("click", () => {
  out.textContent = String(Number(out.textContent) + 1);
});`;
const weatherReply = (uses: string | null = `[${WEATHER_USE}]`, script = WEATHER_SCRIPT) => `@@SAY Made a weather app.\n${header(uses)}\n${page(script)}`;
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

function fakeModel(replies: readonly string[]) {
  const calls: { messages: PromptMessage[]; options: ModelOptions }[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push({ messages, options });
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  return { model, calls };
}

async function turn(draft: Draft, ask: string, replies: readonly string[], extra: Partial<TurnRequest> = {}) {
  const { model, calls } = fakeModel(replies);
  const result = await runTurn({ draft, ask, model, signal: new AbortController().signal, emit: () => {}, ...extra });
  return { result, calls };
}

describe("the generation prompt knows the capabilities an html app can use", () => {
  /** What an app declares before it can call it. The internet and the model are read from the code instead (`mini.fetch`, `mini.ask`). */
  const DECLARED = ["host.fs", "activity.read", "shared.data"] as const;

  it("carries the shared guide's words for the ids an app declares, and for no other capability", () => {
    const prompt = systemPrompt();
    for (const id of DECLARED) expect(prompt).toContain(`- ${id}: ${CAPABILITY_GUIDE[id].does}`);
    for (const guide of Object.values(CAPABILITY_GUIDE)) {
      if (DECLARED.some((id) => id === guide.id)) continue;
      expect(prompt).not.toContain(`- ${guide.id}: `);
      expect(prompt).not.toContain(guide.does);
    }
  });

  it("says how a page declares and calls each one, and the rules for asking for little", () => {
    const prompt = systemPrompt();
    for (const call of ["mini.fetch(", "mini.ask(", "mini.fs.list(path)", "mini.fs.read(path)", "mini.activity.list({limit})", "mini.sharedData.list()", "mini.sharedData.read(app, set)"]) expect(prompt).toContain(call);
    // One spelling each: with two, models wrote both and the person was asked twice.
    for (const second of ["mini.net.fetch", "mini.model.ask"]) for (const text of [prompt, briefSystemPrompt()]) expect(text).not.toContain(second);
    for (const rule of APP_CAPABILITY_RULES) expect(prompt).toContain(`- ${rule}`);
    expect(prompt).toContain('"uses":[{"id":"<capability>","reason":"<one short plain sentence>"}]');
    for (const id of NEVER_USES) expect(prompt).toContain(id);
    expect(EDIT_INSTRUCTION).toContain("@@USES");
  });

  it("the guide can be narrowed, and skips ids an html app cannot use", () => {
    const lines = appCapabilityBrief(["model", "vault", "host.pty"]);
    expect(lines.filter((line) => /^- [a-z.]+: /.test(line))).toEqual([expect.stringContaining("- model: ")]);
    expect(lines.join("\n")).not.toContain("host names");
    expect(appCapabilityBrief(["net.fetch"]).join("\n")).toContain('Never "*"');
  });

  it("the planner offers the same four and nothing wider", () => {
    const brief = briefSystemPrompt();
    for (const id of APP_USES) expect(brief).toContain(`"${id}"`);
    // Each call the planner may name is one the code is read for.
    for (const call of ["mini.fetch(", "mini.ask("]) expect(brief).toContain(call);
    expect(brief).toContain("Most apps need none");
    expect(brief).not.toContain("vault");
  });
});

describe("parseUses", () => {
  it("keeps an exact public host, lower-cased and without scheme or path", () => {
    expect(parseUses([{ id: "net.fetch", hosts: ["HTTPS://Api.Open-Meteo.com/v1"], reason: " Get the forecast. " }])).toEqual({
      uses: [{ id: "net.fetch", reason: "Get the forecast.", hosts: ["api.open-meteo.com"] }],
      problems: [],
    });
  });

  it.each([
    ["*"],
    ["*.example.com"],
    ["localhost"],
    ["127.0.0.1"],
    ["192.168.1.10"],
    ["[::1]"],
    ["printer.local"],
    ["db.internal"],
    ["intranet"],
    ["api.example.com:8080"],
  ])("refuses the host %s with words the model can act on", (host) => {
    const got = parseUses([{ id: "net.fetch", hosts: [host], reason: "Get data." }]);
    expect(got.uses).toEqual([]);
    expect(got.problems).toHaveLength(1);
    expect(got.problems[0]).toContain(`"${host}"`);
    expect(hostProblem(host)).not.toBeNull();
  });

  it("refuses net.fetch with no host, a use with no reason, and more hosts than the limit", () => {
    expect(parseUses([{ id: "net.fetch", reason: "Get data." }]).problems[0]).toContain('needs "hosts"');
    expect(parseUses([{ id: "model" }]).problems[0]).toContain('plain "reason"');
    const many = parseUses([{ id: "net.fetch", hosts: ["a.example.org", "b.example.org", "c.example.org", "d.example.org"], reason: "Get data." }]);
    expect(many.uses[0]?.hosts).toHaveLength(3);
    expect(many.problems[0]).toContain("at most 3");
  });

  it("refuses ids outside the enabled set, and the never-list by name", () => {
    for (const id of NEVER_USES) {
      const got = parseUses([{ id, reason: "x" }]);
      expect(got.uses).toEqual([]);
      expect(got.problems[0]).toContain(`can never use ${id}`);
    }
    const got = parseUses([{ id: "schedule", reason: "Run on time." }]);
    expect(got.uses).toEqual([]);
    expect(got.problems[0]).toContain('"schedule" is not something an app made here can use');
    expect(got.problems[0]).toContain(APP_USES.join(", "));
  });

  it("ignores storage and notifications (they come from the code) and tolerates no list at all", () => {
    expect(parseUses([{ id: "storage.kv" }, "notify"])).toEqual({ uses: [], problems: [] });
    expect(parseUses(undefined)).toEqual({ uses: [], problems: [] });
    expect(parseUses("net.fetch").problems).toHaveLength(1);
  });
});

describe("parseReply reads the declaration", () => {
  it("from the header of a full reply", () => {
    const parsed = parseReply(weatherReply());
    expect(parsed.kind).toBe("full");
    if (parsed.kind !== "full") return;
    expect(parsed.header.uses).toEqual([{ id: "net.fetch", reason: "Get the forecast for the place you type.", hosts: ["api.open-meteo.com"] }]);
    expect(parsed.header.permissions).toEqual([]);
    expect(parsed.useProblems).toBeUndefined();
  });

  it("from an @@USES line with edit blocks", () => {
    const parsed = parseReply(`@@SAY Added the forecast.\n@@USES [${WEATHER_USE}]\n${edit("a", "b")}`);
    expect(parsed).toMatchObject({ kind: "edits", say: "Added the forecast.", uses: [{ id: "net.fetch", hosts: ["api.open-meteo.com"] }] });
  });

  it("leaves a reply that declares nothing exactly as it was", () => {
    const parsed = parseReply(weatherReply(null, TALLY_SCRIPT));
    expect(parsed.kind).toBe("full");
    if (parsed.kind !== "full") return;
    expect("uses" in parsed.header).toBe(false);
    expect("useProblems" in parsed).toBe(false);
    expect("uses" in parseReply(edit("a", "b"))).toBe(false);
  });

  it("reads a capability written under permissions as a declaration that still needs its parts", () => {
    const parsed = parseReply(`${header(null, '["storage.kv","host.fs"]')}\n${page(TALLY_SCRIPT)}`);
    expect(parsed.kind).toBe("full");
    if (parsed.kind !== "full") return;
    expect(parsed.header.permissions).toEqual(["storage.kv"]);
    expect(parsed.useProblems?.[0]).toContain("host.fs");
  });
});

describe("checkUses", () => {
  it("accepts a declared exact host that the script calls", () => {
    const uses = parseUses(JSON.parse(`[${WEATHER_USE}]`)).uses;
    expect(checkUses(page(WEATHER_SCRIPT), uses)).toEqual([]);
    expect(effectiveUses(page(WEATHER_SCRIPT), uses)).toEqual(uses);
  });

  it("refuses a call that is not declared, saying what to add", () => {
    const [problem] = checkUses(page(WEATHER_SCRIPT), []);
    expect(problem?.code).toBe("app.uses");
    expect(problem?.message).toContain("calls mini.net.fetch but does not declare net.fetch");
    expect(problem?.message).toContain("@@USES");
  });

  it("refuses an address whose host is not listed, but not the SVG namespace", () => {
    const uses = parseUses([{ id: "net.fetch", hosts: ["api.example.org"], reason: "Get data." }]).uses;
    const svg = 'document.createElementNS("http://www.w3.org/2000/svg", "svg");';
    const found = checkUses(page(`${WEATHER_SCRIPT}\n${svg}`), uses);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("names api.open-meteo.com, but net.fetch lists only api.example.org");
  });

  it("drops a declaration the script never calls", () => {
    const uses = parseUses([{ id: "model", reason: "Summarise." }, ...JSON.parse(`[${WEATHER_USE}]`)]).uses;
    expect(calledUses(page(WEATHER_SCRIPT))).toEqual(["net.fetch"]);
    expect(effectiveUses(page(WEATHER_SCRIPT), uses).map((u) => u.id)).toEqual(["net.fetch"]);
  });

  it("a plain fetch is still refused, with the way out named", () => {
    const found = checkApp(page('fetch("https://api.open-meteo.com/v1/forecast");'), { icon: "chart" }).filter((p) => p.code === "html.network");
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain("mini.fetch(");
    expect(checkApp(page(WEATHER_SCRIPT), { icon: "chart" }).filter((p) => p.severity === "error")).toEqual([]);
  });

  it("a new host on net.fetch counts as added; the same list does not", () => {
    const one = parseUses([{ id: "net.fetch", hosts: ["a.example.org"], reason: "x" }]).uses;
    const two = parseUses([{ id: "net.fetch", hosts: ["a.example.org", "b.example.org"], reason: "x" }]).uses;
    expect(addedUses(one, one)).toEqual([]);
    expect(addedUses(two, one)).toEqual(["net.fetch"]);
    expect(addedUses(one, [])).toEqual(["net.fetch"]);
  });
});

describe("runTurn with capabilities", () => {
  it("a generated weather app declares net.fetch with its exact host and reason, and the review says so plainly", async () => {
    const { result, calls } = await turn(draftOf("focus"), "Show the weather from api.open-meteo.com", [weatherReply()]);
    expect(result.status).toBe("done");
    expect(calls).toHaveLength(1);
    const app = result.draft.app;
    expect(app?.header.uses).toEqual([{ id: "net.fetch", reason: "Get the forecast for the place you type.", hosts: ["api.open-meteo.com"] }]);
    expect(app?.turns[0]?.added).toEqual(["net.fetch"]);

    const caps = appCapabilities(app as NonNullable<typeof app>);
    expect(caps).toEqual([{ id: "net.fetch", reason: "Get the forecast for the place you type.", hosts: ["api.open-meteo.com"] }]);
    const mixed = { ...app!, html: page(`${WEATHER_SCRIPT}\nmini.fetch("https://example.org/data");`) };
    expect(appCapabilities(mixed)).toEqual(caps);
    const shown = review(caps[0] as CapDraft);
    expect(shown.sentence).toBe("Send and receive data with api.open-meteo.com");
    expect(shown.sensitive).toBe(false);
    expect(asksSentence(caps)).toBe("send and receive data with api.open-meteo.com");

    const manifest = draftToManifest(result.draft) as { capabilities: unknown[]; entry: Record<string, unknown> };
    expect(manifest.capabilities).toEqual([{ id: "net.fetch", publicOnly: true, hosts: ["api.open-meteo.com"], reason: "Get the forecast for the place you type." }]);
    expect(manifest.entry.worker).toBeUndefined();
    expect(previewConfig(result.draft, { theme: "light", endpointUp: true }).hosts).toEqual(["api.open-meteo.com"]);

    // The installed page is told which calls to give the app; the manifest in the same package declares them.
    const files = unzipStored(installPackage(result.draft));
    expect(files["ui/index.html"]).toContain('{"kv":false,"notify":false,"uses":["net.fetch"],');
    expect(JSON.parse(files["manifest.json"] ?? "{}").capabilities).toEqual(manifest.capabilities);
  });

  it("an app that needs nothing still declares nothing", async () => {
    const { result } = await turn(draftOf("focus"), "A tally counter", [weatherReply(null, TALLY_SCRIPT)]);
    expect(result.status).toBe("done");
    const app = result.draft.app as NonNullable<Draft["app"]>;
    expect("uses" in app.header).toBe(false);
    expect(app.header.permissions).toEqual([]);
    expect(app.turns[0]?.added).toEqual([]);
    expect(appCapabilities(app)).toEqual([]);
    expect((draftToManifest(result.draft) as { capabilities: unknown[] }).capabilities).toEqual([]);
  });

  it("asks the person before a new app that reaches outside itself is kept, with the exact request", async () => {
    const seen: { added: readonly string[]; asks: readonly CapDraft[] }[] = [];
    const approve = async (added: readonly string[], asks: readonly CapDraft[]) => {
      seen.push({ added, asks });
      return false;
    };
    const { result } = await turn(draftOf("focus"), "Show the weather", [weatherReply()], { approve });
    expect(seen).toEqual([{ added: ["net.fetch"], asks: [{ id: "net.fetch", reason: "Get the forecast for the place you type.", hosts: ["api.open-meteo.com"] }] }]);
    expect(result.committed).toBe(false);
    expect(result.status).toBe("stopped");
    expect(result.draft.app).toBeUndefined();
  });

  it("does not ask for a new app that only keeps its own data", async () => {
    let asked = 0;
    const approve = async () => {
      asked += 1;
      return true;
    };
    const { result } = await turn(draftOf("focus"), "A tally", [weatherReply(null, `localStorage.setItem("app:n", "1");\n${TALLY_SCRIPT}`)], { approve });
    expect(result.status).toBe("done");
    expect(asked).toBe(0);
  });

  it("a wildcard host starts a repair turn that names the problem, and the fixed reply is kept", async () => {
    const wild = '[{"id":"net.fetch","hosts":["*"],"reason":"Get the forecast."}]';
    const fix = `@@USES [${WEATHER_USE}]\n${edit('out.textContent = "Loading";', 'out.textContent = "Loading…";')}`;
    const { result, calls } = await turn(draftOf("focus"), "Show the weather", [weatherReply(wild), fix]);
    expect(calls).toHaveLength(2);
    const asked = calls[1]?.messages.at(-1)?.content ?? "";
    expect(asked).toContain('app.uses: net.fetch host "*" is a wildcard');
    expect(result.status).toBe("done");
    expect(result.draft.app?.header.uses?.[0]?.hosts).toEqual(["api.open-meteo.com"]);
  });

  it("a loopback host or an undeclared call that is never fixed leaves the app without the capability", async () => {
    const local = '[{"id":"net.fetch","hosts":["127.0.0.1"],"reason":"Get the forecast."}]';
    const same = edit('out.textContent = "Loading";', 'out.textContent = "Loading…";');
    const other = edit('out.textContent = "Loading…";', 'out.textContent = "Loading";');
    const { result, calls } = await turn(draftOf("focus"), "Show the weather", [weatherReply(local), same, other]);
    expect(calls).toHaveLength(3);
    expect(calls[1]?.messages.at(-1)?.content).toContain("private network");
    expect(calls[2]?.messages.at(-1)?.content).toContain("calls mini.net.fetch but does not declare net.fetch");
    expect(result.status).toBe("failed");
    const app = result.draft.app as NonNullable<Draft["app"]>;
    expect(app.header.uses).toBeUndefined();
    expect(appCapabilities(app)).toEqual([]);
  });

  it("an id outside the enabled set is refused with a message the model can fix", async () => {
    const vault = '[{"id":"vault","reason":"Sign in for you."}]';
    const { result, calls } = await turn(draftOf("focus"), "Sign in to my bank", [weatherReply(vault, TALLY_SCRIPT), edit("<h1>Weather</h1>", "<h1>Tally</h1>")]);
    expect(calls[1]?.messages.at(-1)?.content).toContain("An app made here can never use vault");
    expect(result.status).toBe("done");
    expect(appCapabilities(result.draft.app as NonNullable<Draft["app"]>)).toEqual([]);
  });

  it("an edit that adds a capability with @@USES asks first, and Not now drops it", async () => {
    const made = (await turn(draftOf("focus"), "A tally", [weatherReply(null, TALLY_SCRIPT)])).result.draft;
    const summarise = `@@USES [{"id":"model","reason":"Write a short summary of your count."}]\n${edit(
      "  out.textContent = String(Number(out.textContent) + 1);",
      '  out.textContent = String(Number(out.textContent) + 1);\n  mini.model.ask("Say something about " + out.textContent).then((t) => { out.title = t; }).catch((e) => { out.title = e.message; });',
    )}`;
    const seen: CapDraft[][] = [];
    const kept = await turn(made, "Summarise with my AI model", [summarise], {
      approve: async (_added, asks) => {
        seen.push([...asks]);
        return true;
      },
    });
    expect(seen).toEqual([[{ id: "model", reason: "Write a short summary of your count." }]]);
    expect(kept.result.status).toBe("done");
    expect(kept.result.draft.app?.header.uses).toEqual([{ id: "model", reason: "Write a short summary of your count." }]);
    expect(review({ id: "model" }).sentence).toBe("Ask your connected AI models, using your keys");

    const dropped = await turn(made, "Summarise with my AI model", [summarise], { approve: async () => false });
    expect(dropped.result.committed).toBe(false);
    expect(dropped.result.draft.app?.header.uses).toBeUndefined();
  });

  it("reading files asks for the workspace folder only, read only", () => {
    expect(usesCapabilities(parseUses([{ id: "host.fs", reason: "List the files in your workspace folder." }]).uses)).toEqual([
      { id: "host.fs", reason: "List the files in your workspace folder.", roots: [WORKSPACE_ROOT], mode: "r" },
    ]);
    expect(WORKSPACE_ROOT).toBe(newCapability("host.fs").roots?.[0]);
    expect(review({ id: "host.fs", roots: [WORKSPACE_ROOT], mode: "r" }).sensitive).toBe(false);
    expect(review({ id: "activity.read" }).sensitive).toBe(true);
  });

  it("a stored app keeps only valid uses", async () => {
    const made = (await turn(draftOf("focus"), "Show the weather", [weatherReply()])).result.draft.app;
    const stored = JSON.parse(JSON.stringify(made)) as { header: { uses: unknown[] } };
    stored.header.uses.push({ id: "host.pty", reason: "x" }, { id: "net.fetch", hosts: ["*"], reason: "x" });
    expect(reviveApp(stored)?.header.uses).toEqual(made?.header.uses);
  });
});

describe("the preview never reaches outside the app", () => {
  type Mb = {
    kv(host: unknown, opts: { notify: boolean; uses: string[]; reach?: unknown }): unknown;
    memory(seed?: Record<string, unknown>): { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> };
    start(fn: (local: unknown, session: unknown, mini: Record<string, never>) => unknown): Promise<void>;
  };
  /** Boots the runtime on a bare window and hands back the `mini` object an app with `uses` would get. */
  async function boot(uses: string[], host?: { cap(c: string, o: string, a: Record<string, unknown>): Promise<unknown> }) {
    const listeners = () => {};
    const win = { document: { addEventListener: listeners, removeEventListener: listeners, readyState: "complete", documentElement: { style: { setProperty: listeners, removeProperty: listeners } } }, addEventListener: listeners, parent: { postMessage: listeners } } as unknown as Record<string, unknown>;
    new Function("window", appBootSource())(win);
    const mb = win.__mb as Mb;
    const reach = host ? { sites: ["api.open-meteo.com"], ask: true, live: true } : undefined;
    mb.kv(host ?? mb.memory(), { notify: false, uses, reach });
    // biome-ignore lint/suspicious/noExplicitAny: the generated app's own untyped `mini`
    let mini: any;
    await mb.start((_l, _s, m) => {
      mini = m;
    });
    return mini;
  }

  it("each call is refused with a plain sentence instead of made-up data", async () => {
    const mini = await boot([...APP_USES]);
    await expect(mini.net.fetch("https://api.open-meteo.com/v1/forecast")).rejects.toThrow(PREVIEW_NOTES["net.fetch"]);
    await expect(mini.fs.list(".")).rejects.toThrow(PREVIEW_NOTES["host.fs"]);
    await expect(mini.model.ask("hello")).rejects.toThrow(PREVIEW_NOTES.model);
    await expect(mini.activity.list({ limit: 5 })).rejects.toThrow(PREVIEW_NOTES["activity.read"]);
    await expect(mini.sharedData.list()).rejects.toThrow(PREVIEW_NOTES["shared.data"]);
    for (const note of Object.values(PREVIEW_NOTES)) {
      expect(note).toContain("once the app is added to Mini");
      expect(isPreviewNote(`Error: ${note}`)).toBe(true);
    }
  });

  it("an app gets only the calls it was given", async () => {
    const none = await boot([]);
    expect(Object.keys(none)).toEqual([]);
    const net = await boot(["net.fetch"]);
    expect(Object.keys(net)).toEqual(["net"]);
    expect(Object.isFrozen(net)).toBe(true);
  });

  it("installed, the calls go to the capability route with the shapes the host takes", async () => {
    const calls: unknown[][] = [];
    const host = {
      cap: async (capability: string, op: string, args: Record<string, unknown>) => {
        calls.push([capability, op, args]);
        if (capability === "storage.kv") return { entries: [] };
        if (capability === "net.fetch") return { status: 200, headers: { "content-type": "application/json" }, body: '{"t":21}' };
        if (capability === "host.fs") return op === "list" ? { entries: [{ name: "a.md", kind: "file", size: 3, mtime: 1 }] } : { content: "hi", encoding: "utf8", size: 2 };
        if (capability === "model") return { text: "A summary.", toolUses: [], stopReason: "end" };
        if (capability === "shared.data") return op === "list" ? { sets: [{ app: "dev.mini.creative", set: "sessions", allowed: true }] } : { rows: [{ id: "s1", title: "Roadmap" }] };
        return { items: [{ at: 1, kind: "action.invoke", summary: "Did a thing", result: "ok" }] };
      },
    };
    const mini = await boot([...APP_USES], host);
    expect(mini.net.fetch).toBe(mini.fetch);
    await expect(mini.net.fetch("https://example.org/data")).rejects.toThrow("may not reach");
    await expect(mini.model.ask({ prompt: "  " })).rejects.toThrow("needs a question");
    const r = await mini.net.fetch("https://api.open-meteo.com/v1/forecast");
    expect([r.ok, r.status, await r.json()]).toEqual([true, 200, { t: 21 }]);
    expect(await mini.fs.list()).toEqual([{ name: "a.md", kind: "file", size: 3, mtime: 1 }]);
    expect(await mini.fs.read("a.md")).toBe("hi");
    expect(await mini.model.ask({ system: "Be brief.", prompt: "Summarise", maxTokens: 99999 })).toBe("A summary.");
    expect(await mini.activity.list({ limit: 500 })).toHaveLength(1);
    expect(await mini.sharedData.list()).toEqual([{ app: "dev.mini.creative", set: "sessions", allowed: true }]);
    expect(await mini.sharedData.read("dev.mini.creative", "sessions")).toEqual({ rows: [{ id: "s1", title: "Roadmap" }] });
    expect(calls.slice(1)).toEqual([
      ["net.fetch", "request", { method: "GET", url: "https://api.open-meteo.com/v1/forecast", headers: {} }],
      ["host.fs", "list", { path: "." }],
      ["host.fs", "read", { path: "a.md" }],
      ["model", "complete", { messages: [{ role: "user", content: "Summarise" }], maxTokens: ASK_MAX_TOKENS, stream: false, system: "Be brief." }],
      ["activity.read", "list", { limit: 100 }],
      ["shared.data", "list", {}],
      ["shared.data", "read", { app: "dev.mini.creative", set: "sessions" }],
    ]);
  });

  it("ignores things every app has without asking, such as the inbox", () => {
    const got = parseUses(["inbox", { id: "storage" }, "notify"]);
    expect(got).toEqual({ uses: [], problems: [] });
  });
});
