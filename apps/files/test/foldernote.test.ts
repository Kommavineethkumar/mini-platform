import { expect, it } from "vitest";
import { elsewhere, findNote, nameTaken, noteText } from "../src/foldernote/note";

const file = (name: string, more = {}) => ({ path: `Work/${name}`, name, kind: "file", size: 1, ...more });

it("finds the folder's note by its usual names, whatever their case", () => {
  expect(findNote([file("notes.md"), file("index.md"), file("ReadMe.md")])?.name).toBe("ReadMe.md");
  expect(findNote([file("notes.md"), file("README.txt")])?.name).toBe("README.txt");
  expect(findNote([file("README.md", { kind: "dir" }), file("readme.html")])).toBeUndefined();
  expect(findNote([file("README.md", { blocked: true })])).toBeUndefined();
  expect(nameTaken([file("Readme.MD", { kind: "dir" })])).toBe(true);
});
it("a new note starts with the folder's name", () => {
  expect(noteText("Work/Client visits")).toBe("# Client visits\n\n");
  expect(noteText("a/snake_case*")).toBe("# snake\\_case\\*\n\n");
  expect(noteText("")).toBe("# About this workspace\n\n");
});
it("knows a file of another folder", () => { expect(elsewhere("a/b.md", "a")).toBe(false); expect(elsewhere("b.md", "")).toBe(false); expect(elsewhere("a/b.md", "")).toBe(true); });
