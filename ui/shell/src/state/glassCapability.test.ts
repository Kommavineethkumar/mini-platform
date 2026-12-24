// Glass where it is real (glassCapability.ts): what each machine draws, and the sentence that says so.
import { describe, expect, it } from "vitest";
import { batterySaver } from "./glass";
import { glassHere, glassOnMachine, lowPowerMode, platformOf, resetGlassMachineForTest, saverFromBattery, setLowPowerMode, windowsFromPlatformVersion, type GlassMachine } from "./glassCapability";

const base: GlassMachine = { platform: "macos", nativeGlass: false, vibrant: false, windows: null, systemReduce: false, miniReduce: false, batterySaver: false, lowPower: false };
const on = (m: Partial<GlassMachine>) => glassOnMachine({ ...base, ...m });

describe("what Glass is on this machine", () => {
  it("is true glass on macOS 26, the frosted sidebar on older macOS", () => {
    expect(on({ nativeGlass: true, vibrant: true })).toEqual({ material: "true", label: "On this Mac you get true glass.", reason: null });
    expect(on({ vibrant: true })).toMatchObject({ material: "frosted", label: "This Mac gets the frosted sidebar. True glass needs macOS 26." });
  });
  it("is Mica on Windows 11 with a see-through window, a frosted backdrop on Windows 10, a tinted solid without one", () => {
    expect(on({ platform: "windows", vibrant: true, windows: 11 })).toMatchObject({ material: "mica" });
    expect(on({ platform: "windows", vibrant: true, windows: null })).toMatchObject({ material: "mica" });
    expect(on({ platform: "windows", vibrant: true, windows: 10 })).toMatchObject({ material: "frosted" });
    expect(on({ platform: "windows", windows: 10 })).toMatchObject({ material: "tinted", label: "Windows 10 gets a tinted solid." });
    expect(on({ platform: "windows", windows: 11 }).label).toContain("Mica");
  });
  it("is a tinted solid on Linux and in a browser", () => {
    expect(on({ platform: "linux" })).toEqual({ material: "tinted", label: "On Linux, Mini draws a tinted solid instead of glass.", reason: null });
    expect(on({ platform: "browser" }).material).toBe("tinted");
  });
  it("turns into a tinted solid that says why under Reduce transparency and battery saver", () => {
    expect(on({ nativeGlass: true, vibrant: true, systemReduce: true })).toMatchObject({ material: "tinted", reason: "reduce-system", label: "Reduce transparency is on in your system settings, so this Mac gets a tinted solid." });
    expect(on({ nativeGlass: true, miniReduce: true })).toMatchObject({ material: "tinted", reason: "reduce-mini" });
    expect(on({ platform: "windows", vibrant: true, windows: 11, batterySaver: true })).toMatchObject({ material: "tinted", reason: "battery" });
    // Low Power Mode is named as itself, not as a low battery: it can be on while plugged in.
    expect(on({ vibrant: true, batterySaver: true, lowPower: true })).toEqual({ material: "tinted", reason: "low-power", label: "Low Power Mode is on, so this Mac gets a tinted solid until you turn it off." });
    // Nothing to give up: a machine that draws a solid anyway names no reason.
    expect(on({ platform: "linux", systemReduce: true, batterySaver: true }).reason).toBeNull();
  });
  it("writes its sentences without dashes", () => {
    const all: GlassMachine[] = [];
    for (const platform of ["macos", "windows", "linux", "browser"] as const) for (const vibrant of [false, true]) for (const windows of [null, 10, 11] as const) for (const flag of ["", "systemReduce", "miniReduce", "batterySaver", "lowPower"]) {
      all.push({ ...base, platform, vibrant, windows, nativeGlass: vibrant && platform === "macos", ...(flag ? { [flag]: true } : {}) });
    }
    for (const m of all) expect(glassOnMachine(m).label).not.toMatch(/[-–—]/);
  });
});

describe("reading the machine", () => {
  it("names the platform only inside the desktop app", () => {
    expect(platformOf(undefined)).toBe("browser");
    expect(platformOf({ desktop: true, platform: "windows" })).toBe("windows");
    expect(platformOf({ desktop: true, platform: "beos" })).toBe("browser");
    expect(platformOf({ platform: "macos" })).toBe("browser");
  });
  it("tells Windows 11 from 10 by the platform version", () => {
    expect(windowsFromPlatformVersion("15.0.0")).toBe(11);
    expect(windowsFromPlatformVersion("13.0.0")).toBe(11);
    expect(windowsFromPlatformVersion("10.0.0")).toBe(10);
    expect(windowsFromPlatformVersion("0.0.0")).toBeNull();
    expect(windowsFromPlatformVersion(undefined)).toBeNull();
  });
  it("counts the desktop's Low Power Mode as battery saver, and lets go of it when it ends", () => {
    resetGlassMachineForTest();
    setLowPowerMode(true);
    expect(lowPowerMode.value).toBe(true);
    expect(batterySaver.value).toBe(true);
    setLowPowerMode(false);
    expect(batterySaver.value).toBe(false);
    expect(glassHere.value.reason).toBeNull();
  });
  it("reads battery saver as on battery at 20% or less", () => {
    expect(saverFromBattery({ charging: false, level: 0.2 })).toBe(true);
    expect(saverFromBattery({ charging: false, level: 0.5 })).toBe(false);
    expect(saverFromBattery({ charging: true, level: 0.05 })).toBe(false);
    expect(saverFromBattery(null)).toBe(false);
  });
});
