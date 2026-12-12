import { describe, expect, it } from "vitest";
import { createLiftWatch, LIFTABLE_REASONS, liftable, occlude, unliftableHeld } from "./occlusion";
import { overlapsAny, SEAM_HOLD_REASON, seamHoldWanted, type SeamHoldState } from "./seamsOcclusion";

const base: SeamHoldState = { overPage: true, ledgerOpen: false, canLift: true, holding: false, unliftableHeld: false, idle: true, liftedNow: false, picturesUp: false };
const want = (s: Partial<SeamHoldState>) => seamHoldWanted({ ...base, ...s });

describe("when the drawn seam holds occlusion", () => {
  it("never when neither the count nor the ledger is over a native page", () => {
    expect(want({ overPage: false })).toBe(false);
    expect(want({ overPage: false, ledgerOpen: true })).toBe(false);
  });

  it("always while the ledger is open over a page, also where the desktop only takes pictures", () => {
    expect(want({ ledgerOpen: true, canLift: false })).toBe(true);
    expect(want({ ledgerOpen: true, canLift: false, unliftableHeld: true, picturesUp: true, idle: false })).toBe(true);
  });

  it("at rest only where the desktop lifts the shell over live pages", () => {
    expect(want({})).toBe(true);
    expect(want({ canLift: false })).toBe(false);
  });

  it("at rest starts only when occlusion is quiet or already lifted, and keeps going once held", () => {
    expect(want({ idle: false })).toBe(false); // the desktop is still busy with another overlay (or its release delay)
    expect(want({ idle: false, liftedNow: true })).toBe(true); // joins a lift: stays lifted after the menu closes
    expect(want({ idle: false, holding: true })).toBe(true);
  });

  it("at rest lets go when something needing pictures holds, or pictures are up", () => {
    expect(want({ holding: true, idle: false, unliftableHeld: true })).toBe(false);
    expect(want({ holding: true, idle: false, picturesUp: true })).toBe(false);
  });
});

describe("overlapsAny", () => {
  const page = { x: 600, y: 40, w: 600, h: 600 };
  it("tells a box over a page from one beside it", () => {
    expect(overlapsAny([{ x: 589, y: 48, w: 22, h: 20 }], [page])).toBe(true);
    expect(overlapsAny([{ x: 578, y: 48, w: 22, h: 20 }], [page])).toBe(false); // touches the edge only
    expect(overlapsAny([{ x: 589, y: 48, w: 0, h: 0 }], [page])).toBe(false); // hidden
    expect(overlapsAny([{ x: 589, y: 48, w: 22, h: 20 }], [])).toBe(false);
  });
});

describe("the seam's hold in occlusion", () => {
  it("is liftable, so it never turns a lift into pictures", () => {
    expect(LIFTABLE_REASONS.has(SEAM_HOLD_REASON)).toBe(true);
    const r = occlude(SEAM_HOLD_REASON);
    expect(liftable.value).toBe(true);
    expect(unliftableHeld.value).toBe(false);
    const app = occlude("app:dev.mini.browser");
    expect(liftable.value).toBe(false);
    expect(unliftableHeld.value).toBe(true);
    app(); r();
    expect(unliftableHeld.value).toBe(false);
  });
});

describe("createLiftWatch (does this desktop lift?)", () => {
  it("pictures answering a hold that asked to be lifted from its start mean it cannot", () => {
    const w = createLiftWatch();
    w.posted({ type: "occlude", on: true, lift: true });
    w.posted({ type: "occlude", on: true, lift: true }); // heartbeat
    expect(w.pictures()).toBe(true);
  });

  it("pictures after an overlay needing them joined, or for a hold that never asked, are expected", () => {
    const w = createLiftWatch();
    w.posted({ type: "occlude", on: true, lift: true });
    w.posted({ type: "occlude", on: true }); // something unliftable joined
    expect(w.pictures()).toBe(false);
    w.posted({ type: "occlude", on: false });
    w.posted({ type: "occlude", on: true });
    expect(w.pictures()).toBe(false);
    w.posted({ type: "occlude", on: true, lift: true }); // lift again mid-hold: the pictures of this hold stay expected
    expect(w.pictures()).toBe(false);
  });

  it("starts afresh with each hold and ignores other messages", () => {
    const w = createLiftWatch();
    w.posted({ type: "occlude", on: true });
    w.posted({ type: "occlude", on: false });
    w.posted({ type: "viewport", w: 1, h: 1 });
    w.posted({ type: "occlude", on: true, lift: true });
    expect(w.pictures()).toBe(true);
    expect(w.pictures()).toBe(false); // answered once
  });
});
