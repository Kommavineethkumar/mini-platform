import { describe, expect, it } from "vitest";
import { parseVerbose, verboseNote } from "../settings/verboseLogsModel";

describe("verbose logs switch", () => {
  it("reads the host's answer defensively", () => {
    expect(parseVerbose({ verbose: true, until: 5000 })).toEqual({ verbose: true, until: 5000 });
    expect(parseVerbose({ verbose: false, until: null })).toEqual({ verbose: false, until: null });
    expect(parseVerbose({ verbose: true })).toEqual({ verbose: false, until: null });
    expect(parseVerbose(null)).toEqual({ verbose: false, until: null });
    expect(parseVerbose({ verbose: "yes", until: "x" })).toEqual({ verbose: false, until: null });
  });
  it("says what it does, and how long is left", () => {
    expect(verboseNote({ verbose: false, until: null }, 0)).toMatch(/24 hours/);
    expect(verboseNote({ verbose: true, until: 90 * 60000 }, 0)).toContain("about 2 h more");
    expect(verboseNote({ verbose: true, until: 10 * 60000 }, 0)).toContain("about 10 min more");
    expect(verboseNote({ verbose: true, until: 1000 }, 0)).toContain("about 1 min more");
  });
});
