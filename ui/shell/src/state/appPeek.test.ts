// @vitest-environment happy-dom
// What a peek card shows (state/appPeek.ts) and what counts as waiting (state/appWaits.ts).
import { afterEach, describe, expect, it } from "vitest";
import type { ShellApp } from "../api/client";
import { peekFirst, peekWidgets, quickOf, saysSomething } from "./appPeek";
import { appWords, groupWords, rowsCalling, waitsIn, waitsOf } from "./appWaits";
import type { SbEntry } from "./sidebarModel";
import { sidebarEntries } from "./sidebar";
import { apps, badges, islands } from "./store";

const app = (id: string, over: Record<string, unknown> = {}): ShellApp => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name: id.toUpperCase(), category: "other", capabilities: [], views: [{ id: "main", slots: ["pane"] }], ...over } }) as never;
const widget = (id: string, over = {}) => ({ id, title: id, action: `x.${id}.v1`, placements: ["sidebar"], ...over });
const NOW = 1_700_000_000_000;
afterEach(() => { apps.value = []; badges.value = {}; islands.value = {}; sidebarEntries.value = []; });

describe("the widget a card opens at", () => {
  it("takes the app's sidebar widgets, what needs the person first, and never a secret one", () => {
    const a = app("a", { widgets: [widget("runs"), widget("dash", { placements: ["dashboard"] }), widget("keys", { privacy: "secret" }), widget("needs-you"), widget("x"), widget("y")] });
    expect(peekWidgets(a).map((w) => w.widget)).toEqual(["needs-you", "runs", "x"]);
  });
  it("knows a widget with nothing to say", () => {
    expect(saysSomething({ kind: "list", items: [], empty: { text: "None" } })).toBe(false);
    expect(saysSomething({ kind: "empty" })).toBe(false);
    expect(saysSomething({ kind: "metric", value: 0 })).toBe(true);
    expect(saysSomething(null)).toBe(false);
  });
  it("opens at the person's choice, else at what matters now, else at the first that says something", () => {
    const none = { widget: "a", data: { kind: "list" as const, items: [] } }, list = { widget: "b", data: { kind: "list" as const, items: [{ title: "One" }] } };
    const late = { widget: "c", data: { kind: "list" as const, items: [{ title: "Rent", tint: "danger" as const }] } };
    expect(peekFirst([none, list], undefined, NOW)).toBe("b");
    expect(peekFirst([none, list, late], undefined, NOW)).toBe("c");
    expect(peekFirst([none, list, late], "b", NOW)).toBe("b");
    // A choice with nothing to say gives way.
    expect(peekFirst([none, list], "a", NOW)).toBe("b");
    expect(peekFirst([none], undefined, NOW)).toBe("a");
  });
});

describe("an app's quick actions", () => {
  const make = { id: "shell.sidebar", create: "New note" };
  const cmd = (id: string, title: string, mode: string, over = {}) => ({ id, title, mode, ...(mode === "open" ? { view: "main" } : { action: `n.${id}.v1` }), ...over });
  const actions = ["find", "jot", "off"].map((id) => ({ id: `n.${id}.v1`, title: id, sideEffect: id === "find" ? "none" : "write", input: { type: "object" } }));
  it("puts what can be done from here first, and offers only what the command bar would", () => {
    const a = app("n", { capabilities: [make], actions, launcher: { commands: [cmd("find", "Search notes", "screen"), cmd("open", "Ask your notes", "open"), cmd("jot", "Save a quick note", "run"), cmd("off", "Hidden thing", "run", { default: false })] } });
    // "New note" would open the app for what "Save a quick note" does from here.
    expect(quickOf(a).map((q) => q.label)).toEqual(["Save a quick note", "Ask your notes", "Search notes"]);
    expect(quickOf(a)[0]).toMatchObject({ do: "command", row: "launch:n/jot" });
  });
  it("has the app's New when no command does the same", () => {
    expect(quickOf(app("n", { capabilities: [make] })).map((q) => q.label)).toEqual(["New note"]);
    expect(quickOf(app("n", { capabilities: [make] }), { create: false })).toEqual([]);
  });
});

describe("what waits", () => {
  const row = (appId: string, id: string, over: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "chat", title: id, ...over }) as SbEntry;
  it("adds up counts, answers and rows with something new, and leaves work under way out", () => {
    apps.value = [app("mail"), app("agent"), app("files"), app("chat"), { ...app("off"), enabled: false } as ShellApp];
    badges.value = { mail: 3, off: 9 };
    islands.value = { agent: { appId: "agent", kind: "needs", text: "May I send it?", at: 1 }, files: { appId: "files", kind: "working", text: "Copying", at: 1 } };
    sidebarEntries.value = [row("chat", "Priya", { state: { unread: true } }), row("chat", "Sam")];
    expect(waitsOf("files")).toEqual({ needs: false, count: 0, fresh: false, working: true });
    const all = waitsIn(["files", "chat", "mail", "off", "gone", "agent"]);
    expect(all).toEqual({ needs: 1, count: 3, fresh: true, apps: ["agent", "mail", "chat"] });
    expect(groupWords(all)).toBe("1 needs you, 3 new");
    expect(groupWords(waitsIn(["files"]))).toBe("");
    expect(groupWords(waitsIn(["chat"]))).toBe("something new");
    expect(appWords(waitsOf("files"))).toBe("working");
    expect(rowsCalling("chat", 3).map((r) => r.e.title)).toEqual(["Priya"]);
  });
  it("does not take a page that opened behind for news, or name a private row", () => {
    apps.value = [app("web")];
    sidebarEntries.value = [row("web", "t1", { kind: "tab", state: { unread: true } }), row("web", "n1", { private: true, state: { unread: true } })];
    expect(waitsIn(["web"]).apps).toEqual(["web"]);
    expect(rowsCalling("web", 3)).toEqual([]);
  });
});
