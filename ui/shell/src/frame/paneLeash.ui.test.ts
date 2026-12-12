// @vitest-environment happy-dom
// The leash glyph in a pane header (TRUST-SPEC.md 6.12, row 9c): it shows the app's leash level and end only for a line the
// earned leash touched, and a press opens that line in the Trust ledger (Settings, Agent and access, `line`).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine } from "@mini/types";
import { api } from "../api/client";
import { apps, layout, titles } from "../state/store";
import { CORE } from "../state/layout";
import { stopPaneLeash } from "./PaneLeash";
import { PaneHeader } from "./Panes";

const DAY = 86_400_000;
const root = document.createElement("div");
document.body.appendChild(root);
const item = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as const;
let lines: TrustLine[] = [];
const widened = (o: Partial<TrustLine> = {}): TrustLine => ({
  id: "rule:r2", ref: { store: "rule", id: "r2" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 12 * DAY, revocable: "now", status: "active",
  leash: { level: 2, since: Date.now() - DAY, endsAt: Date.now() + 12 * DAY, uses: 3, rewinds: 0, forgiven: 0, cleanStreak: 3, max: 3, because: "You widened this." }, ...o,
});
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  apps.value = [{ id: item.appId, manifest: { name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane"] }], actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] } } as never];
});
afterEach(() => { act(() => render(null, root)); stopPaneLeash(); apps.value = []; titles.value = {}; vi.restoreAllMocks(); });

it("shows nothing when no line of the app was touched by the leash", async () => {
  lines = [widened({ leash: { level: 1, since: Date.now() - DAY, endsAt: null, uses: 0, rewinds: 0, forgiven: 0, cleanStreak: 0, max: 3 }, expiresAt: null })];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  expect(api.trust).toHaveBeenCalledWith({ includeBlocks: true });
  expect(root.querySelector(".pl-glyph")).toBeNull();
  expect(root.querySelector(".phead")!.textContent).toBe("Notes");
});

it("shows the level and end, and a press opens the line in the ledger", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  const glyph = root.querySelector<HTMLButtonElement>(".pl-glyph")!;
  expect(glyph).not.toBeNull();
  expect(glyph.dataset.level).toBe("2");
  expect(glyph.getAttribute("aria-label")).toMatch(/^Earned leash: Asks once per task\. Ends .+\. Open it in the Trust ledger$/);
  expect(glyph.querySelectorAll(".lp-beads i.on")).toHaveLength(2);
  expect(glyph.querySelector(".pl-end")!.textContent).toMatch(/^Ends /);
  act(() => glyph.click());
  const opened = layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");
  expect(opened?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r2" });
});

it("goes away when the line is struck and the lines are read again", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).not.toBeNull();
  lines = [widened({ status: "revoked" })];
  const { rulesTick } = await import("../state/store");
  act(() => { rulesTick.value++; });
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
});

it("is never shown on a core page or in the band's breadcrumb", async () => {
  lines = [widened()];
  act(() => render(h(PaneHeader, { item, band: true }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
  act(() => render(h(PaneHeader, { item: { id: "s1", appId: CORE, viewId: "settings", slot: "pane" } }), root));
  await flush();
  expect(root.querySelector(".pl-glyph")).toBeNull();
});
