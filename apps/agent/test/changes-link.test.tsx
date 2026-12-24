// @vitest-environment happy-dom
// `agent.changes`: the Editor's "Put back to before the Agent" (src/changesLink.ts), over a real git folder and a real run of the
// loop with the test provider: exactly what was there before the run comes back, also what was never committed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENT_CHANGES_LINK, type FileBack } from "@mini/sdk/agent-changes";
import type { ProvideOptions } from "@mini/sdk/link";
import { answerChanges } from "../src/changesLink";
import { runTurn } from "../src/core/loop";
import type { Conversation } from "../src/core/types";
import { Rewind } from "../src/ui/RunReceipt";
import { Controller } from "../src/ui/controller";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const EDITOR = { appId: "dev.mini.editor" }, COMMITTED = "one\ntwo\nthree\n", MINE = "one, mine\ntwo\nthree\n", AGENT = "one, mine\ntwo by the agent\nthree\n";
let dir: string, p: FakePlatform, c: Controller, link: ProvideOptions, states: unknown[], conv: Conversation, refuse: string | undefined, offs: (() => void)[];
const at = (f: string) => join(dir, f), read = (f: string) => readFileSync(at(f), "utf8"), put = (f: string, t: string) => writeFileSync(at(f), t);
const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
const ref = (path: string, more = {}) => ({ chat: conv.id, run: conv.checkpoints?.[0]?.runId, path: `\${workspace}/${path}`, ...more });
const call = async (name: string, args: unknown, from = EDITOR) => (await link.onCall?.(name, args, from)) as FileBack & { ok?: boolean; text?: string; seen?: string };

const host = async (name: string, input: unknown) => {
  const { path, content } = input as { path: string; content?: string };
  const no = (code: string, message: string) => ({ status: "denied" as const, invocation: "", error: { code, message } });
  if (name === "editor.read.v1") {
    if (!existsSync(at(path))) throw Object.assign(new Error("that file does not exist"), { code: "not_found" });
    return { status: "ok" as const, output: { path, content: read(path) } };
  }
  if (refuse) return no("denied", refuse);
  if (name === "editor.write.v1") put(path, content ?? ""); else if (name === "files.trash.v1") renameSync(at(path), at(`.trash-${path}`));
  return { status: "ok" as const, output: { path } };
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "ag-changes-")); refuse = undefined; states = []; offs = [];
  git("init", "-q", "-b", "main"); put("cart.ts", COMMITTED); put(".env", "KEY=0\n"); git("add", "-A"); git("commit", "-qm", "Begin");
  put("cart.ts", MINE); put(".env", "KEY=1\n");
  const actions = [action("editor.write.v1", "local", "dev.mini.editor"), action("editor.read.v1", "none", "dev.mini.editor"), action("files.trash.v1", "local", "dev.mini.files")];
  p = new FakePlatform({ actions, invoke: host, script: [
    [tool("a", "editor__write__v1", { path: "cart.ts", content: "a first try\n" }), tool("b", "editor__write__v1", { path: "cart.ts", content: AGENT }), tool("c", "editor__write__v1", { path: "new.ts", content: "made\n" }), tool("d", "editor__write__v1", { path: ".env", content: "KEY=2\n" }), done("tool_use")],
    [text("Done."), done()],
  ] });
  conv = (await runTurn(p, { conversationId: undefined, text: "Fix the total", options: opts() })).conversation;
  expect([read("cart.ts"), read("new.ts")]).toEqual([AGENT, "made\n"]);
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => undefined, kv: p.store, model: { models: async () => [] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions };
      if (JSON.stringify(await p.store.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
      if (arg.replacement.present) await p.store.set(arg.key, structuredClone(arg.replacement.value)); else await p.store.delete(arg.key);
      return { swapped: true };
    },
    actions: { list: async () => actions }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: (name: string, input: unknown) => host(name, input).then((r) => ({ invocation: "i", ...r })),
    link: { provide: (id: string, o: ProvideOptions) => { expect(id).toBe(AGENT_CHANGES_LINK); link = o; return { publish: (s: unknown) => states.push(s), signal() {}, close() {} }; } },
  };
  c = new Controller(mini as never, { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never);
  offs.push(answerChanges(c), () => c.dispose());
  await c.load({ conversationId: conv.id });
});
afterEach(() => { for (const off of offs) off(); rmSync(dir, { recursive: true, force: true }); });

it("puts one file back to before the run, keeps what was never committed, and undoes that", async () => {
  expect(await call("check", ref("cart.ts"))).toEqual({ is: "there" });
  expect(read("cart.ts")).toBe(AGENT);
  expect(await call("back", ref("cart.ts"))).toEqual({ is: "back" });
  expect(read("cart.ts")).toBe(MINE);
  expect([read("new.ts"), read(".env")]).toEqual(["made\n", "KEY=2\n"]); // the others stay
  expect(await call("check", ref("cart.ts"))).toEqual({ is: "back" });
  expect(states).toEqual([{ v: 1, n: 1 }]);
  // The chat says it too, and the agent is told with the next message.
  const kept = (await c.store.getConversation(conv.id)) as Conversation, cp = kept.checkpoints?.[0];
  expect(cp?.undone?.files).toEqual(["cart.ts"]);
  expect(kept.fileNotes?.[0]).toContain("cart.ts");
  const el = document.createElement("div");
  await act(() => render(<Rewind c={c} cp={cp as never} locked={false} />, el));
  expect(el.textContent).toContain("cart.ts put back");
  await act(() => render(null, el));
  expect(await call("again", ref("cart.ts"))).toEqual({ is: "there" });
  expect(read("cart.ts")).toBe(AGENT);
  expect((await c.store.getConversation(conv.id))?.checkpoints?.[0]?.undone).toBeUndefined();
});

it("a file changed since is shown before it goes, only that very text goes, and Undo brings it back", async () => {
  const later = `${AGENT}later\n`;
  put("cart.ts", later);
  expect(await call("check", ref("cart.ts"))).toEqual({ is: "changed" });
  expect(await call("back", ref("cart.ts"))).toEqual({ is: "changed" });
  expect(read("cart.ts")).toBe(later);
  const { text: was, seen } = await call("before", ref("cart.ts"));
  expect(was).toBe(MINE);
  put("cart.ts", `${later}and again\n`);
  expect(await call("back", ref("cart.ts", { seen }))).toMatchObject({ is: "changed", say: expect.stringContaining("just now") });
  expect(read("cart.ts")).toBe(`${later}and again\n`);
  expect(await call("back", ref("cart.ts", { seen: (await call("before", ref("cart.ts"))).seen }))).toEqual({ is: "back" });
  expect(read("cart.ts")).toBe(MINE);
  expect(await call("again", ref("cart.ts"))).toEqual({ is: "changed" });
  expect(read("cart.ts")).toBe(`${later}and again\n`);
});

it("moves a file the run made to the Trash, and writes it again on Undo", async () => {
  expect(await call("check", ref("new.ts"))).toEqual({ is: "there", made: true });
  expect(await call("back", ref("new.ts"))).toEqual({ is: "back", made: true });
  expect([existsSync(at("new.ts")), existsSync(at(".trash-new.ts"))]).toEqual([false, true]);
  expect(await call("again", ref("new.ts"))).toEqual({ is: "there", made: true });
  expect(read("new.ts")).toBe("made\n");
});

it("works for a chat that is not the open one, and says why it can't", async () => {
  c.newChat();
  expect(await call("back", ref("cart.ts"))).toEqual({ is: "back" });
  expect(read("cart.ts")).toBe(MINE);
  await call("again", ref("cart.ts"));
  refuse = "Not allowed by a rule.";
  expect(await call("back", ref("cart.ts"))).toEqual({ is: "no", say: "Not allowed by a rule." });
  expect(read("cart.ts")).toBe(AGENT);
});

it("answers the Editor alone, only about a file of that run, and never with the text of one that may hold keys", async () => {
  expect(link.onOpen?.({ appId: "dev.mini.notes", version: "1" })).toBe(false);
  expect(link.onOpen?.({ ...EDITOR, version: "1" })).toBe(true);
  expect(await call("back", ref("cart.ts"), { appId: "dev.mini.notes" })).toEqual({ is: "no" });
  for (const bad of [null, {}, ref("other.ts"), { ...ref("cart.ts"), run: "run_other" }, { ...ref("cart.ts"), chat: "conv_other" }, { ...ref("cart.ts"), seen: "a b" }]) expect(await call("back", bad)).toEqual({ is: "no" });
  put(".env", "KEY=3\n");
  const said = await call("before", ref(".env"));
  expect(said.ok).toBe(false);
  expect(JSON.stringify(said)).not.toContain("KEY");
  expect([read("cart.ts"), read(".env")]).toEqual([AGENT, "KEY=3\n"]);
});
