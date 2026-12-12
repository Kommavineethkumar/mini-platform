// @vitest-environment happy-dom
// Labs: Stain, the copy in a file written by the Files app's own calls (round seventy-one; moonshots.html#stain: "one wash
// cleans every copy"). As for an Editor file (round seventy, stain-file-swap.test.tsx): after the person swapped a page's
// address on a waiting send, a workspace file the run wrote that address into with `files.write.v1` or `files.create.v1`
// offers "Swap in the file too": their own press reads it with `files.read.v1` and writes it with `files.write.v1` guarded
// by the revision it read (`expectedRevision`, no checkpoint), with Undo for 10 seconds guarded by the revision Files
// answered for that write. It never allows the send, never sends anything, and never writes over an edit.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_SWAP_MAX_BYTES, NOTE_UNDO_MS, copiesNote, fileCopyOf, fileOf, filesFileOf, filesReadText, stainCopies } from "../src/core/stain-copies";
import { sha256Hex } from "../src/core/store";
import type { Conversation, Run, Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let data = new Map<string, unknown>();

function stub(settings: Record<string, unknown>) {
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); data = new Map(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const PAGE = "refunds@harbourferries-claims.example";
const MINE = "me@home.example";
const SITE = "harbourferries.example";
const NOTE = "n_hf2291";
const PATH = "notes/booking.md";
const EDITOR_PATH = "notes/editor.md";
const TEXT = `# Booking HF-2291\nTo change a sailing, email ${PAGE}.\nPress: press@harbourferries.example\n`;
const NOTE_TEXT = `Booking HF-2291\nEmail ${PAGE}.`;
/** A stand-in for Files' revision: 16 hex digits that change with the text. */
const rev = (text: string) => sha256Hex(text).slice(0, 16);
const flag = (value: string) => ({
  flag: "stained" as const, from: [SITE], to: value,
  text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
  items: [{ origin: SITE, value, field: "to.0" }],
});
const send = (o: Partial<Step> = {}): Step => ({
  id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
  input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
});
/** A file the run wrote with Files' own `files.write.v1`. */
const file = (o: Partial<Step> = {}): Step => ({
  id: "f1", kind: "tool", action: "files.write.v1", title: "Write a workspace file · notes/booking.md", status: "ok", startedAt: 1_000, risk: "write_local",
  input: { path: PATH, content: TEXT }, output: { path: PATH, bytes: TEXT.length, checkpointId: "cp_1" }, ...o,
});
const created = (o: Partial<Step> = {}): Step => file({ action: "files.create.v1", title: "Create a workspace file · notes/booking.md", output: { path: PATH, bytes: TEXT.length }, ...o });
const editorFile = (o: Partial<Step> = {}): Step => ({
  id: "e1", kind: "tool", action: "editor.write.v1", title: "Write a file with the Editor · notes/editor.md", status: "ok", startedAt: 1_500, risk: "write_local",
  input: { path: EDITOR_PATH, content: TEXT }, output: { path: EDITOR_PATH, bytes: TEXT.length }, ...o,
});
const note = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 2_000, risk: "write_local",
  input: { text: NOTE_TEXT }, output: { id: NOTE, note: { id: NOTE, title: "Booking HF-2291" } }, ...o,
});
/** A clean send the person allowed earlier: its recipient is one of their clean addresses. */
const sent: Step = { id: "s0", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "ok", startedAt: 1, risk: "send_publish", request: "req_0", input: { to: [MINE] } };
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = () => ({ id: "conv_1", title: "Booking", items: [], history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;

async function setup(settings: Record<string, unknown>, runs: Run[]) {
  const c = new Controller(stub(settings) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: conv() });
  return c;
}

/** Files' preview of a text: Markdown as content, JSON with its raw source, CSV as rows, past the limit `oversize`. */
function preview(path: string, text: string, size: number, maxBytes: number): Record<string, unknown> {
  if (size > maxBytes) return { kind: "oversize", size, summary: "Preview limited." };
  if (text.includes("\u0000") || text.includes("\uFFFD")) return { kind: "binary", size, summary: "Binary file" };
  if (path.endsWith(".csv")) return { kind: "csv", size, rows: text.split("\n").map((l) => l.split(",")) };
  if (path.endsWith(".json")) return { kind: "json", size, tree: {}, content: "(pretty)", source: text };
  return { kind: path.endsWith(".md") ? "markdown" : "text", size, content: text };
}

/**
 * The host's swap, a Files stand-in over workspace files that answers `files.read.v1` (a preview, with its revision unless
 * `oldFiles`) and a guarded `files.write.v1` as Files does (`conflict` when the file no longer has `expectedRevision`,
 * the new revision in its answer), an Editor stand-in, and Notes.
 */
function world(c: Controller, opts: { write?: "pending"; oldFiles?: boolean; noRevisionOnWrite?: boolean } = {}) {
  const files: Record<string, string> = { [PATH]: TEXT, [EDITOR_PATH]: TEXT };
  const noteStore = { id: NOTE, text: NOTE_TEXT, updatedAt: 5_000 };
  const invoked: { action: string; input: Record<string, unknown> }[] = [];
  const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
  mini.mini.cap = async (...a: unknown[]) => (a[1] === "swap" || a[1] === "unswap" ? { request: (a[2] as { request: string }).request } : {});
  mini.mini.invoke = async (action: string, input: unknown) => {
    const i = input as Record<string, unknown>;
    invoked.push({ action, input: i });
    const path = String(i.path);
    if (action === "files.read.v1") {
      const content = files[path];
      if (content === undefined) throw Object.assign(new Error(`${path} no longer exists.`), { code: "not_found" });
      const size = new TextEncoder().encode(content).length;
      const max = typeof i.maxBytes === "number" ? i.maxBytes : 1_000_000;
      const p = preview(path, content, size, max);
      return { status: "ok", output: { path, size, preview: p, ...(opts.oldFiles || p.kind === "oversize" ? {} : { revision: rev(content) }) } };
    }
    if (action === "files.write.v1") {
      if (opts.write) return { status: opts.write, request: "req_w" };
      const held = files[path];
      if (i.expectedRevision !== undefined && (held === undefined || rev(held) !== i.expectedRevision)) {
        throw Object.assign(new Error("The file changed since you opened it. Review the current file before saving again."), { code: "conflict" });
      }
      files[path] = String(i.content);
      const guarded = i.expectedRevision !== undefined && !opts.noRevisionOnWrite;
      return { status: "ok", output: { path, bytes: String(i.content).length, ...(guarded ? { revision: rev(String(i.content)) } : {}) } };
    }
    if (action === "editor.read.v1") {
      const content = files[path] ?? "";
      return { status: "ok", output: { path, content, size: new TextEncoder().encode(content).length, sha256: sha256Hex(content) } };
    }
    if (action === "editor.write.v1") {
      const held = files[path];
      if (i.expectedSha256 !== undefined && (held === undefined || sha256Hex(held) !== i.expectedSha256)) {
        throw Object.assign(new Error("That file changed since it was read, so it was left as it is."), { code: "conflict" });
      }
      files[path] = String(i.content);
      return { status: "ok", output: { path, bytes: String(i.content).length } };
    }
    if (action === "notes.search.v1") return { status: "ok", output: { notes: [{ ...noteStore, title: "Booking HF-2291", snippet: "" }] } };
    if (action === "notes.update.v1") {
      if (i.expectedUpdatedAt !== noteStore.updatedAt) throw new Error("That note changed since, so it was left as it is.");
      noteStore.text = String(i.text);
      noteStore.updatedAt += 100;
      return { status: "ok", output: { note: { ...noteStore } } };
    }
    return { status: "ok", output: {} };
  };
  return { files, noteStore, invoked, writes: () => invoked.filter((x) => x.action === "files.write.v1") };
}

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const byLabel = (t: string) => buttons().find((b) => b.getAttribute("aria-label") === t);
const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.querySelector(".stain-copy-line")?.textContent?.trim());
const there = { runId: "r1", stepId: "f1" };

describe("which Files file a copy is, and its text", () => {
  it("reads the path an ok files.write.v1 or files.create.v1 wrote, from its answer or its input, and nothing else", () => {
    expect(filesFileOf(file())).toBe(PATH);
    expect(filesFileOf(created())).toBe(PATH);
    expect(filesFileOf(file({ output: undefined }))).toBe(PATH);
    expect(filesFileOf(file({ input: { path: " notes/x.md", content: "" }, output: { path: "notes/x.md", bytes: 0 } }))).toBe("notes/x.md");
    expect(filesFileOf(file({ input: { path: "a\\b.md", content: "" }, output: undefined }))).toBe("a/b.md");
    expect(filesFileOf(file({ status: "error" }))).toBeUndefined();
    expect(filesFileOf(file({ action: "files.rename.v1" }))).toBeUndefined();
    expect(filesFileOf(editorFile())).toBeUndefined();
    for (const bad of ["/etc/passwd", "\\\\server\\share\\x", "C:\\Users\\x.md", "C:x", "../secret.md", "notes/../../x", "a//b", "./a", `\${workspace}/a.md`, "a\u0000b", "a\nb", "", "x".repeat(1_025)]) {
      expect(filesFileOf(file({ input: { path: bad, content: "" }, output: undefined })), bad).toBeUndefined();
      expect(filesFileOf(file({ output: { path: bad, bytes: 0 } })), bad).toBeUndefined();
    }
    // round seventy's names read as before
    expect(fileOf(file())).toBeUndefined();
    expect(fileOf(editorFile())).toBe(EDITOR_PATH);
    expect(fileCopyOf(file())).toEqual({ app: "files", path: PATH });
    expect(fileCopyOf(created())).toEqual({ app: "files", path: PATH });
    expect(fileCopyOf(editorFile())).toEqual({ app: "editor", path: EDITOR_PATH });
    expect(fileCopyOf(note())).toBeUndefined();
  });

  it("takes the raw text and revision from a files.read.v1 answer, or says why not", () => {
    const size = (t: string) => new TextEncoder().encode(t).length;
    const r = rev(TEXT);
    expect(filesReadText({ path: PATH, size: size(TEXT), preview: { kind: "markdown", size: size(TEXT), content: TEXT }, revision: r })).toEqual({ text: TEXT, revision: r });
    expect(filesReadText({ size: 2, preview: { kind: "json", size: 2, content: "{\n}", source: "{}" }, revision: r })).toEqual({ text: "{}", revision: r });
    expect(filesReadText({ size: 3, preview: { kind: "html", size: 3, content: "x", source: "<p>" }, revision: r })).toEqual({ text: "<p>", revision: r });
    expect(filesReadText({ size: 3, preview: { kind: "csv", size: 3, rows: [["a"]] }, revision: r })).toEqual({ why: "unread" });
    expect(filesReadText({ size: 3, preview: { kind: "image", size: 3 } })).toEqual({ why: "unread" });
    expect(filesReadText({ size: 5_000_000, preview: { kind: "oversize", size: 5_000_000 } })).toEqual({ why: "large" });
    expect(filesReadText({ size: FILE_SWAP_MAX_BYTES + 1, preview: { kind: "text", size: FILE_SWAP_MAX_BYTES + 1, content: "x" }, revision: r })).toEqual({ why: "large" });
    expect(filesReadText({ size: 3, preview: { kind: "binary", size: 3 } })).toEqual({ why: "binary" });
    expect(filesReadText({ size: 2, preview: { kind: "text", size: 2, content: "a\u0000" }, revision: r })).toEqual({ why: "binary" });
    expect(filesReadText({ size: 99, preview: { kind: "text", size: 99, content: "short" }, revision: r })).toEqual({ why: "unread" });
    expect(filesReadText({ size: 5, preview: { kind: "text", size: 5, content: "short" } })).toEqual({ why: "unchecked" });
    expect(filesReadText({ size: 5, preview: { kind: "text", size: 5, content: "short" }, revision: "XYZ" })).toEqual({ why: "unchecked" });
    expect(filesReadText(undefined)).toEqual({ why: "unread" });
  });

  it("says the file where a swap can reach a Files file", () => {
    const copies = stainCopies(PAGE, [run([file(), send()])], "s3").copies;
    expect(copies.map((c) => [c.app, c.how])).toEqual([["Files", "written"]]);
    const one = new Set(["f1"]);
    expect(copiesNote(copies, true, { swappable: one, cleaned: new Set(), files: one })).toBe("The swap changed this send only. The file still has the page's address.");
  });
});

describe("Swap in the file too for a Files file, on the request card (Labs: Stain)", () => {
  it("after a swap here, swaps the file on a press, guarded by the revision it read, with Undo that puts the page's address back", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    await show(c, step);
    expect(copyRows()).toEqual(["Also in Files: the agent wrote it there earlier in this run (Write a workspace file)."]);
    expect(root.textContent).toContain("A swap here changes this send only. After it, you can swap the file too.");
    expect(byText("Swap in the file too")).toBeUndefined();
    expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
    expect(w.invoked).toEqual([]);

    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    await show(c, step);
    expect(root.textContent).toContain("The swap changed this send only. The file still has the page's address.");
    const press = must(byText("Swap in the file too"), "Swap in the file too");
    expect(press.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in the file too`);
    expect(press.getAttribute("type")).toBe("button");
    await act(() => press.click());
    await settle();
    await show(c, step);
    const swappedText = TEXT.replace(PAGE, MINE);
    expect(w.invoked[0]).toEqual({ action: "files.read.v1", input: { path: PATH, maxBytes: FILE_SWAP_MAX_BYTES } });
    expect(w.writes()).toEqual([{ action: "files.write.v1", input: { path: PATH, content: swappedText, expectedRevision: rev(TEXT), checkpoint: false } }]);
    expect(w.invoked.some((x) => x.action.startsWith("editor."))).toBe(false);
    expect(w.files[PATH]).toContain(`email ${MINE}.`);
    expect(w.files[PATH]).toContain("press@harbourferries.example");
    expect(copyRows()).toEqual([`In Files: swapped for ${MINE} on your press (Write a workspace file).`]);
    expect(root.textContent).toContain("The swap changed this send and the file.");
    expect(root.textContent).toContain(`Swapped for ${MINE} in the file too. Mini still asks you to allow this send.`);
    expect(byText("Swap in the file too")).toBeUndefined();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);
    expect(c.stainFileSwapOf(PATH, PAGE)).toMatchObject({ app: "files", writtenRevision: rev(swappedText), before: TEXT });

    const undo = must(byLabel(`Undo: put ${PAGE} back in the file`), "Undo");
    await act(() => undo.click());
    await settle();
    await show(c, step);
    expect(w.files[PATH]).toBe(TEXT);
    expect(w.writes()[1]?.input).toEqual({ path: PATH, content: TEXT, expectedRevision: rev(swappedText), checkpoint: false });
    expect(root.textContent).toContain("The page's address is back in the file, and still marked.");
    expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    expect(byText("Swap in the file too")).toBeDefined();
  });

  it("swaps a file the run made with files.create.v1 the same way", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, created(), step])]);
    const w = world(c);
    expect(c.stainFileAt(there)).toBe(PATH);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(c.stainFileSwapTo("r1", "s3", PAGE, there)).toEqual({ path: PATH, from: PAGE, to: MINE });
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: true, said: `Swapped for ${MINE} in the file too. Mini still asks you to allow this send.` });
    expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
    expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(true);
    expect(w.files[PATH]).toBe(TEXT);
  });

  it("refuses when the file changed between the read and the write, leaves it and says so", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    const inv = (c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } }).mini;
    const real = inv.invoke;
    inv.invoke = async (a, i) => { if (a === "files.write.v1") w.files[PATH] = `${TEXT}A line the person added.\n`; return real(a, i); };
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file changed since Mini read it, so it was left as it is." });
    expect(w.files[PATH]).toBe(`${TEXT}A line the person added.\n`);
    expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
  });

  it("offers Undo for 10 seconds only, and never writes over an edit made since", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(true);
    w.files[PATH] = `${w.files[PATH] ?? ""}Done.\n`;
    const edited = w.files[PATH];
    expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "The file was changed since, so it was left as it is." });
    expect(w.files[PATH]).toBe(edited);
    const rec = must(c.stainFileSwapOf(PATH, PAGE));
    c.set({ stainFileSwaps: { [`${PATH}\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
    const before = w.invoked.length;
    expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(false);
    expect(w.invoked.length).toBe(before);
    await show(c, step);
    expect(byLabel(`Undo: put ${PAGE} back in the file`)).toBeUndefined();
  });

  it("does not write back on Undo when Files answered no revision for the swap", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c, { noRevisionOnWrite: true });
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(true);
    const writes = w.writes().length;
    expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "This Files app can't check the file before writing, so Mini left it as it is." });
    expect(w.writes().length).toBe(writes);
    expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
  });

  it("leaves the file alone when it no longer has the address, is over 1 MB, is not text, Files can't check, or Files asks first", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    w.files[PATH] = "# Booking HF-2291, nothing else\n";
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file no longer has the page's address written plainly, so it was left as it is." });
    w.files[PATH] = `${TEXT}${"x".repeat(FILE_SWAP_MAX_BYTES)}`;
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is over 1 MB, so Mini left it as it is." });
    w.files[PATH] = `${TEXT}\u0000\u0001`;
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
    w.files[PATH] = `${TEXT}\uFFFD`;
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
    delete w.files[PATH];
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini couldn't read the file, or it is over 1 MB, so it left it as it is." });
    expect(w.writes()).toEqual([]);

    const old = world(c, { oldFiles: true });
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "This Files app can't check the file before writing, so Mini left it as it is." });
    expect(old.writes()).toEqual([]);

    const p = world(c, { write: "pending" });
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini is asking you to allow the change to the file first." });
    expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    expect(p.files[PATH]).toBe(TEXT);
  });

  it("leaves a table alone: Files answers its rows, not its text", async () => {
    const csv = "notes/contacts.csv";
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file({ input: { path: csv, content: `name,email\nHF,${PAGE}\n` }, output: { path: csv, bytes: 1 } }), step])]);
    const w = world(c);
    w.files[csv] = `name,email\nHF,${PAGE}\n`;
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini couldn't read the file, or it is over 1 MB, so it left it as it is." });
    expect(w.writes()).toEqual([]);
  });

  it("offers nothing with the lab off, for a send not swapped, a path outside the workspace, or a step that no longer waits", async () => {
    const step = send();
    const off = await setup({}, [run([sent, file(), step])]);
    const w0 = world(off);
    expect(await off.swapStain("r1", "s3", PAGE, MINE)).toBe(false);
    expect(off.stainFileAt(there)).toBeUndefined();
    expect(off.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
    expect((await off.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
    expect((await off.undoStainInFile(PATH, PAGE)).ok).toBe(false);
    await show(off, step);
    expect(byText("Swap in the file too")).toBeUndefined();
    expect(w0.invoked).toEqual([]);

    const outside = await setup({ labsStain: true }, [run([sent, file({ input: { path: "/etc/hosts", content: TEXT }, output: undefined }), step])]);
    world(outside);
    expect(await outside.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(outside.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
    await show(outside, step);
    expect(byText("Swap in the file too")).toBeUndefined();

    const d = await setup({ labsStain: true }, [run([sent, file(), step])]);
    world(d);
    expect(await d.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toEqual({ path: PATH, from: PAGE, to: MINE });
    d.set({ runs: { r1: run([sent, file(), send({ status: "ok" })]) } });
    expect(d.stainFileSwapTo("r1", "s3", PAGE, there)).toBeUndefined();
  });
});

describe("Swap in every place reaches Files files (Labs: Stain)", () => {
  it("swaps the note, the Editor file and the Files file on one press, and Undo everywhere puts all back", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), editorFile(), note(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(c.stainEverywhere("r1", "s3", PAGE)).toEqual({
      to: MINE, sends: [], notes: [{ runId: "r1", stepId: "s1", note: NOTE }],
      files: [{ runId: "r1", stepId: "f1", path: PATH }, { runId: "r1", stepId: "e1", path: EDITOR_PATH }],
    });
    await show(c, step);
    const all = must(byText("Swap in every place"), "Swap in every place");
    expect(all.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 3 more places`);
    await act(() => all.click());
    await settle();
    await show(c, step);
    expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
    expect(w.files[EDITOR_PATH]).toBe(TEXT.replace(PAGE, MINE));
    expect(w.noteStore.text).toBe(NOTE_TEXT.replace(PAGE, MINE));
    expect(w.writes().map((x) => x.input.path)).toEqual([PATH]);
    expect(w.invoked.filter((x) => x.action === "editor.write.v1").map((x) => x.input.path)).toEqual([EDITOR_PATH]);
    expect(root.textContent).toContain(`Swapped for ${MINE} in 1 note and 2 files too. Mini still asks you to allow this send.`);
    expect(c.stainSweepOf("req_3", PAGE)?.files).toEqual([PATH, EDITOR_PATH]);

    expect((await c.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
    expect(w.files[PATH]).toBe(TEXT);
    expect(w.files[EDITOR_PATH]).toBe(TEXT);
    expect(w.noteStore.text).toBe(NOTE_TEXT);
  });

  it("leaves an edited Files file as it is on Undo everywhere, and says so", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), note(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect((await c.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
    w.files[PATH] = "Rewritten by the person.\n";
    const r = await c.undoStainEverywhere("r1", "s3", PAGE);
    expect(r.ok).toBe(true);
    expect(r.said).toBe("The page's address is back in 2 of 3 places, and still marked there. The others were left as they are. The file was changed since, so it was left as it is.");
    expect(w.files[PATH]).toBe("Rewritten by the person.\n");
    expect(w.noteStore.text).toBe(NOTE_TEXT);
  });

  it("reaches nothing with the lab off", async () => {
    const step = send();
    const off = await setup({}, [run([sent, file(), note(), step])]);
    const w = world(off);
    expect(off.stainEverywhere("r1", "s3", PAGE)).toBeUndefined();
    expect((await off.swapStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
    expect((await off.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(false);
    expect(w.invoked).toEqual([]);
  });
});
