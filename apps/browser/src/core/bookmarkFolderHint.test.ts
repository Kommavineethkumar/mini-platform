import { expect, it } from "vitest";
import { suggestFolder } from "./bookmarkFolderHint";

const folders = [{ id: "t", name: "Travel" }, { id: "w", name: "Work" }, { id: "tj", name: "Travel Japan" }, { id: "x", name: "AI" }];

it("suggests the folder named in the title, preferring the closest match", () => {
  expect(suggestFolder("Ferry timetable – Travel tips", folders)?.id).toBe("t");
  expect(suggestFolder("Japan travel guide", folders)?.id).toBe("tj");
  expect(suggestFolder("Working hours", folders)).toBeUndefined();
  expect(suggestFolder("AI news", folders)).toBeUndefined();
  expect(suggestFolder("Anything", [])).toBeUndefined();
});
