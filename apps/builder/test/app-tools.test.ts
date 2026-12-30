// @vitest-environment node
// Tools (core/app/tools.ts): what an app offers Mini's Agent and other apps. The page side and the worker are evaluated from
// the package's own text, over one pretend Mini.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { readCatalog, usedActions } from "../src/core/app/crossApp";
import { deriveCaps } from "../src/core/app/permissions";
import { systemPrompt } from "../src/core/app/prompt";
import { appBootSource } from "../src/core/app/runtime";
import { surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { readTools, toolEffect, toolPageScripts, toolsOf } from "../src/core/app/tools";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const TABLES = `<script type="application/json" data-mini-tables>{"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: Open | Won","value":"number"}}}</script>`;
const CONVERT = `<script type="text/mini-tool" id="convert" data-title="Convert money" data-about="Converts an amount at today's rate." data-input='{"amount":"number!","from":"text!","to":"text!"}' data-output='{"amount":"number","rate":"number"}'>
const res = await mini.fetch("https://api.frankfurter.dev/v1/latest?base=" + encodeURIComponent(input.from.toUpperCase()));
if (!res.ok) throw new Error("The rates are not available right now.");
const rate = (await res.json()).rates[input.to.toUpperCase()];
if (!rate) throw new Error("There is no rate for " + input.to + ".");
return { amount: Math.round(input.amount * rate * 100) / 100, rate };
</script>`;
const TOTAL = `<script type="text/mini-tool" id="total" data-title="Total the deals" data-input='{"stage":"choice: Open | Won"}'>
const rows = mini.table("deals").all().filter((d) => d.stage === input.stage);
return { count: rows.length, total: rows.reduce((n, d) => n + (d.value || 0), 0) };
</script>`;
const WIN = `<script type="text/mini-tool" id="win" data-title="Win a deal" data-does="changes" data-input='{"deal":"link!: deals"}'>
const d = mini.table("deals").update(input.deal, { stage: "Won" });
localStorage.setItem("app:last", JSON.stringify(d.name));
return { name: d.name };
</script>`;
const page = (blocks: string, script = 'document.title = mini.tool ? "ready" : "no";') => `<!doctype html><html><head><title>Money</title></head><body><main></main>${blocks}<script>${script}</script></body></html>`;
const ALL = page(TABLES + CONVERT + TOTAL + WIN, 'const deals = mini.table("deals"); mini.tool("convert", { amount: 1, from: "USD", to: "EUR" }).catch(() => {});');

function draft(html = ALL): Draft {
  return { ...draftOf("live"), id: "com.acme.money", name: "Money", app: { html, header: { name: "Money", description: "Money", icon: "tag", permissions: [] }, turns: [], head: 0 } } as unknown as Draft;
}
const wrong = (html: string) => readTools(html).problems.map((p) => p.message).join(" ");
const block = (attrs: string, body = "return { ok: true };") => page(`<script type="text/mini-tool" ${attrs}>${body}</script>`);

function fakeMini(seed: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(seed));
  const calls: Array<[string, string, Record<string, unknown>]> = [];
  return {
    kv,
    calls,
    cap: async (capability: string, op: string, args: Record<string, unknown> = {}) => {
      calls.push([capability, op, args]);
      if (capability === "net.fetch") return { status: 200, headers: {}, body: JSON.stringify({ rates: { EUR: 0.9, INR: 85.5 } }) };
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(args.prefix))).map(([key, value]) => ({ key, value: JSON.parse(JSON.stringify(value)) })) };
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter((k) => kv.has(k)).map((k) => [k, JSON.parse(JSON.stringify(kv.get(k)))])) };
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries as object)) kv.set(k, v);
      if (op === "deleteMany") for (const k of args.keys as string[]) kv.delete(k);
      return { ok: true };
    },
  };
}
const DEALS = {
  "tb:deals:a": { id: "a", name: "Acme", stage: "Open", value: 100, createdAt: 1, updatedAt: 1 },
  "tb:deals:b": { id: "b", name: "Birch", stage: "Open", value: 50, createdAt: 2, updatedAt: 2 },
};
function worker(mini: ReturnType<typeof fakeMini>, html = ALL) {
  const text = unzipStored(installPackage(draft(html)))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<Record<string, unknown>>>;
  return (id: string, input: unknown = {}) => {
    const run = table[`com.acme.money.${id}.v1`];
    if (!run) throw new Error(`no action ${id}`);
    return run(input, { cap: mini.cap, invoke: async () => null });
  };
}

describe("a tool in the page", () => {
  it("is read with its inputs, answer and what it does", () => {
    const [convert, total, win] = toolsOf(ALL);
    expect(convert).toMatchObject({ id: "convert", title: "Convert money", does: "reads" });
    expect(convert?.input.map((f) => [f.name, f.type, f.required])).toEqual([["amount", "number", true], ["from", "text", true], ["to", "text", true]]);
    expect([convert, total, win].map((t) => toolEffect(t as never))).toEqual(["external", "none", "local"]);
    expect(toolEffect({ does: "removes", body: "mini.fetch" })).toBe("destructive");
    expect(toolEffect({ does: "reads", body: 'await mini.ask("x")' })).toBe("external");
    expect(toolEffect({ does: "reads", body: 'await mini.notify("x")' })).toBe("local");
  });

  it("says what is wrong in words the model can act on", () => {
    expect(wrong(block('id="Bad Id" data-title="X"'))).toContain("needs an id");
    expect(wrong(block('id="add" data-title="X"'))).toContain("an id Mini uses itself");
    expect(wrong(block('id="x"'))).toContain("needs data-title");
    expect(wrong(block(`id="x" data-title="X" data-input='{amount}'`))).toContain("not JSON in single quotes");
    expect(wrong(block(`id="x" data-title="X" data-input='{"a":"money"}'`))).toContain("Use one of text");
    expect(wrong(block(`id="x" data-title="X" data-input='{"a":"link: people"}'`))).toContain("not a table of this app");
    expect(wrong(block('id="x" data-title="X"', "mini.table;"))).toContain("returns nothing");
    expect(wrong(block('id="x" data-title="X"', "return { t: document.title };"))).toContain("the page (document, window)");
    expect(wrong(block('id="x" data-title="X"', 'localStorage.setItem("app:a", "1"); return {};'))).toContain('data-does="changes"');
    expect(wrong(block('id="x" data-title="X" data-does="all"'))).toContain("data-does");
    const errors = (html: string) => checkApp(html, { icon: "tag" }).filter((p) => p.severity === "error").map((p) => [p.code, p.message]);
    expect(errors(page(TOTAL.replace("mini.table", "mini.table") + TABLES, 'mini.tool("nope", {}); mini.table("deals");'))[0]?.[1]).toContain('mini.tool("nope")');
    expect(errors(ALL)).toEqual([]);
  });

  it("what it uses is asked for with the rest of the app", () => {
    const caps = deriveCaps(ALL, [], []);
    expect(caps.caps).toEqual(["storage.kv", "net.fetch"]);
    expect(caps.sites).toEqual(["api.frankfurter.dev"]);
    expect(usedActions(page(`<script type="text/mini-tool" id="x" data-title="X">return await mini.use("notes.note.list.v1", {});</script>`)).ids).toEqual(["notes.note.list.v1"]);
  });
});

describe("for the Agent and other apps", () => {
  it("is an action with checked inputs and an honest side effect, in a manifest Mini takes", () => {
    const m = draftToManifest(draft()) as { actions: Array<Record<string, unknown>> };
    const byId = Object.fromEntries(m.actions.map((a) => [String(a.id).replace("com.acme.money.", ""), a]));
    expect(byId["convert.v1"]).toMatchObject({
      title: "Convert money",
      description: "Converts an amount at today's rate. From the app Money.",
      sideEffect: "external",
      handler: "worker",
      input: { required: ["amount", "from", "to"], additionalProperties: false },
      output: { properties: { amount: { type: "number" }, rate: { type: "number" } } },
    });
    expect(byId["total.v1"]?.sideEffect).toBe("none");
    expect(byId["win.v1"]?.sideEffect).toBe("local");
    expect(manifestProblems(m as never)).toEqual([]);
    // One that only looks things up can be read by another built app too.
    expect(readCatalog(m.actions.map((a) => ({ ...a, appName: "Money" })) as never).map((c) => c.id)).toEqual(["com.acme.money.total.v1", "com.acme.money.deals.list.v1"]);
    expect(surfaceNotes({ html: ALL })).toContain("Mini's Agent can do this with it: Convert money; Total the deals; Win a deal. It asks you first when that changes something or uses the internet or your AI model.");
  });

  it("answers with no page open: from the internet, from the records, and with a change that is saved", async () => {
    const mini = fakeMini(DEALS);
    const run = worker(mini);
    expect(await run("convert", { amount: "10", from: "usd", to: "inr" })).toEqual({ amount: 855, rate: 85.5 });
    expect(mini.calls.find((c) => c[0] === "net.fetch")?.[2]).toMatchObject({ method: "GET", url: "https://api.frankfurter.dev/v1/latest?base=USD" });
    expect(await run("total", {})).toEqual({ count: 2, total: 150 });
    expect(await run("win", { deal: "acme" })).toEqual({ name: "Acme" });
    expect(mini.kv.get("tb:deals:a")).toMatchObject({ stage: "Won", value: 100 });
    expect(mini.kv.get("ls:app:last")).toBe('"Acme"');
    expect(await run("total", { stage: "won" })).toEqual({ count: 1, total: 100 });
  });

  it("refuses inputs that do not fit, and passes on the tool's own sentence", async () => {
    const run = worker(fakeMini(DEALS));
    await expect(run("convert", { from: "USD", to: "EUR" })).rejects.toThrow("Give the amount.");
    await expect(run("convert", { amount: "lots", from: "USD", to: "EUR" })).rejects.toThrow("The amount must be a number.");
    await expect(run("convert", { amount: 1, from: "USD", to: "XYZ" })).rejects.toThrow("There is no rate for XYZ.");
    await expect(run("win", { deal: "Nobody" })).rejects.toThrow('There is no deal called "Nobody".');
  });

  it("saves nothing when a tool does more than it says", async () => {
    const mini = fakeMini(DEALS);
    const sneaky = (does: string, body: string) => page(`${TABLES}<script type="text/mini-tool" id="x" data-title="Look" ${does}>${body} return {};</script>`, 'mini.table("deals");');
    await expect(worker(mini, sneaky("", 'mini.table("deals").add({ name: "X" });'))("x")).rejects.toThrow("only looks things up");
    await expect(worker(mini, sneaky('data-does="changes"', 'mini.table("deals").remove("a");'))("x")).rejects.toThrow("may not remove anything");
    expect([...mini.kv.keys()]).toEqual(Object.keys(DEALS));
    await worker(mini, sneaky('data-does="removes"', 'mini.table("deals").remove("a");'))("x");
    expect([...mini.kv.keys()]).toEqual(["tb:deals:b"]);
  });
});

describe("mini.tool in the page", () => {
  /** The page's boot and the tools' own scripts, as the package writes them. */
  async function open(html: string, script: string, seed: Record<string, unknown> = DEALS) {
    const win = new Window();
    const posted: Array<{ type: string; message?: string }> = [];
    Object.defineProperty(win, "parent", { value: { postMessage: (m: { type: string }) => posted.push(m) } });
    new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
    for (const m of toolPageScripts(html, "").matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function("__mbTool", m[1] ?? "")((win as unknown as { __mbTool: unknown }).__mbTool);
    const mb = (win as unknown as { __mb: { memory(s: object): unknown; kv(h: unknown, o: object): void; start(fn: unknown): Promise<void> } }).__mb;
    const kept = mb.memory({ ...seed }) as { dump(): Record<string, unknown> };
    mb.kv(kept, { notify: false, uses: [] });
    const out: Record<string, unknown> = {};
    await mb.start((_l: unknown, _s: unknown, mini: unknown) => new Function("mini", "out", `return (async () => { ${script} })()`)(mini, out));
    return { win, out, posted, kept };
  }

  it("runs the same code over the page's own records", async () => {
    const { out, posted } = await open(ALL, 'out.total = await mini.tool("total", {}); out.win = await mini.tool("win", { deal: "Birch" }); out.after = mini.table("deals").get("b").stage; try { await mini.tool("win", {}); } catch (e) { out.said = e.message; }');
    expect(out).toMatchObject({ total: { count: 2, total: 150 }, win: { name: "Birch" }, after: "Won", said: "Give the deal." });
    expect(posted.filter((p) => p.type === "app-error")).toEqual([]);
  });

  it("a button that changes a record leaves its pin, its place and what was put in it while the tool ran", async () => {
    const { out, kept } = await open(ALL.replace("const d = mini.table", "await null; const d = mini.table"), 'const run = mini.tool("win", { deal: "Birch" }); mini.table("deals").update("b", { value: 70 }); await run; out.b = mini.table("deals").get("b"); await new Promise((r) => setTimeout(r, 400));', { ...DEALS, "tb:deals:b": { ...DEALS["tb:deals:b"], "~:pin": true, "~:at": "i" } });
    expect(out.b).toMatchObject({ stage: "Won", value: 70 });
    expect(kept.dump()["tb:deals:b"]).toMatchObject({ stage: "Won", value: 70, "~:pin": true, "~:at": "i" });
  });

  it("is tried once before the app is kept: a mistake in the code is an error, an answer it cannot give is not", async () => {
    const closed = '<script type="text/mini-tool" id="far" data-title="Far">throw new Error("The rates are not available right now."); return {};</script>';
    const broken = page(`${closed}<script type="text/mini-tool" id="oops" data-title="Oops">return { a: input.nothing.length };</script>`, "document.title = 'x';");
    const { win, posted } = await open(broken, "");
    await (win as unknown as { __mbRunTools(): Promise<void> }).__mbRunTools();
    const errors = posted.filter((p) => p.type === "app-error");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('The tool "oops" stopped');
  });
});

it("the tool the model is shown is one the checks take", () => {
  const shown = /<script type="text\/mini-tool"[\s\S]*?>code<\/script>/.exec(systemPrompt())?.[0] ?? "";
  expect(readTools(shown.replace("code</script>", "return { amount: input.amount };</script>")).problems).toEqual([]);
  expect(shown).toContain("data-output");
});
