// @vitest-environment happy-dom
// Flow SET-15: Auto rules on the focused app and the active workspace. The model validates and evaluates them, the editor's
// choices come from what the shell already holds, and the runtime looks again when the focused app or the workspace changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { ContextsTree } from "@mini/types";
import { BUILTIN_LOOKS, setAppearanceDepsForTests, type Look } from "./appearance";
import { AUTO_LS, OFF, autoPref, conditionLabel, evaluate, nextBoundary, parseRule, type AutoRule } from "./autoLook";
import { autoStatus, reevaluate, resetAutoLookForTests, startAutoLook } from "./autoLookRuntime";
import { autoTargets } from "./autoLookTargets";
import { contexts } from "./store";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

type Fields = Omit<Look, "id" | "name">;
const light: Fields = { theme: "light", accent: "blue", density: "comfortable", textSize: "default", motion: "system", tint: "clear" };
const reader: AutoRule = { id: "reader", name: "Docs on Reader", when: { kind: "app", app: "dev.mini.reader", label: "Reader" }, look: { theme: "light" } };
const eng: AutoRule = { id: "eng", when: { kind: "workspace", workspace: "ws_eng", label: "Acme › Engineering" }, look: { theme: "dark" } };
const now = new Date(2026, 10, 16, 12, 0);

describe("App and Workspace conditions, the model", () => {
  it("keeps valid rules and drops junk", () => {
    expect(parseRule(reader)).toEqual(reader);
    expect(parseRule(eng)).toEqual(eng);
    expect(parseRule({ ...reader, when: { kind: "app", app: "dev.mini.reader" } })).toEqual({ ...reader, when: { kind: "app", app: "dev.mini.reader" } });
    expect(parseRule({ ...reader, when: { kind: "app", app: "dev.mini.reader", label: "  " } })?.when).toEqual({ kind: "app", app: "dev.mini.reader" });
    for (const when of [
      { kind: "app" }, { kind: "app", app: "" }, { kind: "app", app: "../etc/passwd" }, { kind: "app", app: "https://x.example" }, { kind: "app", app: 3 },
      { kind: "app", app: "dev.mini.reader", label: "x".repeat(81) }, { kind: "app", app: "dev.mini.reader", label: 1 },
      { kind: "workspace" }, { kind: "workspace", workspace: "a b" }, { kind: "workspace", workspace: "x".repeat(129) },
    ]) expect(parseRule({ ...reader, when })).toBeNull();
  });
  it("holds only for the focused app or the active workspace it names", () => {
    expect(evaluate([reader, eng], { now, width: 1200, app: "dev.mini.reader", workspace: "ws_eng" })?.id).toBe("reader");
    expect(evaluate([reader, eng], { now, width: 1200, app: "dev.mini.notes", workspace: "ws_eng" })?.id).toBe("eng");
    expect(evaluate([reader, eng], { now, width: 1200, app: "dev.mini.notes", workspace: "personal" })).toBeNull();
    // Unknown (no focused pane, no workspace yet): never holds.
    expect(evaluate([reader, eng], { now, width: 1200 })).toBeNull();
    expect(evaluate([reader, eng], { now, width: 1200, app: "", workspace: "" })).toBeNull();
  });
  it("names the target in the list, and adds no clock boundary", () => {
    expect(conditionLabel(reader.when)).toBe("App: Reader");
    expect(conditionLabel({ kind: "app", app: "dev.mini.reader" })).toBe("App: reader");
    expect(conditionLabel(eng.when)).toBe("Workspace: Acme › Engineering");
    expect(nextBoundary([reader, eng], now)).toBeNull();
  });
});

describe("the editor's choices", () => {
  const tree: ContextsTree = {
    local: [{ id: "personal", name: "Personal" }],
    accounts: [{ id: "a1", portalUrl: "https://portal.example", user: { id: "u", email: "u@example.com", name: "U" }, orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [{ id: "ws_eng", name: "Engineering", role: "member", projects: [] }, { id: "personal", name: "Dup", role: "member", projects: [] }] }] }],
    active: { workspace: "ws_eng", account: "a1", org: "o1" },
  };
  it("lists apps by name and workspaces with their organisation, once each", () => {
    const t = autoTargets([{ id: "dev.mini.terminal", name: "Terminal" }, { id: "dev.mini.reader", name: "Reader" }, { id: "dev.mini.reader", name: "Reader" }], tree);
    expect(t.apps).toEqual([{ id: "dev.mini.reader", name: "Reader" }, { id: "dev.mini.terminal", name: "Terminal" }]);
    expect(t.workspaces).toEqual([{ id: "personal", name: "Personal" }, { id: "ws_eng", name: "Acme › Engineering" }]);
    expect(t.activeWorkspace).toBe("ws_eng");
  });
  it("copes with no tree yet", () => {
    expect(autoTargets([], null)).toEqual({ apps: [], workspaces: [] });
  });
});

describe("the runtime follows the focused app and the workspace", () => {
  let current = signal<Fields>(light);
  const apply = vi.fn((f: Fields) => { current.value = f; });
  const looks = signal<readonly Look[]>(BUILTIN_LOOKS);
  const app = signal<string | undefined>(undefined);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    setAppearanceDepsForTests({ save: async () => ({}) });
    resetAutoLookForTests();
    localStorage.removeItem(AUTO_LS);
    current = signal<Fields>(light);
    apply.mockClear();
    app.value = undefined;
    contexts.value = { local: [{ id: "personal", name: "Personal" }, { id: "ws_eng", name: "Engineering" }], accounts: [], active: { workspace: "personal" } };
  });
  afterEach(() => { resetAutoLookForTests(); autoPref.value = OFF; contexts.value = null; vi.useRealTimers(); });

  it("applies an App rule while that app is focused and puts the Look back after", () => {
    autoPref.value = { enabled: true, rules: [{ ...reader, look: { theme: "dark" } }] };
    startAutoLook({ now: () => new Date(), width: () => 1200, displays: () => undefined, app: () => app.peek(), current, looks, apply, win: null });
    expect(apply).not.toHaveBeenCalled();
    // The runtime's own effect follows the store's focused pane; here the test's signal stands in for it.
    app.value = "dev.mini.reader";
    reevaluate();
    expect(current.value.theme).toBe("dark");
    expect(autoStatus.value.rule?.id).toBe("reader");
    app.value = "dev.mini.notes";
    reevaluate();
    expect(current.value).toEqual(light);
    expect(autoStatus.value.rule).toBeNull();
  });

  it("applies a Workspace rule when the active workspace changes, with no reload", () => {
    autoPref.value = { enabled: true, rules: [eng] };
    startAutoLook({ now: () => new Date(), width: () => 1200, displays: () => undefined, current, looks, apply, win: null });
    expect(apply).not.toHaveBeenCalled();
    contexts.value = { ...must(contexts.peek(), "contexts"), active: { workspace: "ws_eng" } };
    expect(current.value.theme).toBe("dark");
    contexts.value = { ...must(contexts.peek(), "contexts"), active: { workspace: "personal" } };
    expect(current.value).toEqual(light);
  });
});
