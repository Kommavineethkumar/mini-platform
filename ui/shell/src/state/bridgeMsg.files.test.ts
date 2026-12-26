// `files.into`, `files.carry` and `files.offer` (CONTRACT § 5, "Files dropped on a view"): what is malformed is dropped whole.
import { expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {} as Window;
const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" } as never, win, "http://127.0.0.1:7410");
const FILE = { path: "Reports/Budget.xlsx", name: "Budget.xlsx", kind: "file" };

it("files.into: one of Mini's own words with what it takes, or null", () => {
  expect(ok({ mini: 1, type: "files.into", into: "note", label: "Pay here" })).toEqual({ type: "files.into", into: "note", accept: ["picture", "file"] });
  expect(ok({ mini: 1, type: "files.into", into: "here", accept: [".CSV"] })).toEqual({ type: "files.into", into: "here", accept: [".csv"] });
  expect(ok({ mini: 1, type: "files.into", into: null, accept: ["file"] })).toEqual({ type: "files.into", into: null });
  for (const bad of [{ into: "Add this" }, {}, { into: "note", accept: ["anything"] }, { into: "note", accept: null }]) expect(ok({ mini: 1, type: "files.into", ...bad })).toBeNull();
});
it("files.carry: files inside the workspace, or null when they were let go", () => {
  expect(ok({ mini: 1, type: "files.carry", files: [{ ...FILE, text: "secret" }] })).toEqual({ type: "files.carry", files: [FILE] });
  expect(ok({ mini: 1, type: "files.carry", files: null })).toEqual({ type: "files.carry", files: null });
  for (const files of [undefined, [], [{ ...FILE, path: "/etc/Budget.xlsx" }], [{ ...FILE, path: "../Budget.xlsx" }], [{ ...FILE, name: "Other.xlsx" }], [{ ...FILE, kind: "picture" }], [FILE, {}], Array(21).fill(FILE)]) expect(ok({ mini: 1, type: "files.carry", files }), JSON.stringify(files)).toBeNull();
});
it("files.offer: needs an id, files, and a real point when there is one", () => {
  expect(ok({ mini: 1, type: "files.offer", id: "r1", files: [FILE], at: { x: 4, y: 5, z: 6 } })).toEqual({ type: "files.offer", id: "r1", files: [FILE], at: { x: 4, y: 5 } });
  expect(ok({ mini: 1, type: "files.offer", id: "r1", files: [FILE] })).toEqual({ type: "files.offer", id: "r1", files: [FILE] });
  for (const bad of [{ files: [FILE] }, { id: "r1", files: null }, { id: "r1", files: [FILE], at: { x: "4", y: 5 } }, { id: "r1", files: [FILE], at: null }]) expect(ok({ mini: 1, type: "files.offer", ...bad })).toBeNull();
});
