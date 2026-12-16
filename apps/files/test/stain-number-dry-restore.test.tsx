// @vitest-environment happy-dom
// Round two hundred and ninety-three: the bar's dry run of a restore over Files' pane draws the lines the restore would take
// away (the comparison's added lines, what a write from elsewhere brought in) with a card or routing number masked, as the
// Checkpoints sheet and "Restore this checkpoint?" draw them (round two hundred and ninety), and the lines it would bring back
// (the person's earlier text) as written. The comparison Files gave, the label's counts, the review a restore sends and what
// it writes are unchanged.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { filesDryRun, type FilesDryContext } from "../src/barPreview";
import { comparisonShown } from "../src/comparisonShown";
import { contentHash, unifiedDiff, type Checkpoint } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreAction } from "./menus";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(), read: vi.fn(), checkpoints: vi.fn(), diff: vi.fn(), restore: vi.fn(), write: vi.fn(),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  search: vi.fn(async () => ({ results: [] })), create: vi.fn(), rename: vi.fn(), createCheckpoint: vi.fn(),
  addBookmark: vi.fn(), removeBookmark: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const bar = vi.hoisted(() => ({ handler: null as null | Handler }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture-one" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle() {}, toast() {} }, intents: { send: async () => ({ ok: true, handler: null }) },
  bar: { onPreview: (h: Handler) => { bar.handler = h; return () => { bar.handler = null; }; } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const { App } = await import("../src/App");

const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(() => { render(null, host); }); vi.clearAllMocks(); });

/** The value, or a thrown error naming what was missing, in place of a non-null assertion. */
const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};
/** What the numbers the outside write brought in would show of their digits if any were left unmasked. */
const FULL = ["4242 4242", "4242.4242", "42424242", "021000021"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

const cp = (id: string, path: string, label = "Before write"): Checkpoint => ({ id, path, hash: "h", contentKey: `k${id}`, size: 5, createdAt: Date.UTC(2026, 11, 14, 9, 0), label });
const ctx = (over: Partial<FilesDryContext> = {}): FilesDryContext => ({
  folder: "", entries: null, selection: "pay.md", text: undefined, dirty: false, bookmarks: [], checkpoints: [cp("cp_1", "pay.md")], inspected: null, ...over,
});
const restoreAsk = { action: "files.checkpoint.restore.v1", input: { id: "cp_1" } };

describe("the dry run of a restore", () => {
  const mine = "Payment notes\nMy card 4000 0566 5566 5556\nend";
  const written = "Payment notes\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\n4242 4242 4242 4242\nend";
  const diff = unifiedDiff(mine, written);

  it("masks the lines a restore takes away and keeps the lines it brings back as written", () => {
    const given = diff;
    const r = must(filesDryRun(restoreAsk, ctx({ inspected: { id: "cp_1", diff: given } })), "a dry run");
    if (r.run.kind !== "restore") throw new Error("not a restore");
    const change = must(r.run.change, "the change");
    // The comparison's "+" (what the write brought in) is what the restore takes away, drawn "−"; its "-" (the person's earlier
    // text) is what it brings back, drawn "+".
    expect(change.lines).toEqual([
      { sign: "-", text: "card: ••••.••••.••••.4242" },
      { sign: "-", text: "\"routing\": \"••••••021\"" },
      { sign: "-", text: "•••• •••• •••• 4242" },
      { sign: "+", text: "My card 4000 0566 5566 5556" },
    ]);
    expect(unmasked(change.lines.map((l) => l.text).join("\n"))).toEqual([]);
    // The counts and the sentence for the bar are as before; the comparison Files gave is untouched.
    expect({ added: change.added, removed: change.removed, more: change.more }).toEqual({ added: 1, removed: 3, more: 0 });
    expect(r.label).toBe("“pay.md” would go back to “Before write”: 1 line added, 3 taken away");
    expect(given).toBe(diff);
    expect(given).toContain("+card: 4242.4242.4242.4242");
    // Each masked line keeps its length, as the sheet's does.
    expect(change.lines.filter((l) => l.sign === "-").map((l) => l.text.length)).toEqual(written.split("\n").slice(1, 4).map((w) => w.length));
  });

  it("masks a long line before it is cut, so a cut can't leave part of a number showing", () => {
    const long = `${"x".repeat(140)} 4242 4242 4242 4242 ${"y".repeat(40)}`;
    const r = must(filesDryRun(restoreAsk, ctx({ inspected: { id: "cp_1", diff: unifiedDiff("a", long) } })), "a dry run");
    if (r.run.kind !== "restore") throw new Error("not a restore");
    const taken = must(must(r.run.change, "the change").lines.find((l) => l.sign === "-"), "the line taken away");
    expect(taken.text).toContain("…");
    expect(taken.text).not.toMatch(/\d/);
  });

  it("leaves lines with no card or routing number, a date, a version and a failing number as written", () => {
    const plain = unifiedDiff("a", "Due 2026-12-10, version 1.2.3.4\nOrder 4242 4242 4242 4241");
    const r = must(filesDryRun(restoreAsk, ctx({ inspected: { id: "cp_1", diff: plain } })), "a dry run");
    if (r.run.kind !== "restore") throw new Error("not a restore");
    expect(must(r.run.change, "the change").lines).toEqual([
      { sign: "-", text: "Due 2026-12-10, version 1.2.3.4" },
      { sign: "-", text: "Order 4242 4242 4242 4241" },
      { sign: "+", text: "a" },
    ]);
  });

  it("still reads nothing it cannot read: a cut comparison or one too large draws no lines", () => {
    expect(must(filesDryRun(restoreAsk, ctx({ inspected: { id: "cp_1", diff: `${diff}\n… diff truncated` } }))).run).toMatchObject({ change: null });
    expect(must(filesDryRun(restoreAsk, ctx({ inspected: { id: "cp_1", diff: "Diff too large to display safely." } }))).run).toMatchObject({ change: null });
  });
});

it("draws the bar's restore dry run in Files' pane masked, and the restore still puts the person's text back as written", async () => {
  const file = "pay.md";
  const mine = "Payment notes\nMy card 4000 0566 5566 5556\nend";
  const written = "Payment notes\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\nend";
  const { ctx: wctx, files: disk } = fakeCtx({ [file]: mine });
  // A write from outside the person's editing, through Files, as the Agent's writes go: Files keeps "Before write" first.
  const { checkpointId } = await worker["files.write.v1"]({ path: file, content: written }, wctx);
  if (!checkpointId) throw new Error("Files kept no checkpoint before the write");
  const { checkpoints } = await worker["files.checkpoint.list.v1"]({ path: file }, wctx);
  apiMocks.list.mockResolvedValue({ path: "", entries: [{ path: file, name: file, kind: "file", size: written.length, mtime: 1, hidden: false, blocked: false }] });
  apiMocks.read.mockResolvedValue({ preview: { kind: "text", content: written, size: written.length }, revision: contentHash(written) });
  apiMocks.checkpoints.mockResolvedValue({ checkpoints });
  apiMocks.diff.mockImplementation(async (id: string) => worker["files.checkpoint.diff.v1"]({ id }, wctx));
  apiMocks.restore.mockImplementation(async (id: string, review: unknown) => worker["files.checkpoint.restore.v1"]({ id, review: review as never }, wctx));

  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="More"]')).not.toBeNull());
  const openCheckpoints = await moreAction(host, "Open checkpoints");
  await act(async () => { openCheckpoints?.click(); });
  const card = await vi.waitFor(() => must([...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")].find((b) => b.textContent?.includes("Before write")), "the Before write checkpoint"));
  await act(async () => { card.click(); });
  const sheet = () => host.querySelector('[aria-label="Checkpoint difference"] pre')?.textContent ?? "";
  await vi.waitFor(() => expect(sheet()).toContain("+card: ••••.••••.••••.4242"));
  const given = (await apiMocks.diff.mock.results.at(-1)?.value) as { diff: string; review: { path: string; currentHash: string | null } };
  expect(given.diff).toContain("+card: 4242.4242.4242.4242");

  // The shell asks Files to draw the restore while the bar is open over the pane.
  const handler = must(bar.handler, "the bar's preview handler");
  let drawn: ReturnType<Handler> = null;
  await act(async () => { drawn = handler({ action: "files.checkpoint.restore.v1", input: { id: checkpointId } }); });
  expect(must(drawn as ReturnType<Handler>, "an answer").label).toBe("“pay.md” would go back to “Before write”: 1 line added, 2 taken away");
  const strip = await vi.waitFor(() => must(host.querySelector(".bar-dry"), "the strip"));
  const lines = [...strip.querySelectorAll(".bar-dry-line")].map((l) => `${l.classList.contains("add") ? "+" : "-"}${l.querySelector("code")?.textContent}`);
  expect(lines).toEqual(["-card: ••••.••••.••••.4242", "-\"routing\": \"••••••021\"", "+My card 4000 0566 5566 5556"]);
  expect(unmasked(strip.textContent ?? "")).toEqual([]);
  expect(apiMocks.restore).not.toHaveBeenCalled();
  expect(disk.get(file)?.content).toBe(written);
  await act(async () => { (drawn as ReturnType<Handler>)?.end(); });
  expect(host.querySelector(".bar-dry")).toBeNull();

  // The restore itself, through the dialog, sends the review Files gave and writes the person's own text back as written.
  const restore = must(card.parentElement?.querySelector<HTMLButtonElement>("button:not(.checkpoint-main)"), "the checkpoint's Restore");
  await act(async () => { restore.click(); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.textContent).toBe(comparisonShown(given.diff)));
  const confirm = must([...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Restore file"), "Restore file");
  await act(async () => { confirm.click(); });
  await vi.waitFor(() => expect(apiMocks.restore).toHaveBeenCalledTimes(1));
  expect(apiMocks.restore.mock.calls[0]).toEqual([checkpointId, given.review]);
  await vi.waitFor(() => expect(disk.get(file)?.content).toBe(mine));
  expect(apiMocks.write).not.toHaveBeenCalled();
});
