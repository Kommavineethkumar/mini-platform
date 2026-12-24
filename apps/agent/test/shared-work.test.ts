// Helpers that work at once (core/shared-work.ts, core/subagents.ts): they start together, never write over each other,
// share one Browser and one command line, hand back short reports, and stop with the run that started them.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { SharedWork, fileKey, touched } from "../src/core/shared-work";
import { MAX_REPORT_INLINE, shortReports } from "../src/core/subagents";
import { AgentStore } from "../src/core/store";
import type { AgentPlatform, CompleteRequest, ContentBlock, ModelChunk } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ACTIONS = () => [action("editor.read.v1", "none", "editor"), action("editor.write.v1", "local", "editor"), action("files.read.v1", "none", "files"), action("files.write.v1", "local", "files"), action("files.trash.v1", "local", "files"), action("platform.command.run.v1", "external", "platform"), action("browser.read.v1", "none", "browser"), action("notes.get.v1", "none", "notes"), action("notes.update.v1", "local", "notes")];

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("Expected a value");
  return v;
}

/** A folder of files behind the real wrapper, with two helpers in it. */
async function folder(files: Record<string, string>) {
  const p = new FakePlatform({
    actions: ACTIONS(),
    invoke: (a, input) => {
      const i = input as { path: string; content?: string };
      if (a === "editor.read.v1") return { status: "ok", output: { path: i.path, content: files[i.path] } };
      if (a === "editor.write.v1") files[i.path] = i.content ?? "";
      return { status: "ok", output: { ok: true } };
    },
  });
  const work = new SharedWork(), w = work.wrap(p);
  await w.listTools();
  const ends = [await work.start({ changes: true, alone: false, nested: false }), await work.start({ changes: true, alone: false, nested: false })];
  work.join("a", "Fix the header", "main");
  work.join("b", "Fix the footer", "main");
  return { p, w, work, files, ends };
}
const read = (w: AgentPlatform, who: string, path: string) => w.invoke("editor.read.v1", { path }, who);
const write = (w: AgentPlatform, who: string, path: string, content: string) => w.invoke("editor.write.v1", { path, content }, who);

describe("two helpers in one folder", () => {
  it("knows a file however its path is written", () => {
    expect(fileKey("./src//A.ts")).toBe(fileKey("src/a.ts"));
    expect(fileKey("src/x/../a.ts")).toBe(fileKey("src/a.ts"));
    expect(touched("files.write.many.v1", { folder: "src", files: [{ path: "a.ts" }, { path: "b.ts" }] })).toEqual(["file:src/a.ts", "file:src/b.ts"]);
    expect(touched("notes.update.v1", { id: "n1", text: "x" })).toEqual(["notes:n1"]);
  });

  it("lets each change its own files at once", async () => {
    const { w, files } = await folder({ "a.ts": "1", "b.ts": "1" });
    await Promise.all([read(w, "a", "a.ts"), read(w, "b", "b.ts")]);
    await Promise.all([write(w, "a", "a.ts", "2"), write(w, "b", "b.ts", "2")]);
    expect(files).toEqual({ "a.ts": "2", "b.ts": "2" });
  });

  it("refuses a write made from what a file said before the other changed it, and takes it after a new read", async () => {
    const { w, files } = await folder({ "a.ts": "one" });
    await Promise.all([read(w, "a", "a.ts"), read(w, "b", "a.ts")]);
    await write(w, "a", "a.ts", "one, header");
    await expect(write(w, "b", "./a.ts", "one, footer")).rejects.toMatchObject({ code: "changed_meanwhile", message: expect.stringContaining('"Fix the header" has changed this') });
    expect(files["a.ts"]).toBe("one, header");
    await read(w, "b", "a.ts");
    await write(w, "b", "a.ts", "one, header, footer");
    expect(files["a.ts"]).toBe("one, header, footer");
  });

  it("holds the run that started them to the same rule, after they ended too", async () => {
    const { w, work } = await folder({ "a.ts": "one" });
    await read(w, "main", "a.ts");
    await write(w, "a", "a.ts", "two");
    work.leave("a");
    await expect(write(w, "main", "/home/me/project/a.ts", "three")).rejects.toMatchObject({ code: "changed_meanwhile" });
    await read(w, "main", "a.ts");
    await write(w, "main", "a.ts", "three");
  });

  it("keeps a file for the one whose change waits for the person's yes, and frees it on a no", async () => {
    const { p, w, files } = await folder({ "a.ts": "one" });
    await Promise.all([read(w, "a", "a.ts"), read(w, "b", "a.ts")]);
    const invoke = p.invokeImpl;
    p.invokeImpl = () => ({ status: "pending", request: "r1", expiresAt: 0, invocation: "" });
    await write(w, "a", "a.ts", "two");
    p.invokeImpl = invoke;
    await expect(write(w, "b", "a.ts", "three")).rejects.toThrow("is changing this right now");
    p.waitImpl = () => ({ status: "denied" });
    await w.waitRequest("r1");
    await write(w, "b", "a.ts", "three");
    expect(files["a.ts"]).toBe("three");
  });

  it("sees what another helper's command changed in a file, and nothing where it changed nothing", async () => {
    const { w, files } = await folder({ "a.ts": "one", "b.ts": "one" });
    await Promise.all([read(w, "b", "a.ts"), read(w, "b", "b.ts")]);
    await w.invoke("platform.command.run.v1", { command: "format" }, "a");
    files["a.ts"] = "ONE";
    for (const path of ["a.ts", "b.ts"]) await w.invoke("editor.read.v1", { path }, "b", undefined, undefined, { beforeWrite: true });
    await expect(write(w, "b", "a.ts", "two")).rejects.toMatchObject({ code: "changed_meanwhile" });
    await write(w, "b", "b.ts", "two");
  });

  it("sees it in a file read and written through Files too, whose reads come as a preview", async () => {
    const { p, w } = await folder({});
    let said = "one";
    p.invokeImpl = async (a) => ({ status: "ok", output: a === "files.read.v1" ? { path: "a.md", preview: { kind: "markdown", content: said } } : { ok: true } });
    await w.invoke("files.read.v1", { path: "a.md" }, "b");
    await w.invoke("platform.command.run.v1", { command: "format" }, "a");
    said = "ONE";
    await w.invoke("files.read.v1", { path: "a.md" }, "b", undefined, undefined, { beforeWrite: true });
    await expect(w.invoke("files.write.v1", { path: "a.md", content: "two" }, "b")).rejects.toMatchObject({ code: "changed_meanwhile" });
  });

  it("does not let one take away a folder the other is working in", async () => {
    const { w } = await folder({ "src/a.ts": "one" });
    await read(w, "a", "src/a.ts");
    await write(w, "a", "src/a.ts", "two");
    await expect(w.invoke("files.trash.v1", { path: "src" }, "b")).rejects.toThrow("still working");
  });

  it("runs one command at a time, and gives the Browser to one until it ends", async () => {
    const { p, w, work } = await folder({});
    let now = 0, most = 0;
    p.invokeImpl = async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return { status: "ok", output: {} }; };
    await Promise.all(["a", "b", "a"].map((who) => w.invoke("platform.command.run.v1", {}, who)));
    expect(most).toBe(1);
    await w.invoke("browser.read.v1", {}, "a");
    let got = false;
    const waiting = w.invoke("browser.read.v1", {}, "b").then(() => { got = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toBe(false);
    work.leave("a");
    await waiting;
    expect(got).toBe(true);
  });

  it("stops waiting when the run is stopped", async () => {
    const { w } = await folder({});
    await w.invoke("browser.read.v1", {}, "a");
    const stop = new AbortController();
    const waiting = w.invoke("browser.read.v1", {}, "b", undefined, undefined, undefined, stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow("Stopped while waiting");
  });

  it("lets an outside agent change things only while no other helper does", async () => {
    const work = new SharedWork();
    const order: string[] = [];
    const leaveA = await work.start({ changes: true, alone: false, nested: false });
    const outside = work.start({ changes: true, alone: true, nested: false }).then((leave) => { order.push("outside"); return leave; });
    const later = work.start({ changes: true, alone: false, nested: false }).then((leave) => { order.push("later"); return leave; });
    await work.start({ changes: false, alone: false, nested: false }).then(() => order.push("reader"));
    await new Promise((r) => setTimeout(r, 5));
    expect(order).toEqual(["reader"]);
    leaveA();
    const leaveOutside = await outside;
    expect(order).toEqual(["reader", "outside"]);
    leaveOutside();
    (await later)();
    expect(order).toEqual(["reader", "outside", "later"]);
  });

  it("does nothing at all until a helper starts", async () => {
    const p = new FakePlatform({ actions: ACTIONS() });
    const w = new SharedWork().wrap(p);
    await write(w, "main", "a.ts", "1");
    await w.invoke("editor.read.v1", { path: "a.ts" }, "main", undefined, undefined, { beforeWrite: true });
    expect(p.invocations).toHaveLength(2);
    expect(p.extras).toEqual([undefined, undefined]);
  });
});

/** A model that plays each run by its first message, however the calls of several runs mix. */
function played(p: FakePlatform, parts: Record<string, (req: CompleteRequest, turn: number) => ModelChunk[] | Promise<ModelChunk[]>>) {
  const turns = new Map<string, number>();
  p.complete = async function* (req: CompleteRequest) {
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const first = JSON.stringify(req.messages[0].content);
    const key = must(Object.keys(parts).find((k) => first.includes(k)));
    const n = turns.get(key) ?? 0;
    turns.set(key, n + 1);
    for (const c of await parts[key](req, n)) yield c;
  };
}
const lastResults = (req: CompleteRequest) => (must(req.messages.at(-1)).content as ContentBlock[]).flatMap((b) => (b.type === "tool_result" ? [String(b.content)] : []));

describe("helpers of one run", () => {
  const files = (seed: Record<string, string>) => {
    const p = new FakePlatform({ actions: ACTIONS(), invoke: (a, input) => {
      const i = input as { path: string; content?: string };
      if (a === "editor.write.v1") seed[i.path] = i.content ?? "";
      return { status: "ok", output: a === "editor.read.v1" ? { path: i.path, content: seed[i.path] } : { ok: true } };
    } });
    return p;
  };

  it("work at the same time when they may change things, however they were started", async () => {
    for (const how of ["delegate_parallel", "delegate"]) {
      const seed = { "a.ts": "1", "b.ts": "1" }, p = files(seed);
      let here = 0;
      let both = () => {};
      const together = new Promise<void>((r) => { both = r; });
      const part = (file: string) => async (_req: CompleteRequest, turn: number) => {
        if (turn === 0) { if (++here === 2) both(); await together; return [tool("r", "editor__read__v1", { path: file }), done("tool_use")]; }
        if (turn === 1) return [tool("w", "editor__write__v1", { path: file, content: "2" }), done("tool_use")];
        return [text(`Changed ${file}`), done()];
      };
      const tasks = [{ id: "a", task: "Part A" }, { id: "b", task: "Part B" }];
      played(p, {
        "Do both": (req, turn) => turn === 0
          ? [...(how === "delegate" ? tasks.map((t) => tool(t.id, how, { task: t.task })) : [tool("f", how, { tasks })]), done("tool_use")]
          : [text(lastResults(req).join("\n").includes("Changed a.ts") ? "Both done." : "?"), done()],
        "Part A": part("a.ts"), "Part B": part("b.ts"),
      });
      const r = await runTurn(p, { text: "Do both", options: opts({ mode: "full" }) });
      expect(r.text).toContain("Both done.");
      expect(seed).toEqual({ "a.ts": "2", "b.ts": "2" });
    }
  });

  it("are never more than four at work", async () => {
    const p = files({});
    let now = 0, most = 0;
    const parts = Object.fromEntries(["one", "two", "three", "four", "five", "six"].map((n) => [`Part ${n}`, async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return [text(`${n} is done`), done()];
    }]));
    played(p, { "All six": (_req, turn) => (turn === 0 ? [...Object.keys(parts).map((k, i) => tool(`d${i}`, "delegate", { task: k, role: "explore" })), done("tool_use")] : [text("All done."), done()]), ...parts });
    const r = await runTurn(p, { text: "All six", options: opts() });
    expect(r.run.steps.filter((s) => s.subRunId && s.status === "ok")).toHaveLength(6);
    expect(most).toBe(4);
  });

  it("stop with the run, and those that wait never start", async () => {
    const p = files({});
    const stop = new AbortController();
    const started: string[] = [];
    const parts = Object.fromEntries(["one", "two", "three", "four", "five"].map((n) => [`Part ${n}`, async () => {
      started.push(n);
      if (started.length === 4) stop.abort();
      await new Promise((r) => setTimeout(r, 20));
      return [tool("w", "editor__write__v1", { path: `${n}.ts`, content: "x" }), done("tool_use")];
    }]));
    played(p, { "All five": () => [...Object.keys(parts).map((k, i) => tool(`d${i}`, "delegate", { task: k })), done("tool_use")], ...parts });
    const r = await runTurn(p, { text: "All five", signal: stop.signal, options: opts() });
    expect(r.run.status).toBe("stopped");
    expect(started).toHaveLength(4);
    expect(p.invocations).toHaveLength(0);
    const store = new AgentStore(p.store);
    for (const s of r.run.steps) if (s.subRunId) expect((await store.getRun(s.subRunId))?.status).toBe("stopped");
  });

  it("hand back the start of a long report, and the rest can be read", async () => {
    const p = files({});
    const long = `Found it.\n${Array.from({ length: 200 }, (_, i) => `Line ${i} of the long list of places.`).join("\n")}\nThe very last word is zebra.`;
    let ref = "";
    played(p, {
      "Look it up": (req, turn) => {
        if (turn === 0) return [tool("d", "delegate", { task: "Part A", role: "explore" }), done("tool_use")];
        const said = lastResults(req)[0];
        if (turn === 1) {
          expect(said.length).toBeLessThan(MAX_REPORT_INLINE + 600);
          expect(said).toContain("Found it.");
          expect(said).not.toContain("zebra");
          const m = must(/read_output\((\{.*?\})\)/.exec(said));
          ref = must(/out:[\w.:-]+/.exec(m[1]))[0];
          const [, offset, length] = must(/offset: (\d+), length: (\d+)/.exec(m[1]));
          return [tool("o", "read_output", { ref, offset: Number(offset), length: Number(length) }), done("tool_use")];
        }
        expect(said).toContain("zebra");
        return [text("It is a zebra."), done()];
      },
      "Part A": () => [text(long), done()],
    });
    const r = await runTurn(p, { text: "Look it up", options: opts() });
    expect(r.text).toContain("zebra");
    expect(r.run.steps.find((s) => s.subRunId)?.outputRef).toBe(ref);
  });

  it("say where the rest of each cut report begins", () => {
    const [a, b] = ["a".repeat(MAX_REPORT_INLINE + 10), "short"];
    const { inline, full } = shortReports([a, b, a], "out:r:s");
    expect(inline[1]).toBe("short");
    const at = Number(must(/offset: (\d+)/.exec(inline[2]))[1]), length = Number(must(/length: (\d+)/.exec(inline[2]))[1]);
    expect(inline[2].slice(0, MAX_REPORT_INLINE) + must(full).slice(at, at + length)).toBe(a);
    expect(shortReports(["x"], "out:r:s")).toEqual({ inline: ["x"] });
  });
});
