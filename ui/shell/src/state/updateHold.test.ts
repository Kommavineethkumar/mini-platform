import { describe, expect, it } from "vitest";
import { buildOf, mustSaveFirst, type PaneBuild } from "./updateHold";
import { notUpdatedLine, updatedLine } from "./updatesModel";
import { rolledBackLine } from "./probation";

const at = (id: string, build: string) => ({ id, build });
const pane = (over: Partial<PaneBuild>): PaneBuild => ({ shown: at("notes", "1.0.0~a"), next: at("notes", "1.1.0~b"), held: false, ...over });

describe("an open pane whose app gets a new version", () => {
  it("saves first, once for each build", () => {
    expect(mustSaveFirst(pane({}))).toBe(true);
    expect(mustSaveFirst(pane({ savedFor: "1.1.0~b" }))).toBe(false);
    expect(mustSaveFirst(pane({ savedFor: "1.1.0~b", next: at("notes", "1.2.0~c") }))).toBe(true);
  });
  it("counts a rebuild at the same version number", () => {
    expect(buildOf({ version: "1.0.0", sha256: "a" })).not.toBe(buildOf({ version: "1.0.0", sha256: "b" }));
  });
  it("leaves alone a first pane, another app, the same build and a pane something else holds", () => {
    expect(mustSaveFirst(pane({ shown: undefined }))).toBe(false);
    expect(mustSaveFirst(pane({ next: at("files", "1.1.0~b") }))).toBe(false);
    expect(mustSaveFirst(pane({ next: at("notes", "1.0.0~a") }))).toBe(false);
    expect(mustSaveFirst(pane({ held: true }))).toBe(false);
  });
});

describe("what the person reads", () => {
  it("names the version and one line of what is new", () => {
    expect(updatedLine("Notes", "1.1.0", "## \n\n- Faster search\n- More")).toBe("Notes is now 1.1.0: Faster search");
    expect(updatedLine("Notes", "1.1.0")).toBe("Notes is now 1.1.0");
    expect(updatedLine("Notes")).toBe("Notes updated");
    expect(updatedLine("Notes", "1", "x".repeat(300)).length).toBeLessThan(120);
  });
  it("says why a try failed and what still works", () => {
    expect(notUpdatedLine({ name: "Notes", from: "1.0.0" }, "You are offline.")).toBe("Notes did not update. You are offline. You still have 1.0.0.");
    expect(notUpdatedLine({ name: "Notes", from: "" }, "")).toBe("Notes did not update.");
  });
  it("says when Mini went back by itself", () => {
    expect(rolledBackLine("Notes", "1.1.0", "1.0.0")).toBe("Notes 1.1.0 did not start, so Mini put version 1.0.0 back.");
    expect(rolledBackLine("Notes", "1.1.0", undefined)).toBe("Notes 1.1.0 did not start, so Mini put the version before it back.");
  });
});
