import { expect, it } from "vitest";
import { fileIcon } from "../src/core";
import { numberColumns } from "../src/csvLook";

it("draws a file by its kind, as the Editor does", () => {
  const icon = (name: string) => fileIcon({ kind: "file", name });
  expect(["app.ts", "plan.json", "notes.md", "budget.csv", "out.log", "a.jpg", "a.zip", "song.mp3", "film.mp4", "data.bin"].map(icon))
    .toEqual(["code", "code", "doc", "doc", "doc", "image", "box", "speaker", "play", "file"]);
  expect(fileIcon({ kind: "dir", name: "src.ts" })).toBe("folder");
});

it("lines figures up only where a whole column is numbers", () => {
  expect([...numberColumns([["Item", "Price", "When", "Code"], ["Seeds", "$1,200.50", "2026-05-12", "A1"], ["Pots", "", "2026-05-13", "12"], ["Tax", "(4.00)", "2026-05-14", "13"]])]).toEqual([1]);
  expect(numberColumns([["Only a heading"]]).size).toBe(0);
});
