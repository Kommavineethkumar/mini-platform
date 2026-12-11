import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { missingReduced, movingSelectors, readCssTree } from "../../kit/src/kitMotion.scan";

// docs/design/design-system/motion.md §2, the shell's half: every shell CSS rule whose transition moves something has a
// reduced entry, in both forms. The kit's own stylesheets are guarded by ui/kit/src/kitMotion.test.ts.
const files = readCssTree(dirname(fileURLToPath(import.meta.url)));

// "<file>: <selector>" per form, sorted. Gaps found when the guard first reached the shell CSS; none is fixed here. May only shrink.
const KNOWN_GAPS: Record<"own" | "system", string[]> = {
  own: [
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-card", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-hub", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-it", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl[data-open] .dl-card", // follow-up
    "frame/frames/island/island.css: :root[data-frame=\"island\"] .is-orb i", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-field::after", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .pane::before", // follow-up
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf", // follow-up
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler-av", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] :is(.ruler-ib, .ruler-key, .ruler-add, .ruler-x) svg", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-bar", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-key", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-list", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-lit", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-me", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-sheet", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .grip:is(:hover, :focus-visible, .on)::after", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-field", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-hit", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-item", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-lead", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-lead .tint-lb", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"][data-tint-side=\"hidden\"] .tint-side", // follow-up
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-app", // follow-up
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-sh", // follow-up
    "frame/intents.css: .tb-st-bar > i", // follow-up
    "frame/magnet.css: .snap-tick", // follow-up
    "frame/pointerTail.css: .ptail", // follow-up
    "frame/pointerTail.css: .ptail[data-parked]", // follow-up
    "frame/sidebar/thread.css: .th-card > svg", // follow-up
    "frame/sidebar/thread.css: .th-day .th-now .ln::after", // follow-up
    "frame/sidebar/thread.css: .th-ghead > svg", // follow-up
    "frame/voice/voice.css: .vi-mic", // follow-up
    "frame/zoomDesk.css: .zd-card", // follow-up
    "pages/onboarding/onboarding.css: .onb-more > summary::before", // follow-up
    "pages/onboarding/onboarding.css: .onb-press", // follow-up
    "pages/settings/door.css: .door-leaf", // follow-up
    "pages/settings/settingsUi.css: .set-disc > summary::before", // follow-up
    "pages/settings/settingsUi.css: .set-layout details > summary::before", // follow-up
    "sidebar.css: .sb-disc svg", // follow-up
    "sidebar.css: .sb-pin", // follow-up
    "sidebar.css: .sb-th", // follow-up
    "sidebar.css: .shell:not(.sb-live) .main", // follow-up
    "sidebar.css: .shell:not(.sb-live) .sidebar:not(.sheet)", // follow-up
    "sidebar.css: .shell:not(.sb-live) .topband", // follow-up
    "sidebar.css: .sidebar .sb-site-icon", // follow-up
    "sidebar.css: .upd-btn", // follow-up
    "styles.css: .grip::before", // follow-up
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // follow-up
  ],
  system: [
    "frame/commons.css: .cm-card", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-card", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-hub", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl-it", // follow-up
    "frame/frames/dial/dial.css: :root[data-frame=\"dial\"] .dl[data-open] .dl-card", // follow-up
    "frame/frames/island/island.css: :root[data-frame=\"island\"] .is-orb i", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-field::after", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // follow-up
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .pane::before", // follow-up
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf", // follow-up
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler-av", // follow-up
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] :is(.ruler-ib, .ruler-key, .ruler-add, .ruler-x) svg", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-bar", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-key", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-list", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-lit", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-me", // follow-up
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-sheet", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .grip:is(:hover, :focus-visible, .on)::after", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-field", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-hit", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-item", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-lead", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .tint-lead .tint-lb", // follow-up
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"][data-tint-side=\"hidden\"] .tint-side", // follow-up
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-app", // follow-up
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-sh", // follow-up
    "frame/intents.css: .tb-st-bar > i", // follow-up
    "frame/magnet.css: .snap-tick", // follow-up
    "frame/pointerTail.css: .ptail[data-parked]", // follow-up
    "frame/remoteHand.css: .rhand", // follow-up
    "frame/sidebar/thread.css: .th-card > svg", // follow-up
    "frame/sidebar/thread.css: .th-day .th-now .ln::after", // follow-up
    "frame/sidebar/thread.css: .th-ghead > svg", // follow-up
    "frame/voice/voice.css: .vi-mic", // follow-up
    "frame/zoomDesk.css: .zd-card", // follow-up
    "pages/onboarding/onboarding.css: .onb-more > summary::before", // follow-up
    "pages/onboarding/onboarding.css: .onb-press", // follow-up
    "pages/settings/door.css: .door-leaf", // follow-up
    "pages/settings/settingsUi.css: .set-disc > summary::before", // follow-up
    "pages/settings/settingsUi.css: .set-layout details > summary::before", // follow-up
    "sidebar.css: .sb-disc svg", // follow-up
    "sidebar.css: .sb-pin", // follow-up
    "sidebar.css: .sb-th", // follow-up
    "sidebar.css: .shell:not(.sb-live) .main", // follow-up
    "sidebar.css: .shell:not(.sb-live) .sidebar:not(.sheet)", // follow-up
    "sidebar.css: .shell:not(.sb-live) .topband", // follow-up
    "sidebar.css: .sidebar .sb-site-icon", // follow-up
    "sidebar.css: .upd-btn", // follow-up
    "styles.css: .grip::before", // follow-up
    "styles.css: .island.rest .rest-label", // follow-up
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // follow-up
  ],
};

describe("the shell's transitions under reduced motion", () => {
  it("finds the transitions that move something (the scan itself works)", () => {
    expect(movingSelectors(files).length).toBeGreaterThan(10);
  });
  for (const form of ["own", "system"] as const)
    it(`every moving rule in the shell CSS has a reduced entry (${form})`, () => {
      expect(missingReduced(files, form)).toEqual(KNOWN_GAPS[form]);
    });
});
