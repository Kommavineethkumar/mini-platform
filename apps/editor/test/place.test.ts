// Pins as places in the Editor (place.ts): a spot is a line and column plus a few words around it, found again after edits;
// the sidebar rows carry the same place action ids as Notes and never the spot.
import { describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { MAX_FORKS, MAX_PINS, isSpot, pinnable, placeActions, placeStateOf, placesKey, readPlaces, resolveSpot, sidebarEntries, spotAt, spotNote, withFork, withPin, withoutFork, withoutPin, withoutSpot, type Places } from "../src/place";
import { SESSION_PREFIX, sessionKey } from "../src/session";
import worker from "../src/worker";

const CODE = [
  "import { a } from './a';",
  "",
  "export function total(items: number[]) {",
  "  let sum = 0;",
  "  for (const n of items) sum += n;",
  "  return sum;",
  "}",
  "",
].join("\n");
const at = (text: string, needle: string) => text.indexOf(needle);

describe("a file's spot", () => {
  it("keeps the line, column and a few words around the caret", () => {
    const s = spotAt(CODE, at(CODE, "sum += n"), undefined, 5);
    expect(s).toMatchObject({ v: 1, line: 5, column: 26, sel: 0, at: 5 });
    expect(s.after.startsWith("sum += n;")).toBe(true);
    expect(s.before.endsWith("for (const n of items) ")).toBe(true);
    expect(s.before.length).toBeLessThanOrEqual(32);
    expect(s.after.length).toBeLessThanOrEqual(48);
    expect(isSpot(s)).toBe(true);
    expect(isSpot({ ...s, before: "x".repeat(33) })).toBe(false);
    expect(isSpot({ ...s, line: 0 })).toBe(false);
  });

  it("is found again after lines are added above it, with the selection back", () => {
    const from = at(CODE, "sum += n");
    const s = spotAt(CODE, from, from + "sum += n".length);
    const edited = `// header\n// more header\n${CODE.replace("let sum = 0;", "let sum = 0; // start")}`;
    const r = resolveSpot(edited, s);
    expect(r.found).toBe("exact");
    expect(r.pos).toBe(at(edited, "sum += n"));
    expect(edited.slice(r.pos, r.end)).toBe("sum += n");
    expect(spotNote(r)).toBe("");
  });

  it("picks the copy of the words nearest the kept line", () => {
    const twice = `${CODE}\n// copy\n${CODE}`;
    const second = twice.indexOf("return sum;", twice.indexOf("// copy"));
    const s = spotAt(twice, second);
    expect(resolveSpot(twice, s).pos).toBe(second);
    expect(resolveSpot(`x\n${twice}`, s).pos).toBe(second + 2);
  });

  it("goes after the words before it when the words after it changed", () => {
    const s = spotAt(CODE, at(CODE, "return sum;"));
    const edited = CODE.replace("return sum;", "return Math.round(sum);");
    const r = resolveSpot(edited, s);
    expect(r.found).toBe("near");
    expect(edited.slice(r.pos).startsWith("return Math.round")).toBe(true);
  });

  it("has moved when its words are gone, and the file opens at the top", () => {
    const s = spotAt(CODE, at(CODE, "sum += n"));
    const r = resolveSpot("completely different\ncontent here\n", s);
    expect(r).toEqual({ pos: 0, end: 0, found: "moved" });
    expect(spotNote(r)).toBe("Your spot here moved, so the file opens at the top.");
    expect(placeStateOf("completely different\n", s)).toBe("moved");
    expect(placeStateOf(CODE.replace(/\n/g, "\r\n"), s)).toBe("kept");
    expect(placeStateOf(null, s)).toBe("kept");
    expect(placeStateOf("anything", { nope: 1 })).toBeNull();
  });

  it("kept at the very top stays at the top; white space alone falls back to its line", () => {
    expect(resolveSpot("new text", spotAt("", 0))).toMatchObject({ pos: 0, found: "exact" });
    const blank = `a\n${"\n".repeat(60)}b\n`;
    const s = spotAt(blank, 40);
    expect(resolveSpot(blank, s)).toMatchObject({ pos: 40, found: "near" });
    expect(resolveSpot("a\nb\n", s).found).toBe("moved");
  });
});

describe("the kept places", () => {
  const spot = spotAt(CODE, 10, 10, 1);
  it("pins, keeps a spot, forgets it and unpins; a pin keeps its spot when pinned again without one", () => {
    let p: Places = { v: 1, pins: [] };
    p = withPin(p, "src/a.ts", spot, 100);
    expect(p.pins).toEqual([{ path: "src/a.ts", at: 100, spot }]);
    p = withPin(p, "src/a.ts", null, 200);
    expect(p.pins).toEqual([{ path: "src/a.ts", at: 100, spot }]);
    p = withoutSpot(p, "src/a.ts");
    expect(p.pins).toEqual([{ path: "src/a.ts", at: 100 }]);
    expect(withoutPin(p, "src/a.ts").pins).toEqual([]);
    expect(withPin(p, "draft:1", spot).pins).toHaveLength(1);
  });

  it("reads back only what this version wrote, at most MAX_PINS", () => {
    expect(readPlaces(null)).toEqual({ v: 1, pins: [] });
    expect(readPlaces({ v: 2, pins: [] })).toEqual({ v: 1, pins: [] });
    const r = readPlaces({ v: 1, pins: [{ path: "a.ts", at: 1, spot: { bad: true } }, { path: "a.ts", at: 2 }, { path: 5, at: 1 }, { path: "b.ts", at: 3, spot }] });
    expect(r.pins).toEqual([{ path: "a.ts", at: 1 }, { path: "b.ts", at: 3, spot }]);
    const many = readPlaces({ v: 1, pins: Array.from({ length: MAX_PINS + 5 }, (_, i) => ({ path: `f${i}.ts`, at: i })) });
    expect(many.pins).toHaveLength(MAX_PINS);
    expect(many.pins[0]?.path).toBe("f5.ts");
  });

  it("pins only paths the sidebar can take as an id", () => {
    expect(pinnable("src/a.ts")).toBe(true);
    expect(pinnable("draft:abc")).toBe(false);
    expect(pinnable(`${"d/".repeat(100)}x.ts`)).toBe(false);
    expect(pinnable("a\u0007.ts")).toBe(false);
    expect(pinnable(" a.ts")).toBe(false);
  });

  it("are kept under their own key, never the open-tabs session the worker's action reads", async () => {
    expect(placesKey("ws-a").startsWith(SESSION_PREFIX)).toBe(false);
    expect(placesKey("ws-a")).not.toBe(sessionKey("ws-a"));
    const keys: string[] = [];
    const ctx = { context: { workspace: "ws-a" }, log: () => {}, cap: vi.fn(async (_cap: string, _op: string, args: { key: string }) => { keys.push(args.key); return { value: undefined }; }) } as unknown as WorkerCtx;
    await worker["editor.files.recent.v1"](undefined, ctx);
    expect(keys).toEqual([sessionKey("ws-a")]);
  });
});

describe("the sidebar rows", () => {
  const places: Places = { v: 1, pins: [
    { path: "src/index.ts", at: 1, spot: spotAt(CODE, at(CODE, "sum += n")) },
    { path: "lib/index.ts", at: 2 },
    { path: "README.md", at: 3, spot: spotAt(CODE, 0) },
    { path: "gone.ts", at: 4 },
  ] };
  const status = { "src/index.ts": "kept", "lib/index.ts": null, "README.md": "moved", "gone.ts": "missing" } as const;
  const rows = sidebarEntries(places, (p) => status[p.path as keyof typeof status]);

  it("lists the newest pin first, as items with the place actions Notes uses", () => {
    expect(rows.map((r) => r.id)).toEqual(["gone.ts", "README.md", "lib/index.ts", "src/index.ts"]);
    expect(rows.every((r) => r.kind === "item")).toBe(true);
    expect(rows.find((r) => r.id === "src/index.ts")?.actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace"]);
    expect(rows.find((r) => r.id === "README.md")?.actions.map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
    expect(rows.find((r) => r.id === "gone.ts")?.actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
    expect(placeActions("kept")[0]).toEqual({ id: "place", label: "Back to where you were" });
  });

  it("names the folder, says when the spot moved or the file is gone, and tells two files of one name apart", () => {
    expect(rows.find((r) => r.id === "README.md")).toMatchObject({ title: "README.md", subtitle: "Your spot here moved · Workspace folder" });
    expect(rows.find((r) => r.id === "gone.ts")).toMatchObject({ subtitle: "Not in the folder now · Workspace folder" });
    expect(rows.find((r) => r.id === "src/index.ts")).toMatchObject({ title: "index.ts · src", subtitle: "src" });
    expect(rows.find((r) => r.id === "lib/index.ts")).toMatchObject({ title: "index.ts · lib" });
  });

  it("never carries the spot", () => {
    const json = JSON.stringify(rows);
    expect(json).not.toContain("sum += n");
    expect(json).not.toMatch(/"(line|column|before|after|sel|spot)":/);
  });
});

describe("Kin: a copy Passing paper made is forked from the file it was copied from", () => {
  const base: Places = { v: 1, pins: [{ path: "src/notes.md", at: 1 }, { path: "src/notes copy.md", at: 2 }] };
  const forked = withFork(base, "src/notes copy.md", "src/notes.md", 5);

  it("is kept with the places, through pins, unpins and spots, and read back defensively", () => {
    expect(forked.forks).toEqual([{ path: "src/notes copy.md", from: "src/notes.md", at: 5 }]);
    expect(withPin(forked, "b.ts", null).forks).toEqual(forked.forks);
    expect(withoutPin(forked, "src/notes.md").forks).toEqual(forked.forks);
    expect(withoutSpot(forked, "src/notes.md").forks).toEqual(forked.forks);
    expect(readPlaces(JSON.parse(JSON.stringify(forked)))).toEqual(forked);
    // Never a file copied from itself, a path a row can't carry, or a malformed record; the newest per copy.
    expect(withFork(base, "a.md", "a.md")).toBe(base);
    expect(withFork(base, "draft:1", "a.md")).toBe(base);
    expect(readPlaces({ v: 1, pins: [], forks: [{ path: "a.md", from: "a.md", at: 1 }, { path: "b.md", at: 1 }, "x", { path: "c.md", from: "a.md", at: 1 }, { path: "c.md", from: "b.md", at: 2 }] }).forks).toEqual([{ path: "c.md", from: "b.md", at: 2 }]);
    let many = base;
    for (let i = 0; i < MAX_FORKS + 5; i++) many = withFork(many, `c${i}.md`, "src/notes.md", i);
    expect(many.forks).toHaveLength(MAX_FORKS);
    expect(many.forks?.[0]?.path).toBe("c5.md");
    expect(withoutFork(forked, "src/notes copy.md")).toEqual(base);
  });

  it("publishes forked on the copy's row first, only while both are pinned and in the folder, and the host keeps it", async () => {
    const { checkEntryKin } = await import("@mini/types");
    const opened = (path: string) => (path === "src/notes copy.md" ? [{ rel: "opened" as const, id: "c1", appId: "dev.mini.agent" }] : undefined);
    const rows = sidebarEntries(forked, () => null, opened);
    const copy = rows.find((r) => r.id === "src/notes copy.md");
    expect(copy?.from).toEqual([{ rel: "forked", id: "src/notes.md" }, { rel: "opened", id: "c1", appId: "dev.mini.agent" }]);
    expect(checkEntryKin(copy)).toEqual({ ok: true, from: copy?.from });
    expect(rows.find((r) => r.id === "src/notes.md")).not.toHaveProperty("from");
    // The original deleted (or moved away), or unpinned: no row to name, so no link.
    const missing = (gone: string) => (p: { path: string }) => (p.path === gone ? ("missing" as const) : null);
    expect(sidebarEntries(forked, missing("src/notes.md")).find((r) => r.id === "src/notes copy.md")).not.toHaveProperty("from");
    expect(sidebarEntries(withoutPin(forked, "src/notes.md")).find((r) => r.id === "src/notes copy.md")).not.toHaveProperty("from");
    // The copy itself deleted names nothing either; an unpinned copy has no row.
    expect(sidebarEntries(forked, missing("src/notes copy.md")).find((r) => r.id === "src/notes copy.md")).not.toHaveProperty("from");
    expect(sidebarEntries(withoutPin(forked, "src/notes copy.md")).map((r) => r.id)).toEqual(["src/notes.md"]);
  });
});
