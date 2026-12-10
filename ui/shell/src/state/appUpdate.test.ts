// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { AppUpdateStatus } from "../api/client";
import { appUpdateLine, sinceText } from "./appUpdate";

const base: AppUpdateStatus = { current: "0.1.1-beta.2", configured: true, enabled: true, checkedAt: null, available: null, error: null };
const NOW = 1_000_000_000;

describe("the Updates line in About", () => {
  it("names a newer version and the one you have", () => {
    const s = { ...base, available: { version: "0.2.0", url: "https://github.com/a/b/releases/tag/v0.2.0", prerelease: false, published: null } };
    expect(appUpdateLine(s, NOW)).toBe("Mini 0.2.0 is available. You have 0.1.1-beta.2.");
  });
  it("says when it last looked", () => {
    expect(appUpdateLine({ ...base, checkedAt: NOW - 3 * 3_600_000 }, NOW)).toBe("Mini 0.1.1-beta.2 is the latest version, as of 3 h ago.");
  });
  it("says so quietly when it could not reach the release page", () => {
    expect(appUpdateLine({ ...base, checkedAt: NOW - 60_000, error: "x" }, NOW)).toContain("did not reach");
    expect(appUpdateLine({ ...base, error: "Mini could not reach the release page. It will try again later." }, NOW)).toContain("could not reach");
  });
  it("a build with no release page says it has none", () => {
    expect(appUpdateLine({ ...base, configured: false }, NOW)).toContain("no release page");
    expect(appUpdateLine(null, NOW)).toBe("");
  });
  it("counts time in people words", () => {
    expect(sinceText(10_000)).toBe("just now");
    expect(sinceText(5 * 60_000)).toBe("5 min ago");
    expect(sinceText(49 * 3_600_000)).toBe("2 days ago");
  });
});
