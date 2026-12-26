// A file put on a message by its name (`Controller.attach`): with Files installed the model gets the file's text, not the preview Files
// answers it in. The answers are those of Files' own worker, so a change of its shape shows here.
import { afterEach, describe, expect, it, vi } from "vitest";
import filesWorker from "../../files/src/worker";
import { fakeCtx } from "../../files/test/fake-ctx";
import { compareAsk } from "../src/core/compare";
import { fileText, saysCut } from "../src/core/fileText";
import type { ContextAttachment } from "../src/core/types";
import { userContent } from "../src/core/vision";
import { ATTACH_MAX_CHARS, Controller } from "../src/ui/controller";
import { readPlace } from "../src/ui/yourwork/place";

const LONG = Array.from({ length: 6000 }, (_, i) => `Line ${i} of it`).join("\n");
const FILES: Record<string, string> = {
  "notes/plan.md": "# Plan\n\nOne \"thing\" at a time.\n", "a.ts": "export const a = 1;\n", "long.txt": LONG,
  "data.json": '{"b":1,  "a":[2]}', "page.html": "<h1>Hi</h1><script>x()</script>", "t.csv": 'name,note\nAna,"a, ""b"""\n', "t.tsv": "a\tb,c\n",
  "many.csv": Array.from({ length: 400 }, (_, i) => `${i},x`).join("\n"), "pic.png": "PNG", "bad.bin": "a\u0000b", "huge.txt": "x".repeat(1_000_001), "empty.txt": "",
};
const src = { kind: "file", label: "File", icon: "file", action: "files.read.v1", needsPath: true, hint: "A file by name or path" } as const;
const controllers: Controller[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

function start() {
  const kv = new Map<string, unknown>(), { ctx } = fakeCtx(FILES);
  const invoke = vi.fn(async (_id: string, input: { path: string }) => ({ status: "ok", output: structuredClone(await filesWorker["files.read.v1"](input, ctx)), invocation: "i" }));
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {}, actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() }, invoke,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" } } as never);
  controllers.push(c);
  return { c, invoke };
}
async function attached(path: string): Promise<{ chip: ContextAttachment; c: Controller }> {
  const { c, invoke } = start();
  await c.attach(src, path);
  expect(invoke.mock.calls).toEqual([["files.read.v1", { path }]]);
  expect(c.state.attachments).toHaveLength(1);
  return { chip: c.state.attachments[0] as ContextAttachment, c };
}

describe("a file attached with Files installed", () => {
  it.each(["notes/plan.md", "a.ts", "data.json", "page.html", "t.csv", "t.tsv", "empty.txt"])("gives the model the text of %s", async (path) => {
    const { chip } = await attached(path);
    // A table comes as rows, so only the line break at its end is not kept.
    expect(chip.text).toBe(/\.[ct]sv$/.test(path) ? (FILES[path] ?? "").trimEnd() : FILES[path]);
    expect(chip).toMatchObject({ kind: "file", label: path.split("/").at(-1), from: { kind: "file", path } });
    const said = userContent("Go", [chip]) as string;
    expect(said).toContain(`File: ${path}`);
    expect(said).not.toMatch(/"preview"|"kind"|revision/);
  });

  it("gives the start of a long one, within the same limit, and says so in its last line", async () => {
    const { chip, c } = await attached("long.txt");
    expect(chip.text.length).toBeLessThanOrEqual(ATTACH_MAX_CHARS);
    const [, kept] = /\n\n\(Only the start of this file is here: the first ([\d,]+) of ([\d,]+) characters\.\)$/.exec(chip.text) ?? [];
    expect(chip.text.startsWith(LONG.slice(0, Number(kept?.replace(/,/g, ""))))).toBe(true);
    expect(chip.text).toContain(`of ${LONG.length.toLocaleString("en-GB")} characters.)`);
    expect(c.attachmentCut(chip)).toBe(LONG.length);
    // The line is within what is sent of an attachment, and a comparison knows that only the start was read.
    expect(userContent("Go", [chip]) as string).toContain("(Only the start of this file is here");
    const other: ContextAttachment = { kind: "file", label: "b", text: "short" };
    expect(compareAsk("Compare these 2 sources.\n\n1. What is it?", [chip, other])?.sources.map((s) => s.cut)).toEqual([true, undefined]);
  });

  it("says how many rows of a long table there are", async () => {
    const { chip, c } = await attached("many.csv");
    expect(chip.text).toMatch(/^0,x\n1,x\n/);
    expect(chip.text).toMatch(/\n249,x\n\n\(Only the start of this file is here: the first 250 rows\.\)$/);
    expect(c.attachmentCut(chip)).toBeUndefined();
  });

  it("puts only the name of one with no text on the message, says what it is, and tells the person", async () => {
    for (const [path, what] of [["pic.png", "PNG image · 3 B"], ["bad.bin", "Binary file"], ["huge.txt", "it is too large to show here"]] as const) {
      const { chip, c } = await attached(path);
      expect(chip.text).toMatch(/^\(No text was read from this file\. /);
      expect(chip.text).toContain(what);
      expect(chip.from).toEqual({ kind: "file", path });
      expect(c.state.info).toBe(`${path} has no text to read here, so only its name goes along.`);
    }
  });
});

describe("a line of a file, with Files and no Editor", () => {
  it("is found in the text Files answers, and one with no text is refused in plain words", async () => {
    const { c } = start();
    c.set({ actions: [{ id: "files.read.v1", appId: "dev.mini.files", sideEffect: "none" }] as never });
    const chip = await readPlace(c, { path: "notes/plan.md", line: 3, from: "typed" });
    expect(chip.text).toBe('File: notes/plan.md\nThe person points at line 3:\n3: One "thing" at a time.\n\nThe whole file:\n# Plan\n\nOne "thing" at a time.\n');
    await expect(readPlace(c, { path: "pic.png", line: 1, from: "typed" })).rejects.toThrow("Could not read pic.png: it is not a text file.");
  });
});

describe("the text of a file, read", () => {
  it("takes the Editor's answer, and one that is text itself, as before", () => {
    expect(fileText({ path: "a.ts", content: "x", size: 1, sha256: "s" }, 100)).toEqual({ text: "x" });
    expect(fileText("words", 100)).toEqual({ text: "words" });
  });

  it("never cuts an emoji in half, and stays within any limit", () => {
    for (const max of [300, 301, 302, 303]) {
      const r = fileText("😀".repeat(500), max);
      expect(r?.text.length).toBeLessThanOrEqual(max);
      expect(r?.text).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
      expect(saysCut(r?.text ?? "")).toBe(true);
    }
    expect(saysCut("(Only the start of this file is here: x.)\nmore")).toBe(false);
  });

  it("does not take what is malformed for a file, and never throws", () => {
    for (const raw of [undefined, null, 5, [], {}, { preview: null }, { preview: 1 }, { preview: { content: 3 } }]) expect(fileText(raw, 100)).toBeUndefined();
    expect(fileText({ preview: { kind: "csv", rows: [["a", 1, null], "x", ["b"]] } }, 100)).toEqual({ text: "a,,\nb" });
    expect(fileText({ preview: { kind: "pdf", summary: 4 } }, 100)).toEqual({ text: "(No text was read from this file.)", none: true });
  });
});
