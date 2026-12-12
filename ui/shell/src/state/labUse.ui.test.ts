// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labA11yPreview, labBar, labGlance, labGravity, labKin, labLanes, labPoint, labReceipt, labRim, labsKnown, labTape, labTide } from "./labSignals";
import { clearLabUse, labReportsUse, quietDays, recordLabCommand, recordLabUse, watchLabUse } from "./labUse";
import { usageInfo } from "./usage";

const DAY = 86_400_000;
const t0 = 1_800_000_000_000;

describe("lab use", () => {
  let now = t0;
  let stop = () => {};
  beforeEach(() => {
    stop(); clearLabUse(); now = t0;
    labsKnown.value = true; labPoint.value = true; labReceipt.value = true; labTape.value = false; usageInfo.value = null;
    stop = watchLabUse(() => now);
  });
  afterEach(() => stop());

  it("starts the clock when the lab is seen on, so it is never quiet at once", () => {
    expect(quietDays("point", true, t0)).toBeNull();
    expect(quietDays("point", true, t0 + 59 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 60 * DAY)).toBe(60);
  });

  it("a command of that lab, run while it is on, restarts the clock", () => {
    recordLabCommand("point.start", t0 + 50 * DAY);
    expect(quietDays("point", true, t0 + 100 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 110 * DAY)).toBe(60);
  });

  it("ignores commands of a lab that is off, other commands, and counting that is off", () => {
    labReceipt.value = false;
    recordLabCommand("receipt.show", t0 + 59 * DAY);
    now = t0; labReceipt.value = true;
    recordLabCommand("pane.close", t0 + 59 * DAY);
    usageInfo.value = { enabled: false } as never;
    recordLabCommand("receipt.show", t0 + 59 * DAY);
    usageInfo.value = null;
    expect(quietDays("receipt", true, t0 + 60 * DAY)).toBe(60);
  });

  it("does not measure a lab that reports nothing, or one that is off", () => {
    expect(quietDays("touch", true, t0 + 900 * DAY)).toBeNull();
    expect(quietDays("point", false, t0 + 900 * DAY)).toBeNull();
  });

  it("a lab switched off and on again starts a fresh window instead of being quiet at once", () => {
    recordLabCommand("point.start", t0);
    labPoint.value = false;
    now = t0 + 90 * DAY;
    labPoint.value = true;
    expect(quietDays("point", true, t0 + 90 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 149 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 150 * DAY)).toBe(60);
  });

  it("does not call a lab quiet while usage counting is off, and restarts the window when counting resumes", () => {
    usageInfo.value = { enabled: false } as never;
    expect(quietDays("point", true, t0 + 90 * DAY)).toBeNull();
    now = t0 + 90 * DAY;
    usageInfo.value = { enabled: true } as never;
    expect(quietDays("point", true, t0 + 100 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 150 * DAY)).toBe(60);
  });

  it("waits for the host's settings: a switch not read yet starts nothing", () => {
    stop(); clearLabUse(); labsKnown.value = false;
    stop = watchLabUse(() => now);
    expect(quietDays("point", true, t0 + 90 * DAY)).toBeNull();
    now = t0 + 90 * DAY;
    labsKnown.value = true;
    expect(quietDays("point", true, t0 + 90 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 150 * DAY)).toBe(60);
  });

  it("counts Tape's rewind and open as use but not its forget commands, and writes nothing while rendering", () => {
    labTape.value = true;
    recordLabCommand("tape.forgetHour", t0 + 59 * DAY);
    expect(quietDays("tape", true, t0 + 60 * DAY)).toBe(60);
    recordLabCommand("tape.rewind", t0 + 59 * DAY);
    expect(quietDays("tape", true, t0 + 60 * DAY)).toBeNull();
    clearLabUse();
    expect(quietDays("point", true, t0 + 900 * DAY)).toBeNull();
  });
  it("measures the default-on labs that are used outside the palette, through their own use points", () => {
    for (const [id, sig] of [["kin", labKin], ["bar", labBar], ["tide", labTide], ["gravity", labGravity], ["a11ypreview", labA11yPreview]] as const) {
      expect(labReportsUse(id)).toBe(true);
      sig.value = true;
      recordLabUse(id, t0 + 50 * DAY);
      expect(quietDays(id, true, t0 + 100 * DAY)).toBeNull();
      expect(quietDays(id, true, t0 + 110 * DAY)).toBe(60);
    }
  });

  it("a use point is ignored while its lab is off or counting is off, and a lab that reports no use point stays unmeasured", () => {
    labKin.value = false;
    recordLabUse("kin", t0 + 59 * DAY);
    labKin.value = true; labBar.value = true;
    usageInfo.value = { enabled: false } as never;
    recordLabUse("bar", t0 + 59 * DAY);
    usageInfo.value = null;
    expect(quietDays("kin", true, t0 + 60 * DAY)).toBe(60);
    expect(quietDays("bar", true, t0 + 60 * DAY)).toBe(60);
    expect(labReportsUse("touch")).toBe(false);
    expect(labReportsUse("premended")).toBe(false);
  });

  it("counts Lanes, Glance and Rim commands as use", () => {
    labLanes.value = true; labGlance.value = true; labRim.value = true;
    recordLabCommand("lanes:show", t0 + 50 * DAY);
    recordLabCommand("glance.away", t0 + 50 * DAY);
    recordLabCommand("rim.strong", t0 + 50 * DAY);
    for (const id of ["lanes", "glance", "rim"] as const) expect(quietDays(id, true, t0 + 100 * DAY)).toBeNull();
  });

  it("a lab found off when Mini starts loses a record left from before", () => {
    recordLabCommand("point.start", t0 + 1 * DAY);
    stop();
    labPoint.value = false;
    now = t0 + 200 * DAY;
    stop = watchLabUse(() => now);
    labPoint.value = true;
    expect(quietDays("point", true, now)).toBeNull();
    expect(quietDays("point", true, now + 59 * DAY)).toBeNull();
  });
});
