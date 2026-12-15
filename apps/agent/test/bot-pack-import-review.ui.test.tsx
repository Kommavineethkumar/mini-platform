// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Controller } from "../src/ui/controller";
import { applyBotImport, previewBotImport, type BotImportResult } from "../src/ui/bots/actions";
import { PackImport } from "../src/ui/bots/Fleet";

const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

vi.mock("../src/ui/bots/actions", async (original) => ({
  ...await original<typeof import("../src/ui/bots/actions")>(),
  applyBotImport: vi.fn(), previewBotImport: vi.fn(),
}));
const preview = vi.mocked(previewBotImport);
const apply = vi.mocked(applyBotImport);
const c = {} as Controller;
const first = '{"schema":"mini.bot-pack/v2","bots":[{"title":"Writing notes"}]}';
const second = '{"schema":"mini.bot-pack/v2","bots":[{"title":"Meeting notes"}]}';
const plan = (title: string): Extract<BotImportResult, { ok: true }> => ({
  ok: true, conversations: [], starterStates: {}, warnings: [],
  plan: [{ botId: "fixture", slug: "notes", action: "update", title, addedScopes: [] }],
});
const done = { imported: 1, created: [], updated: ["fixture"], seeded: [], warnings: [] };
let root: HTMLDivElement;
beforeEach(() => { vi.resetAllMocks(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const area = () => need(root.querySelector<HTMLTextAreaElement>('[aria-label="Pack to import"]'), "pack textarea");
const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
const enter = (raw: string) => {
  area().value = raw;
  area().dispatchEvent(new Event("input", { bubbles: true }));
};
const mount = () => act(() => render(<PackImport c={c} />, root));

it.each([second, first])("never offers a plan from before the last edit, even if the same text was restored (%s)", async (current) => {
  let finish!: (result: BotImportResult) => void;
  preview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const fresh = plan("Current preview");
  preview.mockResolvedValueOnce(fresh);
  apply.mockResolvedValue(done);
  await mount();
  await act(() => enter(first));
  await act(async () => { need(button("Preview import"), "Preview import button").click(); });
  expect(preview).toHaveBeenCalledExactlyOnceWith(c, first);
  await act(() => { enter(second); if (current === first) enter(first); });
  await act(async () => { finish(plan("Obsolete preview")); });
  expect(area().value).toBe(current);
  expect(root.textContent).not.toContain("Obsolete preview");
  expect(button("Apply import (1)")).toBeUndefined();
  expect(apply).not.toHaveBeenCalled();
  await act(async () => { need(button("Preview import"), "Preview import button").click(); });
  expect(preview).toHaveBeenLastCalledWith(c, current);
  expect(root.textContent).toContain("Current preview");
  await act(async () => { need(button("Apply import (1)"), "Apply import button").click(); });
  expect(apply).toHaveBeenCalledExactlyOnceWith(c, fresh);
});

it("retires a visible review before an old Apply button can act in the same event tick", async () => {
  preview.mockResolvedValue(plan("Original preview"));
  apply.mockResolvedValue(done);
  await mount();
  await act(() => enter(first));
  await act(async () => { need(button("Preview import"), "Preview import button").click(); });
  const stale = need(button("Apply import (1)"), "Apply import button");
  expect(stale).toBeDefined();
  await act(() => { enter(second); stale.click(); });
  expect(apply).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain("Original preview");
  expect(area().value).toBe(second);
});

it("does not replace newer pasted text with a previously chosen file that opened late", async () => {
  let finish!: (raw: string) => void;
  const file = { size: first.length, text: () => new Promise<string>(resolve => { finish = resolve; }) };
  preview.mockResolvedValue(plan("File preview"));
  await mount();
  const picker = need(root.querySelector<HTMLInputElement>('input[type="file"]'), "file picker");
  Object.defineProperty(picker, "files", { value: [file] });
  await act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(() => enter(second));
  await act(async () => { finish(first); });
  expect(area().value).toBe(second);
  expect(preview).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});
