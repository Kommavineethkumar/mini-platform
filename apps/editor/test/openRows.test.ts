// The files open in the Editor as rows in Mini's sidebar (openRows.ts), beside the pinned ones.
import { describe, expect, it } from "vitest";
import { CLOSE_FILE, fileRows, type OpenFile } from "../src/openRows";
import type { FileEntry } from "../src/place";

const open = (path: string, dirty = false): OpenFile => ({ path, name: path.split("/").at(-1)!, dirty });
const pin = (id: string): FileEntry => ({ id, kind: "item", title: id, subtitle: "Workspace folder", lastActiveAt: 1, actions: [{ id: "unpin", label: "Unpin" }] });

describe("the open files' rows", () => {
  it("come after the pinned ones, in the order of the tabs, with the one in front marked as this view's", () => {
    const rows = fileRows([pin("README.md")], [open("src/a.ts"), open("b.ts")], "b.ts", "v1");
    expect(rows.map((r) => [r.id, r.title, r.subtitle, !!r.state?.active, r.ownerInstance])).toEqual([
      ["README.md", "README.md", "Workspace folder", false, undefined],
      ["src/a.ts", "a.ts", "src", false, undefined],
      ["b.ts", "b.ts", "Workspace folder", true, "v1"],
    ]);
    expect(rows[1]?.actions.map((a) => a.id)).toEqual([CLOSE_FILE]);
  });
  it("show a file that is open and pinned once, with both menus", () => {
    const rows = fileRows([pin("a.ts")], [open("a.ts")], "a.ts", "v1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: { active: true }, ownerInstance: "v1" });
    expect(rows[0]?.actions.map((a) => a.id)).toEqual(["unpin", CLOSE_FILE]);
  });
  it("leave a pinned file that is not open exactly as it was", () => {
    const p = pin("a.ts");
    expect(fileRows([p], [], null, "v1")).toEqual([p]);
  });
  it("tell two files of one name apart, say what is not saved, and leave out a draft with no file yet", () => {
    const rows = fileRows([], [open("x/index.ts"), open("y/index.ts", true), open("draft:1")], null, "");
    expect(rows.map((r) => [r.title, r.subtitle])).toEqual([["index.ts · x", "x"], ["index.ts · y", "Not saved yet"]]);
  });
});
