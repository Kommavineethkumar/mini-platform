// @vitest-environment happy-dom
// Labs: Stain, the copy in an Editor file (round seventy; moonshots.html#stain: "one wash cleans every copy"). After the
// person swapped a page's address on a waiting send, a workspace file the run wrote that address into with the Editor's
// own `editor.write.v1` offers "Swap in the file too": their own press reads the file with `editor.read.v1` and writes it
// with `editor.write.v1` guarded by the SHA-256 of what it read, with Undo for 10 seconds guarded by the hash of what the
// swap wrote. It never allows the send, never sends anything, and never writes over an edit.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FILE_SWAP_MAX_BYTES, NOTE_UNDO_MS, copiesNote, fileOf, stainCopies, sweepSaid } from "../src/core/stain-copies";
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
const TEXT = `# Booking HF-2291\nTo change a sailing, email ${PAGE}.\nPress: press@harbourferries.example\n`;
const NOTE_TEXT = `Booking HF-2291\nEmail ${PAGE}.`;
const flag = (value: string) => ({
  flag: "stained" as const, from: [SITE], to: value,
  text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
  items: [{ origin: SITE, value, field: "to.0" }],
});
const send = (o: Partial<Step> = {}): Step => ({
  id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
  input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
});
const file = (o: Partial<Step> = {}): Step => ({
  id: "f1", kind: "tool", action: "editor.write.v1", title: "Write a workspace file · notes/booking.md", status: "ok", startedAt: 1_000, risk: "write_local",
  input: { path: PATH, content: TEXT }, output: { path: PATH, bytes: TEXT.length }, ...o,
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

/**
 * The host's swap, and an Editor stand-in over one workspace file that answers read (with its hash, unless `oldEditor`)
 * and a guarded write as the Editor does (`conflict` when the file no longer hashes to `expectedSha256`); and Notes.
 */
function world(c: Controller, opts: { write?: "pending"; oldEditor?: boolean } = {}) {
  const files: Record<string, string> = { [PATH]: TEXT };
  const noteStore = { id: NOTE, text: NOTE_TEXT, updatedAt: 5_000 };
  const invoked: { action: string; input: Record<string, unknown> }[] = [];
  const mini = c as unknown as { mini: { cap: (...a: unknown[]) => Promise<unknown>; invoke: (a: string, i: unknown) => Promise<unknown> } };
  mini.mini.cap = async (...a: unknown[]) => (a[1] === "swap" || a[1] === "unswap" ? { request: (a[2] as { request: string }).request } : {});
  mini.mini.invoke = async (action: string, input: unknown) => {
    const i = input as Record<string, unknown>;
    invoked.push({ action, input: i });
    if (action === "editor.read.v1") {
      const content = files[String(i.path)];
      if (content === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
      const size = new TextEncoder().encode(content).length;
      if (typeof i.maxBytes === "number" && size > i.maxBytes) throw new Error(`${String(i.path)} is ${size} bytes; the limit is ${i.maxBytes}.`);
      return { status: "ok", output: { path: i.path, content, size, ...(opts.oldEditor ? {} : { sha256: sha256Hex(content) }) } };
    }
    if (action === "editor.write.v1") {
      if (opts.write) return { status: opts.write, request: "req_w" };
      const held = files[String(i.path)];
      if (i.expectedSha256 !== undefined && (held === undefined || sha256Hex(held) !== i.expectedSha256)) {
        throw Object.assign(new Error("That file changed since it was read, so it was left as it is."), { code: "conflict" });
      }
      files[String(i.path)] = String(i.content);
      return { status: "ok", output: { path: i.path, bytes: String(i.content).length } };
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
  return { files, noteStore, invoked, writes: () => invoked.filter((x) => x.action === "editor.write.v1") };
}

const show = (c: Controller, step: Step) => act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t);
const byLabel = (t: string) => buttons().find((b) => b.getAttribute("aria-label") === t);
const copyRows = () => [...root.querySelectorAll(".stain-copy")].map((li) => li.querySelector(".stain-copy-line")?.textContent?.trim());
const there = { runId: "r1", stepId: "f1" };

describe("which workspace file a copy is", () => {
  it("reads the path an ok editor.write.v1 wrote, from its answer or its input, and nothing else", () => {
    expect(fileOf(file())).toBe(PATH);
    expect(fileOf(file({ output: undefined }))).toBe(PATH);
    expect(fileOf(file({ input: { path: "./x", content: "" }, output: { path: "notes/x.md", bytes: 0 } }))).toBe("notes/x.md");
    expect(fileOf(file({ input: { path: "a\\b.md", content: "" }, output: undefined }))).toBe("a/b.md");
    expect(fileOf(file({ status: "error" }))).toBeUndefined();
    expect(fileOf(file({ action: "files.write.v1" }))).toBeUndefined();
    expect(fileOf(file({ action: "notes.create.v1" }))).toBeUndefined();
    for (const bad of ["/etc/passwd", "\\\\server\\share\\x", "C:\\Users\\x.md", "C:x", "../secret.md", "notes/../../x", "a//b", "./a", `\${workspace}/a.md`, "a\u0000b", "", "x".repeat(1_025)]) {
      expect(fileOf(file({ input: { path: bad, content: "" }, output: undefined })), bad).toBeUndefined();
      expect(fileOf(file({ output: { path: bad, bytes: 0 } })), bad).toBeUndefined();
    }
    expect(fileOf(file({ input: { path: 5, content: "" }, output: undefined }))).toBeUndefined();
  });

  it("says the file where a swap can reach a file, and both where it reaches a note and a file", () => {
    const copies = stainCopies(PAGE, [run([file(), send()])], "s3").copies;
    expect(copies.map((c) => [c.app, c.how])).toEqual([["Editor", "written"]]);
    const one = new Set(["f1"]);
    const none = new Set<string>();
    expect(copiesNote(copies, false, { swappable: one, cleaned: none, files: one })).toBe("A swap here changes this send only. After it, you can swap the file too.");
    expect(copiesNote(copies, true, { swappable: one, cleaned: none, files: one })).toBe("The swap changed this send only. The file still has the page's address.");
    expect(copiesNote(copies, true, { swappable: one, cleaned: one, files: one })).toBe("The swap changed this send and the file.");
    const both = stainCopies(PAGE, [run([file(), note(), send()])], "s3").copies;
    const two = new Set(["f1", "s1"]);
    expect(copiesNote(both, true, { swappable: two, cleaned: none, files: one })).toBe("The swap changed this send only. The note and the file still have the page's address.");
    expect(copiesNote(both, true, { swappable: two, cleaned: two, files: one })).toBe("The swap changed this send and the note and the file.");
    // a note alone reads as before
    expect(copiesNote(both, false, { swappable: new Set(["s1"]), cleaned: one, files: one })).toBe("A swap here changes this send only. After it, you can swap the note too.");
  });

  it("counts files in the line after Swap in every place", () => {
    expect(sweepSaid(MINE, 0, 1, 0, 0, 1)).toBe(`Swapped for ${MINE} in 1 note and 1 file too. Mini still asks you to allow this send.`);
    expect(sweepSaid(MINE, 1, 1, 0, 0, 2)).toBe(`Swapped for ${MINE} in 1 other send, 1 note and 2 files too. Mini still asks you to allow each send.`);
    expect(sweepSaid(MINE, 1, 0, 1)).toBe(`Swapped for ${MINE} in 1 other send too. Mini still asks you to allow each send. 1 place was left as it is.`);
  });
});

describe("Swap in the file too, on the request card (Labs: Stain)", () => {
  it("after a swap here, swaps the file on a press, guarded by what it read, with Undo that puts the page's address back", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    await show(c, step);
    expect(copyRows()).toEqual(["Also in Editor: the agent wrote it there earlier in this run (Write a workspace file)."]);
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
    expect(w.invoked[0]).toEqual({ action: "editor.read.v1", input: { path: PATH, maxBytes: FILE_SWAP_MAX_BYTES } });
    expect(w.writes()).toEqual([{ action: "editor.write.v1", input: { path: PATH, content: swappedText, expectedSha256: sha256Hex(TEXT) } }]);
    expect(w.files[PATH]).toContain(`email ${MINE}.`);
    expect(w.files[PATH]).toContain("press@harbourferries.example");
    expect(copyRows()).toEqual([`In Editor: swapped for ${MINE} on your press (Write a workspace file).`]);
    expect(root.textContent).toContain("The swap changed this send and the file.");
    expect(root.textContent).toContain(`Swapped for ${MINE} in the file too. Mini still asks you to allow this send.`);
    expect(byText("Swap in the file too")).toBeUndefined();
    expect(buttons().some((b) => /^Allow/.test(b.textContent ?? ""))).toBe(false);

    const undo = must(byLabel(`Undo: put ${PAGE} back in the file`), "Undo");
    await act(() => undo.click());
    await settle();
    await show(c, step);
    expect(w.files[PATH]).toBe(TEXT);
    expect(w.writes()[1]?.input).toEqual({ path: PATH, content: TEXT, expectedSha256: sha256Hex(swappedText) });
    expect(root.textContent).toContain("The page's address is back in the file, and still marked.");
    expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    expect(byText("Swap in the file too")).toBeDefined();
  });

  it("refuses when the file changed between the read and the write, leaves it and says so", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    const inv = (c as unknown as { mini: { invoke: (a: string, i: unknown) => Promise<unknown> } }).mini;
    const real = inv.invoke;
    inv.invoke = async (a, i) => { if (a === "editor.write.v1") w.files[PATH] = `${TEXT}A line the person added.\n`; return real(a, i); };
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
    // the person edits the file: Undo changes nothing and says so
    w.files[PATH] = `${w.files[PATH] ?? ""}Done.\n`;
    const edited = w.files[PATH];
    expect(await c.undoStainInFile(PATH, PAGE)).toEqual({ ok: false, said: "The file was changed since, so it was left as it is." });
    expect(w.files[PATH]).toBe(edited);
    // past 10 seconds: no Undo, nothing asked
    const rec = must(c.stainFileSwapOf(PATH, PAGE));
    c.set({ stainFileSwaps: { [`${PATH}\n${PAGE}`]: { ...rec, at: Date.now() - NOTE_UNDO_MS } } });
    const before = w.invoked.length;
    expect((await c.undoStainInFile(PATH, PAGE)).ok).toBe(false);
    expect(w.invoked.length).toBe(before);
    await show(c, step);
    expect(byLabel(`Undo: put ${PAGE} back in the file`)).toBeUndefined();
  });

  it("leaves the file alone when it no longer has the address, is over 1 MB, is not text, the Editor can't check, or the Editor asks first", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    w.files[PATH] = "# Booking HF-2291, nothing else\n";
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file no longer has the page's address written plainly, so it was left as it is." });
    w.files[PATH] = `${TEXT}${"x".repeat(FILE_SWAP_MAX_BYTES)}`;
    expect((await c.swapStainInFile("r1", "s3", PAGE, there)).ok).toBe(false);
    w.files[PATH] = `${TEXT}\u0000\u0001`;
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "The file is not plain text, so Mini left it as it is." });
    expect(w.writes()).toEqual([]);

    const old = world(c, { oldEditor: true });
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "This Editor can't check the file before writing, so Mini left it as it is." });
    expect(old.writes()).toEqual([]);

    const p = world(c, { write: "pending" });
    expect(await c.swapStainInFile("r1", "s3", PAGE, there)).toEqual({ ok: false, said: "Mini is asking you to allow the change to the file first." });
    expect(c.stainFileSwapOf(PATH, PAGE)).toBeUndefined();
    expect(p.files[PATH]).toBe(TEXT);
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

    const outside = await setup({ labsStain: true }, [run([sent, file({ input: { path: "../x.md", content: TEXT }, output: undefined }), step])]);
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

describe("Swap in every place reaches Editor files (Labs: Stain)", () => {
  it("swaps the note and the file on one press, and Undo everywhere puts both back", async () => {
    const step = send();
    const c = await setup({ labsStain: true }, [run([sent, file(), note(), step])]);
    const w = world(c);
    expect(await c.swapStain("r1", "s3", PAGE, MINE)).toBe(true);
    expect(c.stainEverywhere("r1", "s3", PAGE)).toEqual({ to: MINE, sends: [], notes: [{ runId: "r1", stepId: "s1", note: NOTE }], files: [{ runId: "r1", stepId: "f1", path: PATH }] });
    await show(c, step);
    const all = must(byText("Swap in every place"), "Swap in every place");
    expect(all.getAttribute("aria-label")).toBe(`Swap ${PAGE} for ${MINE} in 2 more places`);
    await act(() => all.click());
    await settle();
    await show(c, step);
    expect(w.files[PATH]).toBe(TEXT.replace(PAGE, MINE));
    expect(w.noteStore.text).toBe(NOTE_TEXT.replace(PAGE, MINE));
    expect(root.textContent).toContain(`Swapped for ${MINE} in 1 note and 1 file too. Mini still asks you to allow this send.`);
    expect(c.stainSweepOf("req_3", PAGE)?.files).toEqual([PATH]);

    expect((await c.undoStainEverywhere("r1", "s3", PAGE)).ok).toBe(true);
    expect(w.files[PATH]).toBe(TEXT);
    expect(w.noteStore.text).toBe(NOTE_TEXT);
  });

  it("leaves an edited file as it is on Undo everywhere, and says so", async () => {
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
