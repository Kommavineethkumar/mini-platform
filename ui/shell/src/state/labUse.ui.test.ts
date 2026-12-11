// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { labPoint, labReceipt } from "./labSignals";
import { clearLabUse, quietDays, recordLabCommand } from "./labUse";
import { usageInfo } from "./usage";

const DAY = 86_400_000;
const t0 = 1_800_000_000_000;

describe("lab use", () => {
  beforeEach(() => { clearLabUse(); labPoint.value = true; labReceipt.value = true; usageInfo.value = null; });

  it("starts the clock the first time a lab is seen on, so it is never quiet at once", () => {
    expect(quietDays("point", true, t0)).toBeNull();
    expect(quietDays("point", true, t0 + 59 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 60 * DAY)).toBe(60);
  });

  it("a command of that lab, run while it is on, restarts the clock", () => {
    quietDays("point", true, t0);
    recordLabCommand("point.start", t0 + 50 * DAY);
    expect(quietDays("point", true, t0 + 100 * DAY)).toBeNull();
    expect(quietDays("point", true, t0 + 110 * DAY)).toBe(60);
  });

  it("ignores commands of a lab that is off, other commands, and counting that is off", () => {
    quietDays("receipt", true, t0);
    labReceipt.value = false;
    recordLabCommand("receipt.show", t0 + 59 * DAY);
    labReceipt.value = true;
    recordLabCommand("pane.close", t0 + 59 * DAY);
    usageInfo.value = { enabled: false } as never;
    recordLabCommand("receipt.show", t0 + 59 * DAY);
    expect(quietDays("receipt", true, t0 + 60 * DAY)).toBe(60);
  });

  it("does not measure a lab that reports nothing, or one that is off", () => {
    expect(quietDays("kin", true, t0 + 900 * DAY)).toBeNull();
    quietDays("point", true, t0);
    expect(quietDays("point", false, t0 + 900 * DAY)).toBeNull();
  });
});
