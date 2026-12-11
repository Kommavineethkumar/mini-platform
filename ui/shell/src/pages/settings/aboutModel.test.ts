// SET-31 / UPD-03: the words of Settings › About › This build and the manual Updates row.
import { describe, expect, it } from "vitest";
import type { EngineInfo } from "../../api/client";
import { BUILD_ID_CHARS, buildLine, engineLine, hostLine, releasePage, shortBuild, versionLine, versionText } from "./aboutModel";

const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9";
const eng = (o: Partial<EngineInfo>): EngineInfo => ({ id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true, features: {}, ...o });

describe("This build rows", () => {
  it("shows the version, a short shell build id with the platform, and the host with its API and role", () => {
    const f = { version: "1.4.2", api: "v1", shellBuild: SHA, role: "desktop" };
    expect(versionLine(f)).toBe("Mini 1.4.2");
    expect(shortBuild(SHA)).toHaveLength(BUILD_ID_CHARS);
    expect(buildLine(f, "mac")).toBe(`Shell ${SHA.slice(0, BUILD_ID_CHARS)} · macOS`);
    expect(buildLine({ ...f, dev: true }, "linux")).toBe(`Shell ${SHA.slice(0, BUILD_ID_CHARS)} · Linux · development build`);
    expect(hostLine(f)).toBe("mini-host 1.4.2 · API v1 · the desktop app");
    expect(hostLine({ ...f, role: "server" })).toContain("mini serve");
  });

  it("says what it does not know instead of guessing (an older host)", () => {
    expect(versionLine({})).toContain("did not say");
    expect(buildLine({}, "other")).toBe("The host did not say which build this is.");
    expect(shortBuild("not-a-hash")).toBe("");
    expect(hostLine({})).toBe("mini-host");
  });

  it("names the engine new pages open in, and counts other installed packs", () => {
    expect(engineLine(undefined)).toBe("");
    expect(engineLine([eng({ current: true })])).toBe("System web view");
    const pack = eng({ id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, version: "142.0.7444.0" });
    expect(engineLine([eng({}), { ...pack, current: true }])).toBe("Chromium 142.0.7444.0 (engine pack)");
    expect(engineLine([eng({ current: true }), pack])).toBe("System web view · 1 more engine pack installed");
  });

  it("copies the same facts as plain lines, with the full build id", () => {
    const t = versionText({ version: "1.4.2", api: "v1", shellBuild: SHA, role: "desktop" }, "windows", "System web view");
    expect(t.split("\n")).toEqual(["Mini 1.4.2", `Build: shell ${SHA}, Windows`, "Host: mini-host 1.4.2 · API v1 · the desktop app", "Engine: System web view"]);
    expect(versionText({}, "other", "")).not.toContain("Engine:");
  });
});

describe("Updates row", () => {
  it("opens the newer version's own page when the host found one, else the project's releases, else nothing", () => {
    expect(releasePage("mini/mini", { url: "https://github.com/mini/mini/releases/tag/v1.4.3" })).toBe("https://github.com/mini/mini/releases/tag/v1.4.3");
    expect(releasePage("mini/mini", null)).toBe("https://github.com/mini/mini/releases");
    expect(releasePage(undefined, null)).toBe("");
    expect(releasePage("not a repo", { url: "javascript:alert(1)" })).toBe("");
  });
});

describe("Settings search finds the new rows", () => {
  it("maps the words to the rows they light up", async () => {
    const { ROW_IDS, SECTION_KEYWORDS, searchSettings } = await import("./search");
    expect(SECTION_KEYWORDS.about).toContain("Copy version");
    expect(ROW_IDS.about?.["copy version"]).toBe("about-version");
    expect(ROW_IDS.about?.["open release page"]).toBe("app-update-manual");
    expect(ROW_IDS.voice?.["test the microphone"]).toBe("voice-test");
    expect(ROW_IDS.privacy?.["whose visits"]).toBe("delete-history-who");
    expect(searchSettings([{ value: "about", label: "About", icon: "info" }], "copy version")[0]).toMatchObject({ value: "about", row: "about-version" });
    expect(searchSettings([{ value: "voice", label: "Voice", icon: "mic" }], "mic test")[0]).toMatchObject({ value: "voice", row: "voice-test" });
  });
});
