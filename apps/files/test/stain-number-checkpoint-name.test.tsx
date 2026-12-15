// @vitest-environment happy-dom
// Round two hundred and ninety-six: a checkpoint's name is whatever `label` its maker passed to `files.checkpoint.create.v1`,
// which the Agent can call, so Files draws it with a card or routing number masked everywhere it shows it: the Checkpoints
// list (each row's text, its button's accessible name), the rewind scrubber (ticks' titles, the spoken value and the shown
// name), the bar's dry run of a restore (the strip's caption and the sentence Files answers the bar) and the bar's fill line.
// The checkpoint keeps its name as written, the list Files answers holds it as written, and an id or a restore is sent as
// before. A name the person types into the bar's form for Keep a checkpoint is shown as typed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { filesDryRun, type FilesDryContext } from "../src/barPreview";
import { BarDryRunView } from "../src/BarDryRun";
import { filesFill } from "../src/barFill";
import { checkpointNameShown } from "../src/checkpointName";
import { contentHash, type Checkpoint } from "../src/core";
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
const { App, rewindItems } = await import("../src/App");

const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(() => { render(null, host); }); vi.clearAllMocks(); });

/** The value, or a thrown error naming what was missing, in place of a non-null assertion. */
const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};
/** Digit runs of the numbers in the names below that would show if any were left unmasked. */
const FULL = ["4242 4242", "42424242", "4242-4242", "021000021", "021 000"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

const CARD_NAME = "From the page: card 4242 4242 4242 4242";
const ROUTING_NAME = "021000021";
const cp = (id: string, label: string, path = "pay.md", at = Date.UTC(2026, 11, 14, 9, 0)): Checkpoint => ({ id, path, hash: "h", contentKey: `k${id}`, size: 5, createdAt: at, label });
const ctx = (over: Partial<FilesDryContext> = {}): FilesDryContext => ({
  folder: "", entries: null, selection: "pay.md", text: undefined, dirty: false, bookmarks: [], checkpoints: [cp("cp_1", CARD_NAME)], inspected: null, ...over,
});

describe("checkpointNameShown", () => {
  it("masks a card or routing number in a name, whole or among words, and keeps a name with none as given", () => {
    expect(checkpointNameShown(CARD_NAME)).toBe("From the page: card •••• 4242");
    expect(checkpointNameShown("4242-4242-4242-4242")).toBe("•••• 4242");
    expect(checkpointNameShown(ROUTING_NAME)).toBe("•••••• 021");
    expect(checkpointNameShown("Pay to routing number 021 000 021 today")).toBe("Pay to routing number •••••• 021 today");
    for (const plain of ["Before write", "Manual checkpoint", "Before restore", "Release 1.2.3.4 on 2026-12-10", "Order 4242 4242 4242 4241", "Call +44 20 7946 0958", ""]) {
      expect(checkpointNameShown(plain)).toBe(plain);
    }
  });
});

describe("the names Files draws", () => {
  it("rewindItems names each checkpoint masked and keeps its id, time and summary", () => {
    const rows = [cp("cp_1", CARD_NAME, "pay.md", 1_000), cp("cp_2", "Before write", "pay.md", 2_000)];
    const items = rewindItems(rows, "pay.md", 5_000);
    expect(items.map((i) => [i.id, i.label, i.ts, i.summary])).toEqual([
      ["cp_1", "From the page: card •••• 4242", 1_000, "5 B"],
      ["cp_2", "Before write", 2_000, "5 B"],
      ["current", "Current file", 5_000, "pay.md as it is now"],
    ]);
    expect(rows[0]?.label).toBe(CARD_NAME);
  });

  it("the bar's fill line names the checkpoint masked, before it is cut, and fills its id as it is", () => {
    const long = `Kept for ${"x".repeat(24)} 4242 4242 4242 4242`;
    const fill = (label: string) => must(filesFill({ action: "files.checkpoint.restore.v1", fields: ["id"] }, { folder: "", selection: "pay.md", checkpoints: [cp("cp_1", label)], inspected: "cp_1" })?.id, "the fill");
    expect(fill(CARD_NAME)).toEqual({ value: "cp_1", label: "“From the page: card •••• 4242”, the checkpoint open to compare" });
    expect(fill(ROUTING_NAME).label).toBe("“•••••• 021”, the checkpoint open to compare");
    expect(fill(long).label).toBe(`“Kept for ${"x".repeat(24)} ••••…”, the checkpoint open to compare`);
    expect(unmasked(fill(long).label ?? "")).toEqual([]);
    expect(fill("Before write").label).toBe("“Before write”, the checkpoint open to compare");
  });

  it("a restore's dry run says the name masked in the sentence for the bar and the strip, and holds it as given", () => {
    const r = must(filesDryRun({ action: "files.checkpoint.restore.v1", input: { id: "cp_1" } }, ctx()), "a dry run");
    expect(r.label).toBe("“pay.md” would go back to the checkpoint “From the page: card •••• 4242”");
    if (r.run.kind !== "restore") throw new Error("not a restore");
    expect(r.run.label).toBe(CARD_NAME);
    const box = document.createElement("div");
    render(<BarDryRunView run={r.run} />, box);
    expect(box.querySelector(".bar-dry-what")?.textContent).toBe("“pay.md” would go back to “From the page: card •••• 4242”. Nothing has run yet.");
    expect(unmasked(box.textContent ?? "")).toEqual([]);
    render(null, box);
    // A long name is masked before it is cut to thirty characters, so no part of the number is left.
    const long = must(filesDryRun({ action: "files.checkpoint.restore.v1", input: { id: "cp_1" } }, ctx({ checkpoints: [cp("cp_1", `Kept ${"x".repeat(14)} 4242 4242 4242 4242`)] })));
    expect(long.label).toBe("“pay.md” would go back to the checkpoint “Kept xxxxxxxxxxxxxx •••• 4242”");
    expect(unmasked(long.label)).toEqual([]);
    // A name with none, and a whole routing number.
    expect(must(filesDryRun({ action: "files.checkpoint.restore.v1", input: { id: "cp_1" } }, ctx({ checkpoints: [cp("cp_1", "Before write")] }))).label)
      .toBe("“pay.md” would go back to the checkpoint “Before write”");
    expect(must(filesDryRun({ action: "files.checkpoint.restore.v1", input: { id: "cp_1" } }, ctx({ checkpoints: [cp("cp_1", ROUTING_NAME)] }))).label)
      .toBe("“pay.md” would go back to the checkpoint “•••••• 021”");
  });

  it("a name the person types into the bar's form for Keep a checkpoint is shown as typed", () => {
    const r = must(filesDryRun({ action: "files.checkpoint.create.v1", input: { path: "pay.md", label: "Card 4242 4242 4242 4242" } }, ctx()), "a dry run");
    expect(r.label).toBe("A checkpoint of “pay.md” as it is now would be kept, named “Card 4242 4242 4242 4242”");
  });
});

it("draws a name the Agent gave masked in the Checkpoints list, the scrubber and the bar's restore preview, and keeps it as written", async () => {
  const file = "pay.md";
  const mine = "Payment notes\nend";
  const written = "Payment notes\nPaid\nend";
  const { ctx: wctx, store } = fakeCtx({ [file]: mine });
  // A write from elsewhere keeps "Before write", then the Agent keeps a checkpoint with a name from a page.
  await worker["files.write.v1"]({ path: file, content: written }, wctx);
  const made = await worker["files.checkpoint.create.v1"]({ path: file, label: CARD_NAME }, wctx);
  const { checkpoints } = await worker["files.checkpoint.list.v1"]({ path: file }, wctx);
  expect(checkpoints.map((c) => c.label).sort()).toEqual(["Before write", CARD_NAME].sort());
  apiMocks.list.mockResolvedValue({ path: "", entries: [{ path: file, name: file, kind: "file", size: written.length, mtime: 1, hidden: false, blocked: false }] });
  apiMocks.read.mockResolvedValue({ preview: { kind: "text", content: written, size: written.length }, revision: contentHash(written) });
  apiMocks.checkpoints.mockResolvedValue({ checkpoints });
  apiMocks.diff.mockImplementation(async (id: string) => worker["files.checkpoint.diff.v1"]({ id }, wctx));
  apiMocks.restore.mockImplementation(async (id: string, review: unknown) => worker["files.checkpoint.restore.v1"]({ id, review: review as never }, wctx));

  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="More"]')).not.toBeNull());
  const openCheckpoints = await moreAction(host, "Open checkpoints");
  await act(async () => { openCheckpoints?.click(); });
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")];
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  // Each row's text is its button's accessible name; neither holds the number.
  const names = rows().map((b) => b.querySelector("strong")?.textContent);
  expect(names.sort()).toEqual(["Before write", "From the page: card •••• 4242"].sort());
  const sheet = must(host.querySelector(".checkpoint-list")?.parentElement, "the sheet");
  const attrs = (root: Element) => [...root.querySelectorAll("*")].flatMap((el) => ["title", "aria-label", "aria-valuetext"].map((a) => el.getAttribute(a) ?? "")).join("\n");
  expect(unmasked(`${sheet.textContent}\n${attrs(sheet)}`)).toEqual([]);
  // The scrubber's ticks name both checkpoints masked.
  const ticks = [...host.querySelectorAll(".mk-rewind-tick")].map((t) => t.getAttribute("title"));
  expect(ticks).toContain("From the page: card •••• 4242");

  // Open the Agent's checkpoint: the scrubber says its name masked, aloud and on screen.
  const card = must(rows().find((b) => b.textContent?.includes("From the page")), "the Agent's checkpoint");
  await act(async () => { card.click(); });
  await vi.waitFor(() => expect(host.querySelector(".mk-rewind-label")?.textContent).toBe("From the page: card •••• 4242"));
  expect(host.querySelector(".mk-rewind-track")?.getAttribute("aria-valuetext")).toMatch(/^From the page: card •••• 4242, /);
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Checkpoint difference"]')).not.toBeNull());

  // The bar's restore preview: the sentence the shell shows and the strip's caption, both masked.
  const handler = must(bar.handler, "the bar's preview handler");
  let drawn: ReturnType<Handler> = null;
  await act(async () => { drawn = handler({ action: "files.checkpoint.restore.v1", input: { id: made.checkpoint.id } }); });
  const said = must(drawn as ReturnType<Handler>, "an answer").label ?? "";
  expect(said).toBe("“pay.md” already matches “From the page: card •••• 4242”, so nothing in it would change");
  expect(unmasked(said)).toEqual([]);
  const strip = await vi.waitFor(() => must(host.querySelector(".bar-dry"), "the strip"));
  expect(strip.querySelector(".bar-dry-what")?.textContent).toBe("“pay.md” would go back to “From the page: card •••• 4242”. Nothing has run yet.");
  expect(unmasked(strip.textContent ?? "")).toEqual([]);
  await act(async () => { (drawn as ReturnType<Handler>)?.end(); });
  await vi.waitFor(() => expect(host.querySelector(".bar-dry")).toBeNull());

  // Restore this checkpoint? shows no number, and the restore is sent by the checkpoint's own id with the review Files gave.
  const restore = must(card.parentElement?.querySelector<HTMLButtonElement>("button:not(.checkpoint-main)"), "the checkpoint's Restore");
  await act(async () => { restore.click(); });
  const dialog = await vi.waitFor(() => must(host.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.closest('[role="dialog"]') ?? host.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.parentElement, "the restore dialog"));
  expect(unmasked(`${dialog.textContent}\n${attrs(dialog)}`)).toEqual([]);
  const given = (await apiMocks.diff.mock.results.at(-1)?.value) as { review: { path: string; currentHash: string | null } };
  const confirm = must([...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Restore file"), "Restore file");
  await act(async () => { confirm.click(); });
  await vi.waitFor(() => expect(apiMocks.restore).toHaveBeenCalledTimes(1));
  expect(apiMocks.restore.mock.calls[0]).toEqual([made.checkpoint.id, given.review]);

  // What Files keeps and answers still holds the name as written.
  const after = await worker["files.checkpoint.list.v1"]({ path: file }, wctx);
  expect(after.checkpoints.find((c) => c.id === made.checkpoint.id)?.label).toBe(CARD_NAME);
  expect(JSON.stringify([...store.values()])).toContain(CARD_NAME);
});
