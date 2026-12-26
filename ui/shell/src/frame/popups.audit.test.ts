// An audit that runs with the tests: every pop-up of the shell takes part in occlusion (CONTRACT § 5, "Pop-ups over native
// pages") and every menu goes through the kit's one primitive. It reads the source, so a new fixed-position overlay or a
// hand-made menu fails here with a sentence that says what to do.
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { walkFiles } from "../testCss";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(SRC, "..", "..", "kit", "src");

const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const files = walkFiles(SRC, (n) => /\.(tsx|css)$/.test(n) && !/\.test\./.test(n));
const rel = (f: string) => relative(SRC, f).replace(/\\/g, "/");

/**
 * Every file with a `position: fixed` surface, and what makes the native pages step aside for it (a regexp that must
 * match in the named file) or why it needs no such thing.
 */
const FIXED: Record<string, { holder: string; matches: RegExp } | { why: string }> = {
  "sidebar.css": { holder: "frame/Frame.tsx", matches: /occlude\("sidebar-sheet"\)/ },
  "frame/browserBand.css": { holder: "frame/BrowserBand.tsx", matches: /occlude\("address-backdrop"\)/ }, // the address dropdown now holds the backdrop kind (its click shield keeps the page live)
  "frame/layoutEdit/layoutEdit.css": { holder: "state/layoutEdit.ts", matches: /occlude\("layout-edit"\)/ }, // the layout editor holds it for the whole session
  "styles.css": { holder: "frame/Palette.tsx", matches: /occlude\("palette"\)/ }, // .palette and .pal-scrim; .isl-scrim is checked below
  "frame/sidebar/spaces.css": { why: "What is carried shows only while the pointer is over the sidebar, takes no press, and is gone over a page" },
  "frame/launcher.css": { holder: "frame/Launcher.tsx", matches: /useOverlayHold\("launcher"\)/ },
  "frame/switcher/switcher.css": { holder: "frame/switcher/Switcher.tsx", matches: /useOverlayHold\("launcher"\)/ },
  "frame/LockScreen.tsx": { holder: "frame/LockScreen.tsx", matches: /useOverlayHold\("lock"\)/ },
  "frame/magnet.css": { holder: "frame/Panes.tsx", matches: /occlude\("pane-drag"\)/ }, // .sb-drag-ghost and the slots under it
  "frame/shareLayout.css": { holder: "frame/ShareLayoutDialog.tsx", matches: /useOverlayHold\("share-layout"\)/ }, // Share… and Make team layout…
  "frame/quickStyle.css": { holder: "frame/QuickStyle.tsx", matches: /occlude\("quick-style"\)/ }, // the Look panel (⌘⇧L)
  "pages/themes/themes.css": { holder: "pages/themes/index.tsx", matches: /useOverlayHold\("themes"\)/ }, // the gallery covers the whole window
  "frame/lasso.css": { holder: "frame/Lasso.tsx", matches: /useOverlayHold\("lasso"\)/ }, // the Lasso card beside a selection
  "frame/lassoCapture.css": { holder: "frame/LassoCapture.tsx", matches: /useOverlayHold\("lasso-capture"\)/ }, // the Lasso area-picking layer
  "frame/rehearse.css": { holder: "frame/Rehearse.tsx", matches: /useOverlayHold\("rehearse", open\)/ }, // Rehearsal's list and ghosts (labs.rehearse)
  "frame/talkPoint.css": { holder: "frame/TalkPointOverlay.tsx", matches: /useOverlayHold\("talk-point"\)/ }, // "Talk and point" marks while Voice listens (labs.talkpoint)
  "frame/firstLook.css": { holder: "frame/FirstLook.tsx", matches: /useOverlayHold\("first-look"\)/ }, // an app's First look note over its pane (Builder's labsFirstLook)
  "frame/layoutEdit/point.css": { holder: "frame/layoutEdit/PointOverlay.tsx", matches: /useOverlayHold\("point"\)/ }, // "Change it by pointing" (labs.point)
  "frame/frames/lamp/lamp.css": { holder: "frame/frames/lamp/LampFrame.tsx", matches: /useOverlayHold\("lamp-rail-tip"/ }, // the rail's tip, over the pane beside it
  "frame/hyperMap.css": { holder: "frame/HyperMap.tsx", matches: /useOverlayHold\("hyper-map", lit\)/ }, // the Hyper map, while Hyper is held (labs.hyper)
  "frame/deskTape.css": { holder: "frame/DeskTape.tsx", matches: /useOverlayHold\("desk-tape-preview", !!m\)/ }, // the panes as a diagram of a Tape frame (labs.tape); Rewind the desk holds "rewind-desk"
  "frame/glanceSafe.css": { holder: "frame/GlanceSafe.tsx", matches: /useOverlayHold\("glance"\)/ }, // the away card covers the window (labs.glance)

  "frame/tideLine.css": { holder: "frame/TideLine.tsx", matches: /occlude\("tide"\)/ }, // the tide line's tray (labs.tideline); the 2 px line itself holds nothing
  "frame/zoomDesk.css": { holder: "frame/ZoomDesk.tsx", matches: /useOverlayHold\("zoom-desk"\)/ }, // Zoom out to the desk covers the window (labs.zoomout)
  "frame/tabletRooms.css": { holder: "frame/TabletRooms.tsx", matches: /useOverlayHold\("sheet"\)/ }, // the Rooms sheet of cards (labs.tabletrooms); the slide-over holds "slide-over" while it is out
  "frame/phoneShell.css": { holder: "frame/PhoneShell.tsx", matches: /useOverlayHold\("phone-fan", open\)/ }, // the commands fan and its form or confirm step while open (labs.phoneshell); its closed button sits under native pages
  "frame/molt.css": { holder: "frame/Molt.tsx", matches: /occlude\("molt"\)/ }, // Molt (labs.molt): the whole-window veil holds it; a pane's veil and note sit over that app's own iframes only
  "frame/glide.css": { holder: "frame/Glide.tsx", matches: /useOverlayHold\("glide", !!session\)/ }, // Glide, while it is open (labs.glide)
  "frame/deskTab.css": { holder: "frame/DeskTab.tsx", matches: /occlude\("desk-tab"\)/ }, // the ghost of the next move, only while it overlaps a native page (labs.desktab)
  "frame/keptWidgets.css": { holder: "frame/KeptWidgets.tsx", matches: /occlude\("kept-widget"\)/ }, // a widget kept on screen, only while its card overlaps a native page and the desktop lifts (labs.keepwidget)
  "frame/cueSheet.css": { holder: "frame/CueSheet.tsx", matches: /useOverlayHold\("cuesheet", open\)/ }, // the meeting plan beside its group in the sidebar (labs.cuesheet)
  "frame/welcomeTour.css": { holder: "frame/WelcomeTour.tsx", matches: /useOverlayHold\("welcome-tour"\)/ }, // the Replay tour's card and ring (flow ONB-15) while a tour runs
  "frame/firstHint.css": { holder: "frame/FirstHint.tsx", matches: /occlude\("first-hint"\)/ }, // a first-run hint (flow ONB-22), only while no free side was left and it covers a page
  "frame/pastedPerform.css": { holder: "frame/PastedPerform.tsx", matches: /useOverlayHold\("pasted-perform"\)/ }, // the hand on its way to a pasted line's button (labs.copycall)
  "frame/bringIn/drop.css": { why: "the outline over an empty pane while a file is held over it (frame/bringIn/Mount.tsx): an empty pane has no native page" },
  "frame/native.css": { why: "the occlusion pictures themselves" },
  "frame/unfold.css": { why: "Unfold (labs.unfold): the launch opening, played once as Mini starts and before any app page exists; a click or key skips it, and it is gone in about a second" },
  "frame/fledge.css": { why: "Fledge's lift-and-drop (labs.fledge): the app's icon flying from its pane to the Dock for under a second; it takes no pointer, and over a native page it may sit under it" },
  "frame/frameOpensOverlay.css": { why: "the ?perf=1 app-open table, a corner diagnostic: holding occlusion would swap the native pages being timed for pictures and skew the numbers, so over a native page it may sit under it" },
  "frame/approvalCard.css": { why: "the layer that \"See what Mini kept from web pages\" draws its sheet and confirm in, over the review dialog (pages/settings/StainKept.tsx): it draws nothing and takes no pointer itself; the kit Sheet and Dialog in it hold occlusion, as the review dialog under it does all along" },
  "frame/circleIt.css": { holder: "frame/CircleIt.tsx", matches: /useOverlayHold\("circleit", /, }, // Circle it's prompt while it asks (labs.circleit); the pen trace takes no pointer events and may sit under a native page
  "frame/pointerTail.css": { holder: "frame/PointerTail.tsx", matches: /useOverlayHold\("pointer-tail-steer"\)/ }, // the Steer box (labs.pointertail); its menu is the kit's Popover, and the folded tail takes no pointer but its own and may sit under a native page
  "frame/remoteHand.css": { why: "the remote hand's second cursor (labs.remotehand): a pointer that takes no pointer events; over a native page it may sit under it, and the hand never presses inside a page in a pane" },
  "frame/windowCaption.css": { why: "the window buttons on Windows, in the title bar where no native page is ever placed" },
  "frame/pop.css": { why: "the root of a pop-out window, which is the whole window" },
  "frame/voice/voice.css": { holder: "frame/voice/modeController.ts", matches: /occlude\(OCCLUSION_REASON\)/ },
  "frame/Frame.tsx": { why: "the first-run gate's skip button: onboarding has no native pages" },
  "frame/PopWindow.tsx": { why: "a zero-size hidden holder of frames" },
  "pages/onboarding/Recovery.tsx": { why: "a hidden zero-size iframe" },
};

describe("every fixed-position surface takes part in occlusion", () => {
  const withFixed = files.filter((f) => /position:\s*"?fixed/.test(readFileSync(f, "utf8")));

  it("knows every file that draws one", () => {
    const unknown = withFixed.map(rel).filter((r) => !(r in FIXED));
    expect(unknown, `These files draw a fixed-position surface that is not registered. If it can cover a native page it must call occlude() (or the kit's useOverlayHold) while open, and be listed in FIXED:\n${unknown.join("\n")}`).toEqual([]);
  });

  for (const [file, how] of Object.entries(FIXED)) {
    if (!("holder" in how)) continue;
    it(`${file} is held by ${how.holder}`, () => {
      expect(read(how.holder)).toMatch(how.matches);
    });
  }

  it("the island card, whose scrim is in styles.css, holds occlusion while open", () => {
    expect(read("frame/Frame.tsx")).toMatch(/islandOpen\.value \? occlude\("island"\)/);
  });

  it("the kit's overlays hold occlusion, and the shell installs the hold", () => {
    const kit = readFileSync(join(KIT, "components.tsx"), "utf8");
    for (const reason of ["dialog-backdrop", "sheet"]) expect(kit).toContain(`useOverlayHold("${reason}")`);
    expect(kit).toContain('useOverlayHold(onClose ? "menu-backdrop" : "menu")');
    expect(read("state/occlusion.ts")).toMatch(/setOverlayHold\(occlude\)/);
  });

  it("toasts hold occlusion while they overlap a native page", () => {
    expect(read("frame/Overlays.tsx")).toMatch(/occlude\("toast"\)/);
  });
});

describe("menus all go through the kit's Popover", () => {
  const tsx = files.filter((f) => f.endsWith(".tsx"));

  /** Opening tags of `<Popover …>` with their props (brace-aware, so `=>` inside a prop does not end the tag). */
  function popoverTags(src: string): string[] {
    const tags: string[] = [];
    let i = 0;
    while ((i = src.indexOf("<Popover", i)) >= 0) {
      let depth = 0, j = i + 8;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === "{") depth++;
        else if (c === "}") depth--;
        else if (c === ">" && depth === 0) break;
      }
      tags.push(src.slice(i, j + 1));
      i = j;
    }
    return tags;
  }

  it("every Popover can be dismissed (has onClose)", () => {
    const bad: string[] = [];
    for (const f of tsx) for (const t of popoverTags(readFileSync(f, "utf8"))) if (!/\bonClose=/.test(t)) bad.push(`${rel(f)}: ${t.slice(0, 80)}`);
    expect(bad).toEqual([]);
  });

  it("nobody draws a menu by hand", () => {
    // `[role="menu"]` is a selector that finds the kit's menus, not a menu.
    const hand = tsx.filter((f) => /(?<!\[)role="menu"/.test(readFileSync(f, "utf8"))).map(rel);
    // Overlays.tsx: the workspace list inside the move dialog (a list in a dialog, not a pop-up).
    expect(hand.filter((r) => r !== "frame/Overlays.tsx")).toEqual([]);
  });

  it("nobody draws a menu backdrop of their own (the kit's catches presses meant for app frames and pages)", () => {
    const own = tsx.filter((f) => /zIndex:\s*3[0-9]\b/.test(readFileSync(f, "utf8"))).map(rel);
    expect(own).toEqual([]);
  });

  it("the shell has no menu in a place with its own stacking context: they all render through the portal", () => {
    const kit = readFileSync(join(KIT, "components.tsx"), "utf8");
    expect(kit).toMatch(/export function Popover[\s\S]{0,200}<Portal>/);
  });
});

describe("the stacking order the menus rely on", () => {
  const css = readFileSync(join(KIT, "tokens.css"), "utf8");
  /** A layer's number: written out, or named by a `--z-*` token that tokens.css defines once. */
  const z = (sel: string) => {
    const value = new RegExp(`${sel.replace(/[.]/g, "\\.")}\\s*\\{[^}]*?z-index:\\s*([^;}]+)`).exec(css)?.[1]?.trim() ?? "";
    const token = /^var\((--z-[\w-]+)\)$/.exec(value)?.[1];
    return Number(token ? new RegExp(`${token}:\\s*(\\d+)`).exec(css)?.[1] : value);
  };

  it("a menu is above dialogs, sheets and the occlusion pictures, and its backdrop is just under it", () => {
    expect(z(".mini-menu")).toBeGreaterThan(z(".mini-dialog"));
    expect(z(".mini-menu")).toBeGreaterThan(z(".mini-scrim"));
    expect(z(".mini-menu")).toBeGreaterThan(61); // the palette
    expect(z(".mini-menu")).toBeGreaterThan(46); // frames of the sidebar sheet
    expect(z(".mini-menu-backdrop")).toBe(z(".mini-menu") - 1);
  });

  it("and below the toasts", () => {
    expect(z(".mini-menu")).toBeLessThan(z(".mini-toasts"));
  });
});
