import { expect, test } from "vitest";
import { fileIcon } from "../src/fileIcon";

test("a file's icon says what kind it is", () => {
  expect(["app.ts", "Tool.PY", "package.json"].map(fileIcon)).toEqual(["code", "code", "code"]);
  expect(["README.md", "notes.txt"].map(fileIcon)).toEqual(["doc", "doc"]);
  expect(fileIcon("logo.png")).toBe("image");
  expect(["Makefile", ".env", "data.xyz"].map(fileIcon)).toEqual(["code", "code", "file"]);
});
