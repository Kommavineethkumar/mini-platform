// @vitest-environment happy-dom
// Round two hundred and ninety: Files' comparison of a checkpoint with the file as it is now, in the Checkpoints sheet and in
// "Restore this checkpoint?", shows the lines a write through Files brought in with a card or routing number masked, as the
// Editor's Diff view does (round two hundred and eighty-seven), and Files' copy of Stain's rule (src/stainNumber.ts) answers
// as the Editor's does. What Files works out, the review a restore sends and what a restore writes are unchanged.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import * as editor from "../../editor/src/stainNumber";
import { App } from "../src/App";
import { comparisonShown } from "../src/comparisonShown";
import { contentHash, unifiedDiff } from "../src/core";
import * as files from "../src/stainNumber";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreAction } from "./menus";

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(), read: vi.fn(), checkpoints: vi.fn(), diff: vi.fn(), restore: vi.fn(), write: vi.fn(),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  search: vi.fn(async () => ({ results: [] })), create: vi.fn(), rename: vi.fn(), createCheckpoint: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture-one" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle() {}, toast() {} }, intents: { send: async () => ({ ok: true, handler: null }) },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(() => { render(null, host); }); vi.clearAllMocks(); });

/** What the numbers the outside write brought in would show of their digits if any were left unmasked. */
const FULL = ["4242 4242", "4242.4242", "42424242", "021000021"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

describe("Files' copy of the rule", () => {
  it("answers as the Editor's copy", () => {
    const samples = [
      "4242 4242 4242 4242", "4242-4242-4242-4242", "4242.4242.4242.4242", "4242424242424242", "３７８２ ８２２４６３ １０００５",
      "card: 4000 0566 5566 5556 exp 12/28", "routing 021000021", "ABA 021-000-021", "Routing number: 021.000.021.", "sort code 12-34-56",
      "021000021", "2026-12-10", "+44 20 7946 0958", "1.2.3.4", "192.168.1.1", "Order 4242 4242 4242 4241", "€1,250.00", "plain words",
    ];
    for (const s of samples) {
      expect(files.digitsMasked(s), s).toBe(editor.digitsMasked(s));
      expect(files.numbersMasked(s), s).toBe(editor.numbersMasked(s));
      expect(files.numberKind(s), s).toBe(editor.numberKind(s));
      expect(files.cardNumbersIn(s), s).toEqual(editor.cardNumbersIn(s));
      expect(files.routingNumbersIn(s), s).toEqual(editor.routingNumbersIn(s));
    }
  });
});

describe("comparisonShown", () => {
  const before = "Note\nMy card 4000 0566 5566 5556\nend";
  const after = "Note\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\n4242 4242 4242 4242\nend";
  const diff = unifiedDiff(before, after);

  it("masks each added line in place and keeps every other line as written", () => {
    const shown = comparisonShown(diff);
    const rows = diff.split("\n"), shownRows = shown.split("\n");
    expect(shownRows).toHaveLength(rows.length);
    rows.forEach((row, i) => { expect(shownRows[i]?.length, row).toBe(row.length); });
    expect(shownRows.slice(0, 2)).toEqual(["--- checkpoint", "+++ current"]);
    expect(shownRows).toContain("+card: ••••.••••.••••.4242");
    expect(shownRows).toContain("+\"routing\": \"••••••021\"");
    expect(shownRows).toContain("+•••• •••• •••• 4242");
    // What the file held before the write (the person's own text) and the unchanged lines are as written.
    expect(shownRows).toContain("-My card 4000 0566 5566 5556");
    expect(shownRows).toContain(" Note");
    expect(shownRows).toContain(" end");
    expect(unmasked(shown)).toEqual([]);
    expect(diff).toContain("+card: 4242.4242.4242.4242");
  });

  it("leaves a comparison with no card or routing number, a date or a version, and a note as they are", () => {
    const plain = unifiedDiff("a\nb", "a\nDue 2026-12-10, version 1.2.3.4, call +44 20 7946 0958\nOrder 4242 4242 4242 4241");
    expect(comparisonShown(plain)).toBe(plain);
    expect(comparisonShown("Diff too large to display safely.")).toBe("Diff too large to display safely.");
    const cut = `${diff}\n… diff truncated`;
    expect(comparisonShown(cut).endsWith("\n… diff truncated")).toBe(true);
  });
});

it("draws the Checkpoints sheet's comparison and the restore dialog masked, and restores the checkpoint as written", async () => {
  const file = "pay.md";
  const mine = "Payment notes\nMy card 4000 0566 5566 5556\nend";
  const written = "Payment notes\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\nend";
  const { ctx, files: disk } = fakeCtx({ [file]: mine });
  // A write from outside the person's editing, through Files, as the Agent's writes go: Files keeps "Before write" first.
  const { checkpointId } = await worker["files.write.v1"]({ path: file, content: written }, ctx);
  if (!checkpointId) throw new Error("Files kept no checkpoint before the write");
  const { checkpoints } = await worker["files.checkpoint.list.v1"]({ path: file }, ctx);
  apiMocks.list.mockResolvedValue({ path: "", entries: [{ path: file, name: file, kind: "file", size: written.length, mtime: 1, hidden: false, blocked: false }] });
  apiMocks.read.mockResolvedValue({ preview: { kind: "text", content: written, size: written.length }, revision: contentHash(written) });
  apiMocks.checkpoints.mockResolvedValue({ checkpoints });
  apiMocks.diff.mockImplementation(async (id: string) => worker["files.checkpoint.diff.v1"]({ id }, ctx));
  apiMocks.restore.mockImplementation(async (id: string, review: unknown) => worker["files.checkpoint.restore.v1"]({ id, review: review as never }, ctx));

  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelector('[aria-label="More"]')).not.toBeNull());
  const openCheckpoints = await moreAction(host, "Open checkpoints");
  await act(async () => { openCheckpoints?.click(); });
  const card = await vi.waitFor(() => {
    const found = [...host.querySelectorAll<HTMLButtonElement>(".checkpoint-main")].find((b) => b.textContent?.includes("Before write"));
    if (!found) throw new Error("Missing the Before write checkpoint");
    return found;
  });
  await act(async () => { card.click(); });
  const sheet = () => host.querySelector('[aria-label="Checkpoint difference"] pre')?.textContent ?? "";
  await vi.waitFor(() => expect(sheet()).toContain("+card: ••••.••••.••••.4242"));
  const given = (await apiMocks.diff.mock.results.at(-1)?.value) as { diff: string; review: { path: string; currentHash: string | null } };
  expect(given.diff).toContain("+card: 4242.4242.4242.4242");
  expect(sheet()).toBe(comparisonShown(given.diff));
  expect(sheet()).toContain("+\"routing\": \"••••••021\"");
  expect(sheet()).toContain("-My card 4000 0566 5566 5556");
  expect(sheet()).toContain(" Payment notes");
  expect(unmasked(sheet())).toEqual([]);

  const restore = card.parentElement?.querySelector<HTMLButtonElement>("button:not(.checkpoint-main)");
  if (!restore) throw new Error("Missing the checkpoint's Restore");
  await act(async () => { restore.click(); });
  const dialog = () => host.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.textContent ?? "";
  await vi.waitFor(() => expect(dialog()).toContain("+card: ••••.••••.••••.4242"));
  expect(dialog()).toBe(comparisonShown(given.diff));
  expect(dialog()).toContain("-My card 4000 0566 5566 5556");
  expect(unmasked(dialog())).toEqual([]);

  const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Restore file");
  if (!confirm) throw new Error("Missing Restore file");
  await act(async () => { confirm.click(); });
  await vi.waitFor(() => expect(apiMocks.restore).toHaveBeenCalledTimes(1));
  // The review sent is the one Files gave, and the restore puts back the person's text as written.
  expect(apiMocks.restore.mock.calls[0]).toEqual([checkpointId, given.review]);
  await vi.waitFor(() => expect(disk.get(file)?.content).toBe(mine));
  expect(apiMocks.write).not.toHaveBeenCalled();
});

it("draws Compare with disk with the lines changed on disk masked, the opened text as written, and writes nothing", async () => {
  const file = "pay.md";
  const mine = "Payment notes\nMy card 4000 0566 5566 5556\nend";
  const { ctx, files: disk } = fakeCtx({ [file]: mine });
  apiMocks.list.mockResolvedValue({ path: "", entries: [{ path: file, name: file, kind: "file", size: mine.length, mtime: 1, hidden: false, blocked: false }] });
  apiMocks.read.mockImplementation(async (path: string) => worker["files.read.v1"]({ path }, ctx));
  apiMocks.write.mockImplementation(async (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx));
  apiMocks.checkpoints.mockResolvedValue({ checkpoints: [] });
  const press = async (label: string) => {
    const target = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    if (!target) throw new Error(`Missing ${label}`);
    await act(async () => { target.click(); });
  };

  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("My card 4000 0566 5566 5556"));
  await press("Edit");
  const area = host.querySelector<HTMLTextAreaElement>("textarea");
  if (!area) throw new Error("Missing the edit box");
  await act(async () => { area.value = `Pay with 4111 1111 1111 1111\n${mine}`; area.dispatchEvent(new Event("input", { bubbles: true })); });
  // A write from elsewhere lands while the person edits.
  const written = "Payment notes\nMy card 4000 0566 5566 5556\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\nend";
  disk.set(file, { content: written, kind: "file", mtime: 200 });
  await press("Save file");
  await vi.waitFor(() => expect(host.textContent).toContain("changed since you opened"));
  expect(disk.get(file)?.content).toBe(written);
  await press("Compare with disk");
  const comparison = () => host.querySelector('[aria-label="Disk comparison"]')?.textContent ?? "";
  await vi.waitFor(() => expect(comparison()).toContain("+card: ••••.••••.••••.4242"));
  expect(comparison()).toContain("+\"routing\": \"••••••021\"");
  expect(comparison()).toContain(" My card 4000 0566 5566 5556");
  expect(comparison()).not.toContain("4111");
  expect(unmasked(comparison())).toEqual([]);
  expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe(`Pay with 4111 1111 1111 1111\n${mine}`);
  expect(disk.get(file)?.content).toBe(written);
});
