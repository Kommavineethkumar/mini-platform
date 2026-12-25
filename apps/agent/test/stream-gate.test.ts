// Labs · Stream is the Agent's own manifest setting `labsStream`, off by default, read like `labsStain`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSettings } from "../src/core/settings";
import { STREAM_OFF, streamOn } from "../src/core/stream/gate";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as {
  views: { id: string; slots: string[] }[];
  settings: { key: string; type: string; default: unknown }[];
  capabilities?: unknown[];
};

describe("stream lab", () => {
  it("is on only for a stored true", () => {
    expect(streamOn(undefined)).toBe(false);
    expect(streamOn({})).toBe(false);
    expect(streamOn({ labsStream: "true" })).toBe(false);
    expect(streamOn({ labsStream: 1 })).toBe(false);
    expect(streamOn({ labsStream: true })).toBe(true);
    expect(readSettings({}).labsStream).toBe(false);
    expect(readSettings({ labsStream: true }).labsStream).toBe(true);
  });

  it("is a boolean setting beside labsStain, off by default", () => {
    const keys = manifest.settings.map((s) => s.key);
    expect(manifest.settings.find((s) => s.key === "labsStream")).toMatchObject({ type: "boolean", default: false });
    expect(keys.indexOf("labsStream")).toBe(keys.indexOf("labsStain") + 1);
  });

  it("has its own view for a full page or a pane", () => {
    expect(manifest.views.find((v) => v.id === "stream")?.slots.sort()).toEqual(["full-page", "pane"]);
  });

  it("says in one line how to turn it on", () => {
    expect(STREAM_OFF).toBe("Stream is off. You can turn it on in Settings › Advanced › Labs › Notes as one timeline.");
    expect(STREAM_OFF).not.toMatch(/[–—]| - /);
  });
});
