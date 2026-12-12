import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings, settings } from "./state";
import { forgetFrame, noteFrameLoad, openRefusedOutside, readFrameDocument, refusedFor, refusedFrames } from "./frameRefused";

// SET-39, "This site does not allow embedding", is a Labs switch: off unless the person turns it on.
describe("Labs: This site does not allow embedding setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsFrameRefused");
  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsFrameRefused).toBe(false);
    expect(readSettings(undefined).labsFrameRefused).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsFrameRefused);
  });
  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsFrameRefused: true }).labsFrameRefused).toBe(true);
    expect(readSettings({ labsFrameRefused: "yes" }).labsFrameRefused).toBe(false);
  });
});

describe("which framed tab a site refused", () => {
  const on = (v: boolean) => { settings.value = { ...settings.value, labsFrameRefused: v }; };
  afterEach(() => { on(false); refusedFrames.value = {}; vi.unstubAllGlobals(); });

  it("reads accessible documents without probing a sandboxed window", () => {
    const frame = document.createElement("iframe");
    const read = vi.fn(() => document);
    Object.defineProperty(frame, "contentDocument", { get: read });
    vi.stubGlobal("origin", "null");
    expect(readFrameDocument(frame)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    vi.stubGlobal("origin", "https://example.org");
    expect(readFrameDocument(frame)).toBe(document);
  });

  it("reads nothing and keeps nothing with the switch off", () => {
    noteFrameLoad("t1", "https://bank.example/", "about:blank");
    expect(refusedFrames.value).toEqual({});
    expect(refusedFor("t1", "https://bank.example/")).toBeUndefined();
  });
  it("notes a refusal for the address the frame was asked for, and only while it still is", () => {
    on(true);
    noteFrameLoad("t1", "https://bank.example/", "about:blank");
    expect(refusedFor("t1", "https://bank.example/")).toBe("https://bank.example/");
    expect(refusedFor("t1", "https://other.example/")).toBeUndefined();
    // The Browser's reload blanks the frame for a moment: not a refusal, and what was noted stays.
    noteFrameLoad("t1", "about:blank", "about:blank");
    expect(refusedFor("t1", "https://bank.example/")).toBe("https://bank.example/");
    // The tab moves on to a page that loads.
    noteFrameLoad("t1", "https://news.example/", null);
    expect(refusedFrames.value).toEqual({});
  });
  it("forgets a tab, and stops showing a note when the switch goes off", () => {
    on(true);
    noteFrameLoad("t2", "https://bank.example/", "about:blank");
    on(false);
    expect(refusedFor("t2", "https://bank.example/")).toBeUndefined();
    on(true);
    forgetFrame("t2");
    expect(refusedFrames.value).toEqual({});
  });
  it("opens the page in a new tab without handing it this window", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    openRefusedOutside("https://bank.example/");
    expect(open).toHaveBeenCalledWith("https://bank.example/", "_blank", "noopener");
  });
});
