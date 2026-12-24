// Files dropped on a view (`mini.files`, CONTRACT § 5 "Files dropped on a view").
import { describe, expect, it } from "vitest";
import { ACCEPT_FILES, FILES_MAX, acceptsFiles, carriedPath, parseAccept, parseCarriedFile, parseCarriedFiles, parseFilesInto, parseFilesTaken, watchFileDrag, type CarriedFile } from "../src/fileDrop";
import { readyMini, tick } from "./harness";

const BUDGET: CarriedFile = { path: "Reports/Budget.xlsx", name: "Budget.xlsx", kind: "file" };
const PHOTO: CarriedFile = { path: "Trip/sea.JPG", name: "sea.JPG", kind: "picture" };

describe("the checks (shared with the shell)", () => {
  it("keeps only a place inside the workspace", () => {
    for (const ok of ["a.txt", "Reports/Q3 (final).pdf", "ರಾಜ್ಯ/వి\u200cజ.md", "Note: b.txt", "Makefile"]) expect(carriedPath(ok), ok).toBe(ok);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's literal placeholder is what is refused
    const bad = ["", "/etc/passwd", "~/x", "C:/x", "a\\b", "../x", "a/../b", "a/./b", "a//b", "a/", "a\nb", "gpj.\u202eexe", "a\u200bb", "file:///etc/passwd", "${workspace}/a", "x".repeat(1001), 3, null, undefined];
    for (const path of bad) expect(carriedPath(path), String(path)).toBeNull();
  });
  it("refuses a name or a kind that does not fit the path, and leaves out anything else", () => {
    expect(parseCarriedFile({ ...BUDGET, size: 4, text: "secret" })).toEqual(BUDGET);
    for (const wrong of [{ name: "Holiday.xlsx" }, { kind: "picture" }, { kind: "link" }, { path: "/Reports/Budget.xlsx" }]) expect(parseCarriedFile({ ...BUDGET, ...wrong })).toBeNull();
    expect(parseCarriedFile({ ...PHOTO, kind: "file" })).toBeNull();
    expect(parseCarriedFile({ path: "Trip.png", name: "Trip.png", kind: "folder" })).toEqual({ path: "Trip.png", name: "Trip.png", kind: "folder" });
  });
  it("is all of them or none, each once", () => {
    expect(parseCarriedFiles([BUDGET, PHOTO, BUDGET])).toEqual([BUDGET, PHOTO]);
    for (const bad of [[], [BUDGET, { ...PHOTO, path: "../sea.JPG" }], Array(FILES_MAX + 1).fill(BUDGET), "x", null]) expect(parseCarriedFiles(bad)).toBeNull();
    expect(parseFilesTaken({ files: [BUDGET], at: { x: 1, y: 2, z: 3 }, more: 1 })).toEqual({ files: [BUDGET], at: { x: 1, y: 2 } });
    expect(parseFilesTaken({ files: [BUDGET], at: { x: 1, y: Number.NaN } })).toEqual({ files: [BUDGET] });
  });
  it("reads an accept list, and takes a drop only when all of it is taken", () => {
    expect(parseAccept(undefined)).toEqual(ACCEPT_FILES);
    expect(parseAccept(["Picture", ".CSV", ".csv"])).toEqual(["picture", ".csv"]);
    for (const bad of [null, [], ["anything"], ["*"], [4], "picture", Array(61).fill("file")]) expect(parseAccept(bad)).toBeNull();
    expect(acceptsFiles(ACCEPT_FILES, [BUDGET, PHOTO])).toBe(true);
    expect(acceptsFiles(["picture"], [BUDGET, PHOTO])).toBe(false);
    expect(acceptsFiles([".xlsx"], [BUDGET])).toBe(true);
    expect(acceptsFiles([".xlsx"], [{ path: "a.xlsx", name: "a.xlsx", kind: "folder" }])).toBe(false);
    expect(acceptsFiles(ACCEPT_FILES, [])).toBe(false);
    expect(["note", "here", "pay", null].map(parseFilesInto)).toEqual(["note", "here", null, null]);
  });
});

describe("mini.files over the bridge", () => {
  it("says what the view takes while it does, and nothing after; the last call counts", async () => {
    const { mini, shell } = await readyMini();
    const first = mini.files.take({ says: "board", accept: ["picture"], onFiles: () => ({ ok: true }) });
    const second = mini.files.take({ says: "note", onFiles: () => ({ ok: true }) });
    first();
    second();
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "files.into").map((m) => [m.into, m.accept])).toEqual([["board", ["picture"]], ["note", ["picture", "file"]], [null, undefined]]);
  });
  it("gives the app checked files and answers with its words; nothing is given once it stopped", async () => {
    const { mini, shell } = await readyMini();
    const got: unknown[] = [];
    const stop = mini.files.take({ says: "note", onFiles: (taken) => { got.push(taken); return got.length > 1 ? { ok: false, reason: "This note is view only." } : { ok: true }; } });
    const send = (id: string, args: unknown) => shell.send({ type: "command", name: "files.take", id, args });
    send("f1", { files: [{ ...BUDGET, text: "x" }], at: { x: 1, y: 2 } });
    send("f2", { files: [PHOTO] });
    send("f3", { files: [{ ...PHOTO, path: "/etc/sea.JPG" }] });
    await tick(20);
    stop();
    send("f4", { files: [PHOTO] });
    await tick(20);
    const answer = (id: string) => shell.fromApp.find((m) => m.type === "commandResult" && m.re === id)?.output;
    expect(got).toEqual([{ files: [BUDGET], at: { x: 1, y: 2 } }, { files: [PHOTO] }]);
    expect(["f1", "f2", "f3", "f4"].map(answer)).toEqual([{ ok: true }, { ok: false, reason: "This note is view only." }, { ok: false, reason: "" }, { ok: false, reason: "" }]);
  });
  it("posts a drag that passes the checks, and its end", async () => {
    const { mini, shell } = await readyMini();
    mini.files.carry([BUDGET]);
    mini.files.carry([{ ...BUDGET, path: "../Budget.xlsx" }]);
    mini.files.carry(null);
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "files.carry").map((m) => m.files)).toEqual([[BUDGET], null]);
  });
  it("the lab is off until the shell says so", () => {
    let hear: ((c: { name: string; args?: unknown }) => void) | undefined;
    const lab = watchFileDrag({ on: (_n, fn) => { hear = fn; } }), told: boolean[] = [];
    const stop = lab.follow((on) => told.push(on));
    expect(lab.on()).toBe(false);
    hear?.({ name: "labs.other", args: { on: true } });
    hear?.({ name: "labs.filedrag", args: { on: true } });
    hear?.({ name: "labs.filedrag", args: { on: "yes" } });
    stop();
    hear?.({ name: "labs.filedrag", args: { on: true } });
    expect(told).toEqual([true, false]);
    expect(lab.on()).toBe(true);
  });
});
