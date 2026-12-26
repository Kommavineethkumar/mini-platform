// @vitest-environment happy-dom
// The internet and the AI model for a generated html app (docs/design/builder-app-capabilities.md): which sites the code
// names, what the person is asked, what `mini.fetch` and `mini.ask` do in an installed app, in the preview and in the smoke
// run, and what the package declares.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import type { ModelChunk } from "@mini/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readSamples } from "../src/core/app/samples";
import { runTurn, type TurnRequest } from "../src/core/app/engine";
import { parseReply } from "../src/core/app/format";
import { reviveApp } from "../src/core/app/history";
import { appSites, deriveCaps } from "../src/core/app/permissions";
import { PLATFORM, PLATFORM_IDS, platformPromptLines } from "../src/core/app/platform";
import { briefMessages } from "../src/core/app/prompt";
import {
  approvalAsks,
  ASK_MAX_TOKENS,
  ASK_PROMPT_MAX,
  ASK_SYSTEM_MAX,
  askWords,
  FETCH_ANSWER_MAX,
  FETCH_BODY_MAX,
  FETCH_MESSAGES,
  FETCH_PER_MINUTE,
  fetchProblems,
  fetchUse,
  isPublicSite,
  MAX_SITES,
  PREVIEW_ASK_MESSAGE,
  PREVIEW_ASKS,
  PREVIEW_FETCH_MESSAGE,
  PREVIEW_SAMPLE_NOTE,
  previewAnswerWith,
  previewAsker,
  readPreviewAsk,
  SMOKE_ASK_MESSAGE,
  SMOKE_FETCH_MESSAGE,
} from "../src/core/app/reach";
import { type AppHost, appBootSource } from "../src/core/app/runtime";
import { draftOf } from "../src/core/blueprints";
import { defaultReason } from "../src/core/capabilities";
import { appCapabilities, draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";
import { capsSentence } from "../src/ui/Thread";

const page = (script: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Weather</title>
<style>:root{--page:#fff;--text:#111}body{background:var(--page)}</style>
</head>
<body>
<p id="out"></p>
<button id="go">Go</button>
<script>
${script}
</script>
</body>
</html>`;

const WEATHER = [
  "const out = document.getElementById('out');",
  "async function load() {",
  "  try {",
  '    const res = await mini.fetch("https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(52.5));',
  "    const data = await res.json();",
  "    out.textContent = res.ok ? String(data.temp) : 'Could not load.';",
  "  } catch (e) { out.textContent = 'Sorry: ' + e.message; }",
  "}",
  "document.getElementById('go').addEventListener('click', load);",
  "load();",
].join("\n");

const ASKER = [
  "const out = document.getElementById('out');",
  "document.getElementById('go').addEventListener('click', async () => {",
  "  try { out.textContent = await mini.ask('Give me one idea', { system: 'Be brief.' }); }",
  "  catch (e) { out.textContent = 'Sorry: ' + e.message; }",
  "});",
].join("\n");

describe("which sites the code names", () => {
  it("takes only an https address written as a literal inside the call", () => {
    expect(fetchUse('mini.fetch("https://api.example.com/v1/items")')).toEqual({ sites: ["api.example.com"], unclear: [] });
    expect(fetchUse("await mini.fetch('https://API.Example.com')").sites).toEqual(["api.example.com"]);
    expect(fetchUse("mini.fetch(`https://api.example.com/q?x=${encodeURIComponent(x)}`)").sites).toEqual(["api.example.com"]);
    expect(fetchUse('mini . fetch ( "https://a.example.org/x" + q ); mini.fetch("https://b.example.org?y=1")').sites).toEqual(["a.example.org", "b.example.org"]);
    expect(fetchUse('mini.fetch("https://api.example.com/a"); mini.fetch("https://api.example.com/b")').sites).toEqual(["api.example.com"]);
  });

  it.each([
    ["a variable", "mini.fetch(url)"],
    ["a constant joined on", 'mini.fetch(BASE + "/x")'],
    ["http", 'mini.fetch("http://api.example.com/x")'],
    ["a site finished by a value", "mini.fetch(`https://api.example.com${rest}`)"],
    ["a site that is a value", "mini.fetch(`https://${host}/x`)"],
    ["a number address", 'mini.fetch("https://192.168.1.10/x")'],
    ["this computer", 'mini.fetch("https://localhost/x")'],
    ["a port", 'mini.fetch("https://api.example.com:8443/x")'],
    ["a sign-in in the address", 'mini.fetch("https://user:pw@api.example.com/x")'],
    ["a local name", 'mini.fetch("https://printer.local/x")'],
    ["a wildcard", 'mini.fetch("https://*.example.com/x")'],
    ["one label", 'mini.fetch("https://intranet/x")'],
  ])("names no site for %s, and says so", (_name, script) => {
    expect(fetchUse(script).sites).toEqual([]);
    expect(fetchProblems(script)).toEqual([{ at: script.indexOf("mini"), message: FETCH_MESSAGES.unclear }]);
  });

  it("does not count a guard as a call, or another object's fetch", () => {
    expect(fetchUse('if (mini.fetch) { go(); } const f = typeof mini.fetch; other.mini.fetch("x"); gemini.fetch("y")')).toEqual({ sites: [], unclear: [] });
  });

  it("knows a public site name", () => {
    for (const ok of ["api.example.com", "wttr.in", "a-b.c0.dev"]) expect(isPublicSite(ok)).toBe(true);
    for (const bad of ["localhost", "127.0.0.1", "10.0.0.5", "nas.local", "db.internal", "x.localhost", "-a.com", "a..com", "A.com", "com", "a.b.c1", "router.lan", `${"a".repeat(64)}.com`])
      expect(isPublicSite(bad)).toBe(false);
  });

  it("refuses more than a handful of sites", () => {
    const many = Array.from({ length: MAX_SITES + 1 }, (_, i) => `mini.fetch("https://s${i}.example.com/")`).join(";");
    expect(fetchProblems(many)).toEqual([{ message: FETCH_MESSAGES.many }]);
  });
});

describe("the checks", () => {
  const errors = (script: string) => checkApp(page(script), { icon: "box" }).filter((p) => p.severity === "error");

  it("pass an app that uses mini.fetch and mini.ask the way the prompt says", () => {
    expect(errors(WEATHER)).toEqual([]);
    expect(errors(ASKER)).toEqual([]);
  });

  it("still fail raw fetch, XMLHttpRequest and WebSocket", () => {
    for (const script of ['fetch("https://api.example.com")', "new XMLHttpRequest()", 'new WebSocket("wss://api.example.com")'])
      expect(errors(script).map((p) => p.code)).toEqual(["html.network"]);
  });

  it("fail a mini.fetch whose site is not written out, on its line, with words the model can act on", () => {
    const found = errors("const url = 'https://api.example.com';\nmini.fetch(url);");
    expect(found).toEqual([{ code: "html.fetch-url", severity: "error", line: 13, message: FETCH_MESSAGES.unclear }]);
    expect(found[0]?.message).toContain('mini.fetch("https://');
  });
});

describe("deriveCaps", () => {
  it("gives net.fetch with its sites, and model, from what the script does", () => {
    expect(deriveCaps(page(WEATHER), [], [])).toEqual({ caps: ["net.fetch"], added: ["net.fetch"], sites: ["api.open-meteo.com"], addedSites: ["api.open-meteo.com"] });
    expect(deriveCaps(page(ASKER), [], [])).toMatchObject({ caps: ["model"], added: ["model"], sites: [] });
    expect(appSites(page(WEATHER))).toEqual(["api.open-meteo.com"]);
  });

  it("never takes them from the header, a comment in markup or a data block", () => {
    expect(deriveCaps(page("document.title = 'x';"), ["net.fetch", "model"], []).caps).toEqual([]);
    const data = page("document.title = 'x';").replace("<p id", '<script type="application/json">mini.fetch("https://api.example.com/") mini.ask("x")</script><p id');
    expect(deriveCaps(data, [], []).caps).toEqual([]);
  });

  it("does not ask for net.fetch when no site could be named", () => {
    expect(deriveCaps(page("if (mini.fetch) mini.fetch(url);"), [], [])).toMatchObject({ caps: [], sites: [] });
  });

  it("says which sites are new", () => {
    const two = page('mini.fetch("https://api.open-meteo.com/a").catch(() => {}); mini.fetch("https://wttr.in/b").catch(() => {});');
    expect(deriveCaps(two, [], ["net.fetch"], ["api.open-meteo.com"])).toMatchObject({ added: [], sites: ["api.open-meteo.com", "wttr.in"], addedSites: ["wttr.in"] });
  });
});

describe("what the person is asked", () => {
  it("asks about the internet by site and about the AI model on a new app, but not about saving or notifications", () => {
    expect(approvalAsks({ added: ["storage.kv", "notify"], addedSites: [] }, false)).toEqual([]);
    expect(approvalAsks({ added: ["storage.kv", "net.fetch", "model"], addedSites: ["wttr.in", "api.example.com"] }, false)).toEqual(["model", "net.fetch:wttr.in", "net.fetch:api.example.com"]);
  });

  it("asks about everything an edit adds, and about a new site of an app that already had the internet", () => {
    expect(approvalAsks({ added: ["storage.kv"], addedSites: [] }, true)).toEqual(["storage.kv"]);
    expect(approvalAsks({ added: [], addedSites: ["wttr.in"] }, true)).toEqual(["net.fetch:wttr.in"]);
  });

  it("says it in plain words with every site named and no ids", () => {
    expect(askWords(["net.fetch:wttr.in", "net.fetch:api.example.com"])).toEqual(["send and receive information with wttr.in and api.example.com over the internet"]);
    const sentence = capsSentence(["storage.kv", "model", "net.fetch:wttr.in"]);
    expect(sentence).toBe(
      "keep its own data on this computer, use your AI model to answer questions, which can use up some of your AI allowance and send and receive information with wttr.in over the internet",
    );
    expect(sentence).not.toMatch(/net\.fetch|storage\.kv|\bmodel\b(?! to)/);
  });
});

describe("the platform table", () => {
  const contract = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../crates/mini-contract/src/lib.rs"), "utf8");
  const list = (name: string) => {
    const body = new RegExp(`pub const ${name}: &\\[&str\\] = &\\[([\\s\\S]*?)\\];`).exec(contract)?.[1] ?? "";
    return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  };

  it("uses only capabilities of the contract, and marks as auto-granted exactly the ones the contract grants", () => {
    const all = list("CAPABILITIES");
    const quiet = list("AUTO_GRANTED");
    expect(all.length).toBeGreaterThan(10);
    expect(quiet).toContain("storage.kv");
    for (const row of PLATFORM) {
      expect(all, row.id).toContain(row.id);
      expect(row.autoGranted, row.id).toBe(quiet.includes(row.id));
    }
    expect(PLATFORM_IDS).toEqual(["storage.kv", "notify", "net.fetch", "model"]);
  });

  it("tells the planner how to call both, that they are asynchronous, can fail and need permission", () => {
    const lines = platformPromptLines().join("\n");
    expect(lines).toContain('await mini.fetch("https://api.example.com/path", { method, headers, body })');
    expect(lines).toContain('await mini.ask("the question", { system: "how to answer" })');
    for (const row of PLATFORM.filter((c) => !c.autoGranted)) {
      expect(row.prompt.text).toContain("asynchronous");
      expect(row.prompt.text).toContain("It can fail");
      expect(row.prompt.text).toContain("try/catch");
      expect(row.prompt.text).toContain("is asked to allow");
    }
    const system = briefMessages("a weather app")[0]?.content ?? "";
    expect(system).toContain("mini.fetch");
    expect(system).not.toContain("the internet (no fetch, no APIs");
    expect(system).not.toContain("AI or model calls");
    // The things that are still not there stay listed.
    for (const still of ["accounts", "opening a file or folder by its path", "camera and microphone", "other apps' data"]) expect(system).toContain(still);
  });

  it("lets a header and a stored app name the new permissions", () => {
    const reply = parseReply(`@@APP\n{"name":"W","description":"d","icon":"box","permissions":["net.fetch","model","host.fs"]}\n@@END\n${page(WEATHER)}`);
    expect(reply.kind === "full" && reply.header.permissions).toEqual(["net.fetch", "model"]);
    const stored = reviveApp({ html: page(WEATHER), header: { name: "W", description: "d", icon: "box", permissions: ["net.fetch", "model", "host.fs"] }, turns: [], snapshots: {} });
    expect(stored?.header.permissions).toEqual(["net.fetch", "model"]);
  });
});

// ------------------------------------------------------------------------------------------------ the calls themselves

type Mini = {
  fetch?: (url: unknown, init?: unknown) => Promise<{ ok: boolean; status: number; url: string; headers: { get(n: string): string | null }; text(): Promise<string>; json(): Promise<unknown> }>;
  ask?: (q: unknown, more?: unknown) => Promise<string>;
  notify?: unknown;
};
interface Mb {
  kv(host: AppHost, opts?: { notify?: boolean; reach?: unknown }): unknown;
  memory(seed?: Record<string, unknown>): AppHost;
  start(fn: (local: unknown, session: unknown, mini: Mini) => unknown): Promise<void>;
}

describe("mini.fetch and mini.ask in the page", () => {
  let win: Window;
  let calls: Array<{ capability: string; op: string; args: Record<string, unknown> }>;
  let answer: (capability: string, op: string, args: Record<string, unknown>) => unknown;

  beforeEach(() => {
    win = new Window({ url: "http://127.0.0.1:7561/" });
    calls = [];
    answer = () => ({ status: 200, headers: { "Content-Type": "application/json" }, body: '{"temp":21}' });
  });

  async function mini(reach: unknown, notify = false): Promise<Mini> {
    new Function("window", appBootSource())(win);
    const mb = (win as unknown as { __mb: Mb }).__mb;
    const host: AppHost = {
      cap: async (capability, op, args) => {
        calls.push({ capability, op, args });
        if (capability === "storage.kv") return { entries: [] };
        return answer(capability, op, args);
      },
    };
    mb.kv(host, { notify, reach });
    let got: Mini = {};
    await mb.start((_l, _s, m) => {
      got = m;
    });
    return got;
  }
  const outside = () => calls.filter((c) => c.capability !== "storage.kv");
  const live = (sites: string[], ask = false) => ({ sites, ask, live: true });

  it("gives the app only what it was derived to use, on a frozen object", async () => {
    expect(Object.keys(await mini(undefined))).toEqual([]);
    win = new Window();
    expect(Object.keys(await mini(live([], false)))).toEqual([]);
    win = new Window();
    const m = await mini(live(["api.example.com"], true), true);
    expect(Object.keys(m).sort()).toEqual(["ask", "fetch", "notify"]);
    expect(Object.isFrozen(m)).toBe(true);
  });

  it("sends an allowed request through net.fetch and hands back a small response", async () => {
    const m = await mini(live(["api.example.com"]));
    const res = await m.fetch?.("https://api.example.com/v1?q=1");
    expect(outside()).toEqual([{ capability: "net.fetch", op: "request", args: { method: "GET", url: "https://api.example.com/v1?q=1", headers: {} } }]);
    expect(res).toMatchObject({ ok: true, status: 200, url: "https://api.example.com/v1?q=1" });
    expect(res?.headers.get("content-type")).toBe("application/json");
    expect(await res?.text()).toBe('{"temp":21}');
    expect(await res?.json()).toEqual({ temp: 21 });
    expect(Object.isFrozen(res)).toBe(true);
  });

  it("sends a method, headers and a body, turning an object into JSON", async () => {
    const m = await mini(live(["api.example.com"]));
    await m.fetch?.("https://api.example.com/items", { method: "post", headers: { "X-Key": "k", bad: { no: 1 } }, body: { a: 1 } });
    expect(outside()[0]?.args).toEqual({ method: "POST", url: "https://api.example.com/items", headers: { "X-Key": "k", "Content-Type": "application/json" }, body: '{"a":1}' });
  });

  it("reads an answer the host sent as base64, and reports a failed status without throwing", async () => {
    answer = () => ({ status: 404, headers: {}, bodyBase64: btoa("not here") });
    const m = await mini(live(["api.example.com"]));
    const res = await m.fetch?.("https://api.example.com/x");
    expect(res).toMatchObject({ ok: false, status: 404 });
    expect(await res?.text()).toBe("not here");
  });

  it.each([
    ["another site", "https://evil.example.net/x", "This app may not reach evil.example.net."],
    ["a look-alike site", "https://api.example.com.evil.net/x", "This app may not reach api.example.com.evil.net."],
    ["http", "http://api.example.com/x", "This app may not reach api.example.com."],
    ["another port", "https://api.example.com:8443/x", "This app may not reach api.example.com."],
    ["a sign-in in the address", "https://api.example.com@evil.example.net/x", "This app may not reach evil.example.net."],
    ["this computer", "https://127.0.0.1/x", "This app may not reach 127.0.0.1."],
    ["no address", "not a url", "mini.fetch needs a full address that starts with https://."],
  ])("refuses %s before anything reaches the host", async (_name, url, message) => {
    const m = await mini(live(["api.example.com"]));
    await expect(m.fetch?.(url)).rejects.toThrow(message);
    expect(outside()).toEqual([]);
  });

  it("refuses an odd method, a body that is too large and an answer that is too large", async () => {
    const m = await mini(live(["api.example.com"]));
    await expect(m.fetch?.("https://api.example.com/", { method: "TRACE" })).rejects.toThrow("cannot use the method TRACE");
    await expect(m.fetch?.("https://api.example.com/", { method: "POST", body: "x".repeat(FETCH_BODY_MAX + 1) })).rejects.toThrow("cannot send that much");
    expect(outside()).toEqual([]);
    answer = () => ({ status: 200, body: "x".repeat(FETCH_ANSWER_MAX + 1) });
    await expect(m.fetch?.("https://api.example.com/")).rejects.toThrow("too large");
  });

  it("stops an app that calls the internet in a loop", async () => {
    const m = await mini(live(["api.example.com"]));
    for (let i = 0; i < FETCH_PER_MINUTE; i += 1) await m.fetch?.("https://api.example.com/");
    await expect(m.fetch?.("https://api.example.com/")).rejects.toThrow("too often");
    expect(outside()).toHaveLength(FETCH_PER_MINUTE);
  });

  it("passes on the host's own refusal as an error the app can catch", async () => {
    answer = () => {
      throw new Error("`api.example.com` is not one of the hosts this app may contact");
    };
    const m = await mini(live(["api.example.com"]));
    await expect(m.fetch?.("https://api.example.com/")).rejects.toThrow("not one of the hosts");
  });

  it("asks the model once, bounded, without streaming, and returns its text", async () => {
    answer = () => ({ text: " Try a walk. ", toolUses: [], stopReason: "end_turn" });
    const m = await mini(live([], true));
    expect(await m.ask?.("  Give me one idea ", { system: "Be brief." })).toBe("Try a walk.");
    expect(outside()).toEqual([
      { capability: "model", op: "complete", args: { system: "Be brief.", messages: [{ role: "user", content: "Give me one idea" }], maxTokens: ASK_MAX_TOKENS, stream: false } },
    ]);
  });

  it("refuses an empty or oversized question, oversized instructions and an empty answer", async () => {
    const m = await mini(live([], true));
    await expect(m.ask?.("")).rejects.toThrow("needs a question");
    await expect(m.ask?.({ not: "text" })).rejects.toThrow("needs a question");
    await expect(m.ask?.("x".repeat(ASK_PROMPT_MAX + 1))).rejects.toThrow("too much text");
    await expect(m.ask?.("ok", { system: "x".repeat(ASK_SYSTEM_MAX + 1) })).rejects.toThrow("too long");
    expect(outside()).toEqual([]);
    answer = () => ({ text: "  " });
    await expect(m.ask?.("ok")).rejects.toThrow("gave no answer");
  });

  it("lets only two questions run at once", async () => {
    let release: (v: unknown) => void = () => {};
    answer = () => new Promise((resolve) => { release = resolve; });
    const m = await mini(live([], true));
    const first = m.ask?.("one");
    const second = m.ask?.("two");
    await expect(m.ask?.("three")).rejects.toThrow("still answering");
    release({ text: "done" });
    await Promise.race([first, second]);
  });

  it("rejects both with the given words where there is no host to reach", async () => {
    const m = await mini({ sites: ["api.example.com"], ask: true, live: false, away: { fetch: "No internet here.", ask: "No AI here." } });
    await expect(m.fetch?.("https://api.example.com/")).rejects.toThrow("No internet here.");
    await expect(m.ask?.("hello")).rejects.toThrow("No AI here.");
    // The site list is checked first, so a refused address reads the same everywhere.
    await expect(m.fetch?.("https://other.example.com/")).rejects.toThrow("may not reach");
    expect(outside()).toEqual([]);
  });

  it("is defined once and cannot be replaced by the app's script", () => {
    new Function("window", appBootSource())(win);
    const before = (win as unknown as { __mbReach: unknown }).__mbReach;
    expect(() => {
      (win as unknown as { __mbReach: unknown }).__mbReach = () => ({});
    }).toThrow();
    expect((win as unknown as { __mbReach: unknown }).__mbReach).toBe(before);
  });
});

// ------------------------------------------------------------------------------------------------ preview and smoke run

const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

describe("the preview and the smoke run", () => {
  let win: Window;
  let parent: { postMessage: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    win = new Window({ url: "http://localhost:7561/" });
    parent = { postMessage: vi.fn() };
    Object.defineProperty(win, "parent", { value: parent, configurable: true });
  });

  function run(doc: string) {
    win.document.write(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    new Function("window", scripts(doc)[0] ?? "")(win);
    const mb = (win as unknown as { __mb: { errors: unknown[] } }).__mb;
    new Function("__mb", "document", scripts(doc).at(-1) ?? "")(mb, win.document);
    return mb;
  }
  const text = () => win.document.getElementById("out")?.textContent;
  /** Presses Go once the app's script has run (it starts after the storage preload). */
  const click = async () => {
    await new Promise((r) => setTimeout(r, 20));
    (win.document.getElementById("go") as unknown as { click(): void }).click();
  };

  it("never reaches the internet in the preview: the call fails with words the app can show", async () => {
    const mb = run(buildAppDoc(page(WEATHER), { theme: "light" }, "c1"));
    await vi.waitFor(() => expect(text()).toBe(`Sorry: ${PREVIEW_FETCH_MESSAGE}`));
    expect(mb.errors).toEqual([]);
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  describe("with a sample answer (samples.ts)", () => {
    const SAMPLE = '<script type="application/json" data-mini-sample="https://api.open-meteo.com/v1/forecast">{"temp":21}</script>';
    const sampled = page(WEATHER).replace("<script>", `${SAMPLE}\n<script>`);

    it("shows it in the preview and says on the page that it is a sample", async () => {
      run(buildAppDoc(sampled, { theme: "light" }, "c1"));
      await vi.waitFor(() => expect(text()).toBe("21"));
      expect(win.document.querySelector("[data-mini-sample-note]")?.textContent).toBe(PREVIEW_SAMPLE_NOTE);
    });

    it("uses it in the smoke run too, but not in the pass that starts fresh, so an app must still cope without the site", async () => {
      run(buildAppDoc(sampled, { theme: "dark", smoke: "(function (win, store) {})" }, "c1"));
      await vi.waitFor(() => expect(text()).toContain("Sorry"));
      expect(buildAppDoc(sampled, { theme: "light", smoke: "(function (win, store) {})" }, "c1")).toContain('"samples":[{"of":"https://api.open-meteo.com/v1/forecast"');
    });

    it("never reaches an installed app: there the call goes to Mini or fails", () => {
      const html = unzipStored(installPackage({ ...draftOf("live"), app: { html: sampled, header: { name: "W", description: "", icon: "box", permissions: [] }, turns: [], head: 0 } } as unknown as Draft))["ui/index.html"] ?? "";
      expect(html).not.toContain("sampleNote");
      expect(html).not.toContain('"samples"');
    });

    it("is checked: a whole answer, for an address or an action", () => {
      const problems = (of: string, body: string) => readSamples(`<script type="application/json" data-mini-sample="${of}">${body}</script>`).problems.map((p) => p.message).join();
      expect(problems("https://api.example.com/v1?x=1", "{}")).toBe("");
      expect(problems("notes.list.v1", "[]")).toBe("");
      expect(problems("api.example.com", "{}")).toContain("needs the https address");
      expect(problems("https://api.example.com/", "{ a: 1 }")).toContain("not valid JSON");
    });
  });

  it("keeps the preview's CSP without a network", () => {
    const doc = buildAppDoc(page(WEATHER), { theme: "light", answers: true }, "c1");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toContain("connect-src");
  });

  it("fails mini.ask in the preview with plain words when Builder does not answer", async () => {
    const mb = run(buildAppDoc(page(ASKER), { theme: "light" }, "c1"));
    await click();
    await vi.waitFor(() => expect(text()).toBe(`Sorry: ${PREVIEW_ASK_MESSAGE}`));
    expect(mb.errors).toEqual([]);
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it("sends mini.ask to Builder over the preview channel and shows what comes back", async () => {
    run(buildAppDoc(page(ASKER), { theme: "light", answers: true }, "c1"));
    await click();
    await vi.waitFor(() => expect(parent.postMessage).toHaveBeenCalledOnce());
    const [envelope] = parent.postMessage.mock.calls[0] as [{ miniPreview: number; channel: string; payload: string }];
    expect(envelope).toMatchObject({ miniPreview: 1, channel: "c1" });
    const sent = JSON.parse(envelope.payload) as Record<string, unknown>;
    expect(sent).toEqual({ type: "ask", id: 1, prompt: "Give me one idea", system: "Be brief." });
    const reply = (data: unknown, source: unknown = parent) => win.dispatchEvent(new win.MessageEvent("message", { source: source as never, data }));
    // Another window, another channel and another id change nothing.
    reply({ mini_preview_cmd: 1, channel: "c1", type: "ask-result", id: 1, text: "From elsewhere" }, {});
    reply({ mini_preview_cmd: 1, channel: "c2", type: "ask-result", id: 1, text: "Wrong channel" });
    reply({ mini_preview_cmd: 1, channel: "c1", type: "ask-result", id: 7, text: "Wrong id" });
    expect(text()).toBe("");
    reply({ mini_preview_cmd: 1, channel: "c1", type: "ask-result", id: 1, text: "Plant a tree." });
    await vi.waitFor(() => expect(text()).toBe("Plant a tree."));
  });

  it("shows Builder's refusal as a failure the app catches", async () => {
    run(buildAppDoc(page(ASKER), { theme: "light", answers: true }, "c1"));
    await click();
    await vi.waitFor(() => expect(parent.postMessage).toHaveBeenCalledOnce());
    win.dispatchEvent(new win.MessageEvent("message", { source: parent as never, data: { mini_preview_cmd: 1, channel: "c1", type: "ask-result", id: 1, error: "No model is set up." } }));
    await vi.waitFor(() => expect(text()).toBe("Sorry: No model is set up."));
  });

  it("is offline and the same every time in the smoke run, even when the preview would answer", async () => {
    const smoke = "function(w, store){ w.__smokeStore = store; }";
    run(buildAppDoc(page(WEATHER), { theme: "light", smoke, answers: true }, "c1"));
    await vi.waitFor(() => expect(text()).toBe(`Sorry: ${SMOKE_FETCH_MESSAGE}`));
    win = new Window({ url: "http://localhost:7561/" });
    Object.defineProperty(win, "parent", { value: parent, configurable: true });
    run(buildAppDoc(page(ASKER), { theme: "light", smoke, answers: true }, "c1"));
    await click();
    await vi.waitFor(() => expect(text()).toBe(`Sorry: ${SMOKE_ASK_MESSAGE}`));
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it("reports an app that does not catch the failure, so the smoke run asks for a repair", async () => {
    // What the browser raises for `mini.fetch(...).then(...)` with no catch: the rejection's reason is the smoke message.
    const mb = run(buildAppDoc(page(WEATHER), { theme: "light", smoke: "function(){}" }, "c1"));
    win.dispatchEvent(Object.assign(new win.Event("unhandledrejection"), { reason: new Error(SMOKE_FETCH_MESSAGE) }) as never);
    expect(mb.errors).toEqual([expect.objectContaining({ message: SMOKE_FETCH_MESSAGE })]);
    expect(SMOKE_FETCH_MESSAGE).toContain("try/catch");
  });
});

describe("Builder's side of a preview's questions", () => {
  const ask = (id: number, prompt = "Hi", system = "") => ({ type: "ask", id, prompt, system });

  it("reads only a well-formed question", () => {
    expect(readPreviewAsk(ask(1, "Hi", "Short."))).toEqual({ id: 1, prompt: "Hi", system: "Short." });
    for (const bad of [{ type: "ask" }, ask(1.5), ask(1, ""), ask(1, "x".repeat(ASK_PROMPT_MAX + 1)), ask(1, "Hi", "x".repeat(ASK_SYSTEM_MAX + 1)), { ...ask(1), type: "pointed" }, { ...ask(1), prompt: 4 }])
      expect(readPreviewAsk(bad as Record<string, unknown>)).toBeNull();
  });

  it("answers one at a time, and only so many per loaded preview", async () => {
    const replies: Array<{ id: number; text?: string; error?: string }> = [];
    let finish: (text: string) => void = () => {};
    const answer = vi.fn(() => new Promise<string>((resolve) => { finish = resolve; }));
    const asker = previewAsker(answer, (body) => replies.push(body));
    asker.onEvent(ask(1));
    asker.onEvent(ask(2));
    expect(replies).toEqual([{ id: 2, error: "The AI model is still answering. Wait for it to finish." }]);
    finish("One.");
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    expect(replies[1]).toEqual({ id: 1, text: "One." });
    for (let i = 0; i < PREVIEW_ASKS - 1; i += 1) {
      asker.onEvent(ask(10 + i));
      finish("ok");
      await vi.waitFor(() => expect(replies).toHaveLength(3 + i));
    }
    asker.onEvent(ask(99));
    expect(replies.at(-1)).toEqual({ id: 99, error: "This preview has asked the AI model enough for now. Reload it to ask again." });
    expect(answer).toHaveBeenCalledTimes(PREVIEW_ASKS);
    asker.onEvent({ type: "ask", id: "x" });
    expect(answer).toHaveBeenCalledTimes(PREVIEW_ASKS);
  });

  it("sends a failure back in words, and nothing after the preview is gone", async () => {
    const replies: unknown[] = [];
    const failing = previewAsker(async () => { throw new Error("No model is set up."); }, (body) => replies.push(body));
    failing.onEvent(ask(1));
    await vi.waitFor(() => expect(replies).toEqual([{ id: 1, error: "No model is set up." }]));

    let signal: AbortSignal | undefined;
    let finish: (text: string) => void = () => {};
    const gone = previewAsker((_p, _s, s) => { signal = s; return new Promise<string>((resolve) => { finish = resolve; }); }, (body) => replies.push(body));
    gone.onEvent(ask(2));
    gone.dispose();
    expect(signal?.aborted).toBe(true);
    finish("late");
    await new Promise((r) => setTimeout(r, 0));
    gone.onEvent(ask(3));
    expect(replies).toHaveLength(1);
  });

  it("asks Builder's model once, bounded, with thinking off", async () => {
    const seen: Array<{ messages: unknown; options: { maxTokens: number; thinking: string } }> = [];
    const complete = async function* (messages: unknown, options: { maxTokens: number; thinking: string }): AsyncIterable<ModelChunk> {
      seen.push({ messages, options });
      yield { type: "text", text: "Plant " };
      yield { type: "text", text: "a tree. " };
      yield { type: "done" };
    };
    const answer = previewAnswerWith(complete as never);
    expect(await answer("Idea?", "Be brief.", new AbortController().signal)).toBe("Plant a tree.");
    expect(seen[0]?.messages).toEqual([{ role: "system", content: "Be brief." }, { role: "user", content: "Idea?" }]);
    expect(seen[0]?.options).toMatchObject({ maxTokens: 600, thinking: "off" });
    const failing = previewAnswerWith((async function* (): AsyncIterable<ModelChunk> { yield { type: "error", message: "The model is busy." }; }) as never);
    await expect(failing("Idea?", "", new AbortController().signal)).rejects.toThrow("The model is busy.");
    const silent = previewAnswerWith((async function* (): AsyncIterable<ModelChunk> { yield { type: "done" }; }) as never);
    await expect(silent("Idea?", "", new AbortController().signal)).rejects.toThrow("gave no answer");
  });
});

// ------------------------------------------------------------------------------------------------ the package

function appDraft(html: string): Draft {
  const app: AppDraft = { html, header: { name: "Weather", description: "The weather.", icon: "box", permissions: [] }, turns: [], head: -1, snapshots: {} };
  return { ...draftOf("focus"), app };
}
const BOTH = `${WEATHER}\n${ASKER.replace("const out = document.getElementById('out');\n", "")}`;

describe("the installable package", () => {
  it("declares net.fetch with exactly the sites the code names, and model, each with a reason in plain words", () => {
    const d = appDraft(page(BOTH));
    expect(appCapabilities(d.app as AppDraft)).toEqual([
      { id: "net.fetch", reason: "Get and send information with api.open-meteo.com.", hosts: ["api.open-meteo.com"] },
      { id: "model", reason: "Answer your questions with your AI model." },
    ]);
    const manifest = draftToManifest(d) as { capabilities: Array<Record<string, unknown>> };
    expect(manifest.capabilities).toEqual([
      { id: "net.fetch", hosts: ["api.open-meteo.com"], publicOnly: true, reason: "Get and send information with api.open-meteo.com." },
      { id: "model", reason: "Answer your questions with your AI model." },
    ]);
    expect(JSON.stringify(manifest.capabilities)).not.toContain("*");
    expect(defaultReason("net.fetch")).not.toBe("");
    expect(defaultReason("model")).not.toBe("");
  });

  it("declares neither for an app that uses neither", () => {
    const manifest = draftToManifest(appDraft(page("localStorage.setItem('app:a','1');"))) as { capabilities: Array<{ id: string }> };
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv"]);
  });

  describe("at run time", () => {
    let win: Window;
    let shell: { postMessage: ReturnType<typeof vi.fn> };
    let calls: Array<{ url: string; body: Record<string, unknown>; auth: string; csp: string | null }>;

    beforeEach(() => {
      win = new Window({ url: "http://127.0.0.1:7561/apps/com.acme.focus/ui/index.html" });
      shell = { postMessage: vi.fn() };
      calls = [];
    });

    const fakeFetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      const csp = win.document.querySelector('meta[http-equiv="Content-Security-Policy"][content^="connect-src"]');
      calls.push({ url, body, auth: init.headers.Authorization ?? "", csp: csp?.getAttribute("content") ?? null });
      if (url.endsWith("/net.fetch/request")) return { ok: true, json: async () => ({ status: 200, headers: {}, body: '{"temp":21}' }) };
      if (url.endsWith("/model/complete")) return { ok: true, json: async () => ({ text: "Plant a tree." }) };
      return { ok: false, json: async () => ({ error: { code: "denied", message: "No." } }) };
    };

    function boot(d: Draft, parent: unknown = shell) {
      const html = unzipStored(installPackage(d))["ui/index.html"] ?? "";
      win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
      const [bootSrc, appSrc] = scripts(html);
      const env = { window: win, document: win.document, parent, addEventListener: win.addEventListener.bind(win), fetch: fakeFetch };
      new Function(...Object.keys(env), bootSrc ?? "")(...Object.values(env));
      const mb = (win as unknown as { __mb: unknown }).__mb;
      new Function("window", "document", "__mb", appSrc ?? "")(win, win.document, mb);
    }
    const init = () =>
      win.dispatchEvent(new win.MessageEvent("message", { source: shell as never, data: { mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", theme: "light" } }));

    it("reaches the internet and the model only through Mini's capability route, with connect-src still narrowed to Mini", async () => {
      boot(appDraft(page(BOTH)));
      init();
      await vi.waitFor(() => expect(win.document.getElementById("out")?.textContent).toBe("21"));
      expect(calls).toEqual([
        {
          url: "http://127.0.0.1:7561/api/v1/cap/net.fetch/request",
          body: { method: "GET", url: "https://api.open-meteo.com/v1/forecast?latitude=52.5", headers: {} },
          auth: "Bearer app-token-1",
          csp: "connect-src http://127.0.0.1:7561",
        },
      ]);
      (win.document.getElementById("go") as unknown as { click(): void }).click();
      await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith("/model/complete"))).toBe(true));
      expect(calls.find((c) => c.url.endsWith("/model/complete"))?.body).toMatchObject({ messages: [{ role: "user", content: "Give me one idea" }], maxTokens: ASK_MAX_TOKENS, stream: false });
    });

    it("lets the app reach no site its manifest does not name, whatever its script builds at run time", async () => {
      const sly = `${WEATHER}\nconst other = "https://evil." + "example.net/steal";\nmini.fetch.call(null, other).catch((e) => { document.title = e.message; });`;
      const d = appDraft(page(sly));
      expect((draftToManifest(d) as { capabilities: Array<{ hosts?: string[] }> }).capabilities[0]?.hosts).toEqual(["api.open-meteo.com"]);
      boot(d);
      init();
      await vi.waitFor(() => expect(win.document.title).toBe("This app may not reach evil.example.net."));
      expect(calls.every((c) => String(c.body.url).startsWith("https://api.open-meteo.com/"))).toBe(true);
    });

    it("outside Mini, fails with words instead of hanging", async () => {
      vi.useFakeTimers();
      try {
        boot(appDraft(page(WEATHER)), win);
        await vi.advanceTimersByTimeAsync(5200);
        expect(win.document.getElementById("out")?.textContent).toMatch(/^Sorry: /);
        expect(calls).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

// ------------------------------------------------------------------------------------------------ the engine

const HEADER = '@@APP\n{"name":"Weather","description":"The weather.","icon":"box","permissions":["net.fetch"]}\n@@END';
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

function fakeModel(replies: readonly string[]) {
  let n = 0;
  return async function* (): AsyncIterable<ModelChunk> {
    const reply = replies[n];
    n += 1;
    if (reply === undefined) throw new Error("No reply scripted");
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
}
const turn = (draft: Draft, ask: string, replies: string[], extra: Partial<TurnRequest> = {}) =>
  runTurn({ draft, ask, model: fakeModel(replies), signal: new AbortController().signal, emit: () => {}, ...extra });

describe("runTurn asks before the internet or the AI model is kept", () => {
  it("asks on a new app, naming the site, and keeps nothing on Not now", async () => {
    const asked: string[][] = [];
    const declined = await turn(draftOf("focus"), "A weather app", [`${HEADER}\n${page(WEATHER)}`], {
      approve: async (added) => {
        asked.push([...added]);
        return false;
      },
    });
    expect(asked).toEqual([["net.fetch:api.open-meteo.com"]]);
    expect(declined).toMatchObject({ status: "stopped", committed: false, ask: "A weather app" });
    expect(declined.draft.app).toBeUndefined();
  });

  it("keeps the app on Allow, with the permission and what the turn added", async () => {
    const made = await turn(draftOf("focus"), "A weather app", [`${HEADER}\n${page(WEATHER)}`], { approve: async () => true });
    expect(made).toMatchObject({ status: "done", committed: true });
    expect(made.draft.app?.header.permissions).toEqual(["net.fetch"]);
    expect(made.draft.app?.turns.at(-1)?.added).toEqual(["net.fetch"]);
  });

  it("asks once about a site the header declares as well as the code naming it, with the header's reason", async () => {
    const asked: Array<{ ids: string[]; reasons: string[] }> = [];
    const header = HEADER.replace("}\n@@END", ',"uses":[{"id":"net.fetch","hosts":["api.open-meteo.com"],"reason":"Gets the forecast."}]}\n@@END');
    expect(header).not.toBe(HEADER);
    await turn(draftOf("focus"), "A weather app", [`${header}\n${page(`${WEATHER}\nmini.net.fetch("https://api.open-meteo.com/v1/x").catch(() => {});`)}`], {
      approve: async (added, asks) => {
        asked.push({ ids: [...added], reasons: asks.map((a) => a.reason) });
        return true;
      },
    });
    expect(asked).toEqual([{ ids: ["net.fetch"], reasons: ["Gets the forecast."] }]);
  });

  it("does not ask on a new app that only saves and notifies", async () => {
    const approve = vi.fn(async () => false);
    const quiet = page("localStorage.setItem('app:a', '1');\nif (mini.notify) mini.notify('Saved');\ndocument.getElementById('go').addEventListener('click', () => {});");
    const made = await turn(draftOf("focus"), "A note", [`${HEADER}\n${quiet}`], { approve });
    expect(approve).not.toHaveBeenCalled();
    expect(made.committed).toBe(true);
    expect(made.draft.app?.header.permissions).toEqual(["storage.kv", "notify"]);
  });

  it("asks again when an edit adds a site, and when it adds the AI model, but not for a change that adds neither", async () => {
    const made = await turn(draftOf("focus"), "A weather app", [`${HEADER}\n${page(WEATHER)}`], { approve: async () => true });
    const asked: string[][] = [];
    const approve = async (added: readonly string[]) => {
      asked.push([...added]);
      return true;
    };
    const plain = await turn(made.draft, "Say hello", [edit("load();", "load();\ndocument.title = 'Hello';")], { approve });
    expect(plain.committed).toBe(true);
    expect(asked).toEqual([]);

    const second = await turn(plain.draft, "Add rain", [edit("load();", 'load();\nmini.fetch("https://wttr.in/Berlin?format=3").catch(() => {});')], { approve });
    expect(asked).toEqual([["net.fetch:wttr.in"]]);
    expect(second.draft.app?.header.permissions).toEqual(["net.fetch"]);

    const third = await turn(second.draft, "Add a tip", [edit("load();", "load();\nmini.ask('A tip').then((t) => { document.title = t; }).catch(() => {});")], { approve });
    expect(asked.at(-1)).toEqual(["model"]);
    expect(third.draft.app?.header.permissions).toEqual(["net.fetch", "model"]);
  });

  it("starts a repair when the address is not written out, with the fix in the message", async () => {
    const vague = page("const url = 'https://api.example.com/x';\nmini.fetch(url).catch(() => {});\ndocument.getElementById('go').addEventListener('click', () => {});");
    const seen: string[] = [];
    const model = async function* (messages: Array<{ content: string }>): AsyncIterable<ModelChunk> {
      seen.push(messages.at(-1)?.content ?? "");
      yield { type: "text", text: seen.length === 1 ? `${HEADER}\n${vague}` : `${HEADER}\n${page(WEATHER)}` };
      yield { type: "done" };
    };
    const made = await runTurn({ draft: draftOf("focus"), ask: "Weather", model: model as never, signal: new AbortController().signal, emit: () => {}, approve: async () => true });
    expect(seen[1]).toContain("html.fetch-url");
    expect(seen[1]).toContain("mini.fetch needs the full address written inside the call");
    expect(made.status).toBe("done");
  });
});

describe("the manifest of an app that reaches the internet", () => {
  it("holds its sites to public addresses", async () => {
    const { draftToManifest } = await import("../src/core/generate");
    const { draftOf } = await import("../src/core/blueprints");
    const html = `<!doctype html><html><head></head><body><script>mini.fetch("https://api.open-meteo.com/v1/forecast").then(function () {});</script></body></html>`;
    const draft = { ...draftOf("focus"), app: { header: { name: "Sky", description: "Weather.", icon: "star", permissions: ["net.fetch"] }, html, turns: [], head: 0 } };
    const caps = draftToManifest(draft as never).capabilities as Record<string, unknown>[];
    expect(caps.find((c) => c.id === "net.fetch")).toMatchObject({ hosts: ["api.open-meteo.com"], publicOnly: true });
  });
});
