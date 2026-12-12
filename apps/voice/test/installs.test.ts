import { describe, expect, it } from "vitest";
import { anyInstalling, megabytes, packStatus, percent, readPacks } from "../src/core/installs";
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const row = (o: Record<string, unknown>) => ({ id: "stt", role: "transcribe", name: "Whisper base", detail: "English", bytes: 245_000_000, licence: "MIT", state: "available", ...o });

describe("speech packs", () => {
  it("reads the catalog and drops rows it cannot show", () => {
    const c = readPacks({ supported: true, items: [row({}), row({ id: "", state: "installed" }), row({ id: "x", role: "sing" }), row({ id: "y", state: "odd" }), null, row({ id: "tts", role: "speak", state: "installing", received: 5, total: 10, notice: "CC-BY" })] });
    expect(c.items.map((p) => p.id)).toEqual(["stt", "tts"]);
    expect(c.items[1]).toMatchObject({ received: 5, total: 10, notice: "CC-BY" });
    expect(c.items[0]).not.toHaveProperty("received");
    expect(anyInstalling(c)).toBe(true);
    expect(readPacks(null)).toEqual({ supported: true, items: [] });
    expect(readPacks({ supported: false, items: "no" })).toEqual({ supported: false, items: [] });
  });

  it("words each state", () => {
    const a = must(readPacks({ items: [row({})] }).items[0], "pack");
    expect(packStatus(a)).toBe("245 MB download");
    expect(packStatus({ ...a, state: "installed" })).toBe("Installed on this computer");
    expect(packStatus({ ...a, state: "installing" })).toBe("Starting…");
    expect(packStatus({ ...a, state: "installing", received: 61_000_000, total: 245_000_000 })).toBe("Downloading… 61 MB of 245 MB (24%)");
    expect(packStatus({ ...a, state: "failed", error: "No network." })).toBe("No network.");
    expect(packStatus({ ...a, state: "failed" })).toBe("The download did not finish.");
    expect(packStatus({ ...a, state: "unsupported" })).toMatch(/Not available/);
  });

  it("keeps percent and sizes in range", () => {
    expect(percent({})).toBeNull();
    expect(percent({ received: 20, total: 10 })).toBe(100);
    expect(percent({ total: 3, received: 1 })).toBe(33);
    expect(megabytes(10)).toBe("1 MB");
  });
});
