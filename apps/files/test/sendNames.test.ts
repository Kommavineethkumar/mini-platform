import { describe, expect, it } from "vitest";
import { namesRequest } from "../src/pick/sendNames";

const f = (path: string, kind = "file") => ({ path, kind });
describe("the picked names, sent on", () => {
  it("are a list of names, with the way back to their folder and nothing of where that is", () => {
    expect(namesRequest([f("Trips/2027/tickets.pdf"), f("Trips/2027/photos", "dir"), f("Trips/2027/old/map.png")], "Trips/2027")?.data).toEqual({
      text: "- tickets.pdf\n- photos (folder)\n- old/map.png", title: "3 items in 2027", back: { view: "main", params: { folder: "Trips/2027" } },
    });
  });
  it("say what they are, and one is called by its name", () => {
    expect(namesRequest([f("a.md"), f("b.md")], "")?.data.title).toBe("2 files");
    expect(namesRequest([f("x", "dir"), f("y", "dir")], "")?.data.title).toBe("2 folders");
    expect(namesRequest([f("in/a.md")], "in")?.data).toMatchObject({ title: "a.md", text: "- a.md" });
    // A search finds things outside the open folder: where they are is said from the workspace folder.
    expect(namesRequest([f("in/a.md"), f("other/b.md")], "in")?.data.text).toBe("- a.md\n- other/b.md");
    expect(namesRequest([], "in")).toBeNull();
  });
});
