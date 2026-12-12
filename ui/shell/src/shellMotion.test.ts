import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { missingReduced, movingSelectors, readCssTree } from "../../kit/src/kitMotion.scan";

// docs/design/design-system/motion.md §2, the shell's half: every shell CSS rule whose transition moves something has a
// reduced entry, in both forms. The kit's own stylesheets are guarded by ui/kit/src/kitMotion.test.ts.
const files = readCssTree(dirname(fileURLToPath(import.meta.url)));

// "<file>: <selector>" per form, sorted. Each entry is a rule opened and read, and carries one of two labels:
//   // no reduced form                 no reduced form of this kind exists in any shape: a gap in the product CSS, none fixed here.
//   // scan cannot read: <shape>       a reduced form exists but in a shape the scan does not match; NOT a product bug.
// May only shrink.
const KNOWN_GAPS: Record<"own" | "system", string[]> = {
  own: [
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // scan cannot read: reduced form reaches the element through its parent (.lamp-tabs > .lamp-light); the moving rule adds [data-ready]
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // scan cannot read: reduced form is the base selector (.leaf); the moving rule adds a state ([data-open]), same specificity, reduced form later
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler-av", // no reduced form
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] :is(.ruler-ib, .ruler-key, .ruler-add, .ruler-x) svg", // no reduced form
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-list", // scan cannot read: reduced form is scoped under the parent (.mt-under .mt-list); .mt-list only exists inside .mt-under (SheetFrame.tsx)
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-me", // no reduced form
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .grip:is(:hover, :focus-visible, .on)::after", // no reduced form
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-app", // no reduced form
    "frame/intents.css: .tb-st-bar > i", // no reduced form
    "frame/magnet.css: .snap-tick", // no reduced form
    "frame/pointerTail.css: .ptail", // no reduced form
    "frame/pointerTail.css: .ptail[data-parked]", // no reduced form
    "frame/sidebar/thread.css: .th-card > svg", // no reduced form
    "frame/sidebar/thread.css: .th-day .th-now .ln::after", // no reduced form
    "frame/sidebar/thread.css: .th-ghead > svg", // no reduced form
    "frame/voice/voice.css: .vi-mic", // no reduced form
    "frame/zoomDesk.css: .zd-card", // no reduced form
    "pages/onboarding/onboarding.css: .onb-more > summary::before", // no reduced form
    "pages/onboarding/onboarding.css: .onb-press", // no reduced form
    "pages/settings/door.css: .door-leaf", // no reduced form
    "pages/settings/settingsUi.css: .set-disc > summary::before", // no reduced form
    "pages/settings/settingsUi.css: .set-layout details > summary::before", // no reduced form
    "sidebar.css: .sb-disc svg", // no reduced form
    "sidebar.css: .sb-pin", // no reduced form
    "sidebar.css: .sb-th", // no reduced form
    "sidebar.css: .shell:not(.sb-live) .main", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .shell:not(.sb-live) .sidebar:not(.sheet)", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .shell:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .sidebar .sb-site-icon", // no reduced form
    "sidebar.css: .upd-btn", // no reduced form
    "styles.css: .grip::before", // no reduced form
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
  ],
  system: [
    "frame/commons.css: .cm-card", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "frame/frames/lamp/lamp.css: :root[data-frame=\"lamp\"] .lamp-light[data-ready]", // scan cannot read: reduced form reaches the element through its parent (.lamp-tabs > .lamp-light); the moving rule adds [data-ready]
    "frame/frames/leaf/leaf.css: :root[data-frame=\"leaf\"] .leaf[data-open]", // scan cannot read: reduced form is the base selector (.leaf); the moving rule adds a state ([data-open]), same specificity, reduced form later
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] .ruler-av", // no reduced form
    "frame/frames/ruler/ruler.css: :root[data-frame=\"ruler\"] :is(.ruler-ib, .ruler-key, .ruler-add, .ruler-x) svg", // no reduced form
    "frame/frames/sheet/sheet.css: :root[data-frame=\"sheet\"] .mt-me", // no reduced form
    "frame/frames/tint/tint.css: :root[data-frame=\"tint\"] .grip:is(:hover, :focus-visible, .on)::after", // no reduced form
    "frame/frames/wall/wall.css: :root[data-frame=\"wall\"] .wall-app", // no reduced form
    "frame/intents.css: .tb-st-bar > i", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "frame/magnet.css: .snap-tick", // no reduced form
    "frame/pointerTail.css: .ptail[data-parked]", // scan cannot read: reduced form is the base selector (.ptail); the moving rule adds a state ([data-parked]), reduced form is more specific
    "frame/remoteHand.css: .rhand", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "frame/sidebar/thread.css: .th-card > svg", // no reduced form
    "frame/sidebar/thread.css: .th-day .th-now .ln::after", // no reduced form
    "frame/sidebar/thread.css: .th-ghead > svg", // no reduced form
    "frame/voice/voice.css: .vi-mic", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "frame/zoomDesk.css: .zd-card", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "pages/onboarding/onboarding.css: .onb-more > summary::before", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "pages/onboarding/onboarding.css: .onb-press", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "pages/settings/door.css: .door-leaf", // scan cannot read: bare @media (prefers-reduced-motion: reduce) rule, no :not([data-motion="full"]) prefix
    "pages/settings/settingsUi.css: .set-disc > summary::before", // no reduced form
    "pages/settings/settingsUi.css: .set-layout details > summary::before", // no reduced form
    "sidebar.css: .sb-disc svg", // no reduced form
    "sidebar.css: .sb-pin", // no reduced form
    "sidebar.css: .sb-th", // no reduced form
    "sidebar.css: .shell:not(.sb-live) .main", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .shell:not(.sb-live) .sidebar:not(.sheet)", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .shell:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
    "sidebar.css: .sidebar .sb-site-icon", // no reduced form
    "sidebar.css: .upd-btn", // no reduced form
    "styles.css: .grip::before", // no reduced form
    "styles.css: .island.rest .rest-label", // no reduced form
    "styles.css: .shell[data-stage=\"full-shell\"]:not(.sb-live) .topband", // scan cannot read: reduced form omits the state qualifier (:not(.sb-live)) the moving rule has; reduced form is as or more specific and later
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
