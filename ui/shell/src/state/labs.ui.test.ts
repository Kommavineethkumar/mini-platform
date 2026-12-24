// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { appById, appInventoryRefresh, boot } from "./store";
import { readLab, AGENT_APP, CANVAS_APP, CAPITAL_APP, MOLDABLE_APP, PORTAL_APP, TERMINAL_APP, coreLabsFrom, LAB_APP_NAMES, LABS, labNeeds, labOn, SCHEDULE_APP, SYSMON_APP, BROWSER_APP, labWaitsOn, REMOTE_APP, VOICE_APP, BUILDER_APP, CREATIVE_APP } from "./labs";
import { LAB_MORE_WORDS } from "./labMoreWords";
import { ROW_IDS, SECTION_KEYWORDS } from "../pages/settings/search";
import { labRowId } from "../pages/settings/Labs";

describe("labs", () => {
  it("only skips the Stain read when a settled inventory confirms the Agent is absent", async () => {
    const stain = LABS.find((lab) => lab.id === "stain");
    if (!stain) throw new Error("Stain lab missing");
    const installed = vi.spyOn(appById.peek(), "has").mockReturnValue(false);
    const read = vi.spyOn(api, "settings").mockResolvedValue({ labsStain: true });
    const startup = vi.spyOn(boot, "peek").mockReturnValue({ state: "loading" });
    const refresh = vi.spyOn(appInventoryRefresh, "peek").mockReturnValue(undefined);
    try {
      expect(await readLab(stain)).toBe(true);
      startup.mockReturnValue({ state: "ready" });
      refresh.mockReturnValue({ context: undefined, kind: "checking" });
      expect(await readLab(stain)).toBe(true);
      refresh.mockReturnValue({ context: undefined, kind: "unavailable" });
      expect(await readLab(stain)).toBe(true);
      expect(read).toHaveBeenCalledTimes(3);

      refresh.mockReturnValue(undefined);
      read.mockClear();
      expect(await readLab(stain)).toBe(false);
      expect(read).not.toHaveBeenCalled();
      installed.mockReturnValue(true);
      expect(await readLab(stain)).toBe(true);
      expect(read).toHaveBeenCalledWith(AGENT_APP);
    } finally {
      refresh.mockRestore();
      startup.mockRestore();
      installed.mockRestore();
      read.mockRestore();
    }
  });

  it("a switch reads as the person's choice, or the lab's default when unset or malformed", () => {
    expect(labOn(undefined)).toBe(false);
    expect(labOn("true")).toBe(false);
    expect(labOn(1)).toBe(false);
    expect(labOn(true)).toBe(true);
    expect(labOn(undefined, true)).toBe(true);
    expect(labOn("false", true)).toBe(true);
    expect(labOn(false, true)).toBe(false);
    const dflt = { kin: true, point: true, pointlive: false, makeapp: false, paper: false, customs: false, touch: true, bar: true, baranswers: false, premended: true, recall: false, seams: false, gravity: true, tide: true, tidesnooze: false, tideline: false, copycall: false, hyper: false, cairn: false, journal: false, receipt: true, pair: false, talkpoint: false, mise: false, moving: false, tape: false, wipe: false, leash: false, desktop: false, backdrop: false, a11ypreview: true, seasons: false, glance: false, glide: false, agentids: false, reel: false, quiet: false, zoomout: false, rim: false, rehearse: false, fifteen: false, intenttile: false, kind: false, cables: false, nextthing: false, door: false, dashwrite: false, materials: false, focusdim: false, lanes: false, deskhour: false, sayit: false, grow: false, recdo: false, surface: false, fork: false, tabletrooms: false, sayland: false, chromeond: false, remotehand: false, circleit: false, baton: false, desktab: false, commons: false, pointertail: false, cuesheet: false, drift: false, attention: false, islandcc: false, runcard: false, phonetoday: false, street: false, phoneshell: false, libblocked: false, addonperf: false, enginesites: false, closedtabs: false, sitecards: false, pieces: false, librollback: false, typedfields: false, wentto: false, sendplace: false, molt: false, unfold: false, projects: false, projectevents: false, pagesacross: false, otherschedules: false, tilt: false, fledge: false, tabcards: false, winpicture: false, siteswait: false, widgetglance: false, keepwidget: false, acrossday: false, keptonhome: false };
    expect(coreLabsFrom(undefined)).toEqual(dflt);
    expect(coreLabsFrom({})).toEqual(dflt);
  });

  it("only fully working labs are on by default, and each can be turned off", () => {
    expect(LABS.filter((l) => l.defaultOn).map((l) => l.id)).toEqual(["kin", "point", "touch", "bar", "premended", "gravity", "tide", "receipt", "a11ypreview", "nocode"]);
    expect(coreLabsFrom({ "labs.bar": false, labs: { touch: false } })).toMatchObject({ bar: false, touch: false, point: true });
  });

  it("names the app an app lab needs when it is not installed, and nothing while apps are loading", () => {
    const canvasLab = LABS.find((l) => l.switch.kind === "app" && l.switch.app === CANVAS_APP)!;
    const coreLab = LABS.find((l) => l.switch.kind === "core")!;
    expect(labNeeds(canvasLab, new Set([AGENT_APP]))).toBe("Canvas");
    expect(labNeeds(canvasLab, new Set([CANVAS_APP]))).toBeNull();
    expect(labNeeds(canvasLab, null)).toBeNull();
    expect(labNeeds(coreLab, new Set())).toBeNull();
    // Policy you can read lives in the Portal app and keeps its switch there, off by default.
    const policyRead = LABS.find((l) => l.id === "policyread")!;
    expect(policyRead.switch).toEqual({ kind: "app", app: PORTAL_APP, key: "labsPolicyRead" });
    expect(policyRead.defaultOn).toBeUndefined();
    expect(labNeeds(policyRead, new Set([AGENT_APP]))).toBe("Portal");
    // Co-pilot terminal lives in the Terminal app and keeps its switch there, off by default.
    const copilot = LABS.find((l) => l.id === "copilot")!;
    expect(copilot.switch).toEqual({ kind: "app", app: TERMINAL_APP, key: "labsCopilot" });
    expect(copilot.defaultOn).toBeUndefined();
    expect(labNeeds(copilot, new Set([AGENT_APP]))).toBe("Terminal");
    expect(labNeeds(copilot, new Set([TERMINAL_APP]))).toBeNull();
    // Drop files to paste paths lives in the Terminal app too, its switch there, off by default.
    const termdrop = LABS.find((l) => l.id === "termdrop");
    if (!termdrop) throw new Error("no termdrop lab");
    expect(termdrop.switch).toEqual({ kind: "app", app: TERMINAL_APP, key: "labsTermDrop" });
    expect(termdrop.defaultOn).toBeUndefined();
    expect(labNeeds(termdrop, new Set([AGENT_APP]))).toBe("Terminal");
    expect(labNeeds(termdrop, new Set([TERMINAL_APP]))).toBeNull();
    // Capital in plain sentences lives in the Capital app and keeps its switch there, off by default.
    const words = LABS.find((l) => l.id === "capitalwords")!;
    expect(words.switch).toEqual({ kind: "app", app: CAPITAL_APP, key: "labsCapitalWords" });
    expect(words.defaultOn).toBeUndefined();
    expect(labNeeds(words, new Set([AGENT_APP]))).toBe("Capital");
    expect(labNeeds(words, new Set([CAPITAL_APP]))).toBeNull();
    // System Monitor as a pond lives in System Monitor and keeps its switch there, off by default.
    const pond = LABS.find((l) => l.id === "pond");
    expect(pond?.switch).toEqual({ kind: "app", app: SYSMON_APP, key: "labsPond" });
    expect(pond?.defaultOn).toBeUndefined();
    // The org at a glance lives in the Portal app and keeps its switch there, off by default.
    const floor = LABS.find((l) => l.id === "floor");
    expect(floor?.switch).toEqual({ kind: "app", app: PORTAL_APP, key: "labsFloor" });
    expect(floor?.defaultOn).toBeUndefined();
    if (floor) expect(labNeeds(floor, new Set([AGENT_APP]))).toBe("Portal");
    if (!pond) return;
    expect(labNeeds(pond, new Set([AGENT_APP]))).toBe("System Monitor");
    expect(labNeeds(pond, new Set([SYSMON_APP]))).toBeNull();
    // Moldable by talking lives in Moldable and keeps its switch there, off by default.
    const mold = LABS.find((l) => l.id === "moldtalk");
    expect(mold?.switch).toEqual({ kind: "app", app: MOLDABLE_APP, key: "labsMoldTalk" });
    expect(mold?.defaultOn).toBeUndefined();
    if (!mold) return;
    expect(labNeeds(mold, new Set([AGENT_APP]))).toBe("Moldable");
    expect(labNeeds(mold, new Set([MOLDABLE_APP]))).toBeNull();
    // Pocket Mini lives in Remote's phone view and keeps its switch there, off by default.
    const pocket = LABS.find((l) => l.id === "pocket");
    expect(pocket?.switch).toEqual({ kind: "app", app: REMOTE_APP, key: "labsPocket" });
    expect(pocket?.defaultOn).toBeUndefined();
    if (!pocket) return;
    expect(labNeeds(pocket, new Set([AGENT_APP]))).toBe("Remote");
    expect(labNeeds(pocket, new Set([REMOTE_APP]))).toBeNull();
  });

  it("The night crew lives in the Agent, keeps its switch there and is off by default", () => {
    const crew = LABS.find((l) => l.id === "nightcrew");
    if (!crew) throw new Error("no nightcrew lab");
    expect(crew).toMatchObject({ name: "Overnight tasks for helpers", switch: { kind: "app", app: AGENT_APP, key: "labsNightCrew" } });
    expect(crew.defaultOn).toBeUndefined();
    expect(labNeeds(crew, new Set([BROWSER_APP]))).toBe("Agent");
    expect(labNeeds(crew, new Set([AGENT_APP]))).toBeNull();
  });

  it("The worktree setup file lives in the Agent, keeps its switch there and is off by default", () => {
    const seed = LABS.find((l) => l.id === "worktreeseed");
    if (!seed) throw new Error("no worktreeseed lab");
    expect(seed).toMatchObject({ name: "Worktree setup file", where: "Agent: New worktree thread", switch: { kind: "app", app: AGENT_APP, key: "labsWorktreeSeed" } });
    expect(seed.defaultOn).toBeUndefined();
    expect(labNeeds(seed, new Set([BROWSER_APP]))).toBe("Agent");
    expect(labNeeds(seed, new Set([AGENT_APP]))).toBeNull();
  });

  it("Hands on the desk is a core switch the host reads as labs.desktop, off by default, and needs no app", () => {
    const desk = LABS.find((l) => l.id === "desktop");
    if (!desk) throw new Error("no desktop lab");
    expect(desk).toMatchObject({ name: "Use other programs, with your OK", where: "App requests", switch: { kind: "core", key: "labs.desktop" } });
    expect(desk.defaultOn).toBeUndefined();
    expect(labNeeds(desk, new Set())).toBeNull();
    expect(coreLabsFrom({}).desktop).toBe(false);
    expect(coreLabsFrom({ "labs.desktop": true }).desktop).toBe(true);
  });

  it("Chrome on demand is a core switch, off by default, and needs no app", () => {
    const cod = LABS.find((l) => l.id === "chromeond");
    if (!cod) throw new Error("no chromeond lab");
    expect(cod).toMatchObject({ name: "Hide the top bar while you work", switch: { kind: "core", key: "labs.chromeond" } });
    expect(cod.defaultOn).toBeUndefined();
    expect(cod.alsoNeeds).toBeUndefined();
    expect(coreLabsFrom({ "labs.chromeond": true }).chromeond).toBe(true);
  });

  it("Circle it is a core switch, off by default, whose arrows and scribbles build on Patch cables", () => {
    const ink = LABS.find((l) => l.id === "circleit");
    if (!ink) throw new Error("no circleit lab");
    expect(ink).toMatchObject({ name: "Pen strokes as commands", switch: { kind: "core", key: "labs.circleit" }, alsoNeeds: "cables", alsoNeedsFor: "arrows and scribbles" });
    expect(ink.defaultOn).toBeUndefined();
    expect(labWaitsOn(ink, { circleit: true, cables: false })?.name).toBe("Connect two panes");
    expect(labWaitsOn(ink, { circleit: true, cables: true })).toBeNull();
    expect(coreLabsFrom({ "labs.circleit": true }).circleit).toBe(true);
  });

  it("Pointer tail is a core switch, off by default, and needs no app", () => {
    const tail = LABS.find((l) => l.id === "pointertail");
    if (!tail) throw new Error("no pointertail lab");
    expect(tail).toMatchObject({ name: "Running work beside the pointer", switch: { kind: "core", key: "labs.pointertail" } });
    expect(tail.defaultOn).toBeUndefined();
    expect(tail.alsoNeeds).toBeUndefined();
    expect(labNeeds(tail, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.pointertail": true }).pointertail).toBe(true);
    expect(coreLabsFrom({}).pointertail).toBe(false);
  });

  it("One island as a controller is a core switch, off by default, and needs no app", () => {
    const cc = LABS.find((l) => l.id === "islandcc");
    if (!cc) throw new Error("no islandcc lab");
    expect(cc).toMatchObject({ name: "Controls in the island", switch: { kind: "core", key: "labs.islandcc" } });
    expect(cc.defaultOn).toBeUndefined();
    expect(cc.alsoNeeds).toBeUndefined();
    expect(labNeeds(cc, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.islandcc": true }).islandcc).toBe(true);
    expect(coreLabsFrom({}).islandcc).toBe(false);
  });

  it("Widgets at a glance is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "widgetglance");
    if (!lab) throw new Error("no widgetglance lab");
    expect(lab).toMatchObject({ name: "Widgets at a glance", switch: { kind: "core", key: "labs.widgetglance" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.widgetglance": true }).widgetglance).toBe(true);
    expect(SECTION_KEYWORDS.labs).toContain("Widgets at a glance");
    expect(ROW_IDS.labs?.["widgets at a glance"]).toBe(labRowId("widgetglance"));
    expect(ROW_IDS.labs?.["all widgets"]).toBe(labRowId("widgetglance"));
  });

  it("Keep things on Home is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "keptonhome");
    expect(lab).toMatchObject({ name: "Keep things on Home", switch: { kind: "core", key: "labs.keptOnHome" } });
    expect(lab?.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.keptOnHome": true }).keptonhome).toBe(true);
    expect(ROW_IDS.labs?.["keep things on home"]).toBe(labRowId("keptonhome"));
    expect(ROW_IDS.labs?.["keep on home"]).toBe(labRowId("keptonhome"));
  });

  it("Today across your workspaces is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "acrossday");
    expect(lab).toMatchObject({ name: "Today across your workspaces", switch: { kind: "core", key: "labs.acrossDay" } });
    expect(lab?.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.acrossDay": true }).acrossday).toBe(true);
    expect(SECTION_KEYWORDS.labs).toContain("Today across your workspaces");
    expect(ROW_IDS.labs?.["today across your workspaces"]).toBe(labRowId("acrossday"));
    expect(ROW_IDS.labs?.["events in all my workspaces"]).toBe(labRowId("acrossday"));
  });

  it("Keep a widget on screen is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "keepwidget");
    expect(lab).toMatchObject({ name: "Keep a widget on screen", switch: { kind: "core", key: "labs.keepwidget" } });
    expect(lab?.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.keepwidget": true }).keepwidget).toBe(true);
    expect(ROW_IDS.labs?.["floating widget"]).toBe(labRowId("keepwidget"));
  });

  it("Molt is a core switch, off by default, just before This site does not allow embedding, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "molt");
    if (!lab) throw new Error("no molt lab");
    expect(lab).toMatchObject({ name: "Update open apps in place", switch: { kind: "core", key: "labs.molt" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "framerefused") - 1);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(SECTION_KEYWORDS.labs).toContain("Molt");
    expect(ROW_IDS.labs?.["update in place"]).toBe(labRowId("molt"));
  });

  it("Tiles that lean is a core switch, off by default, just before Unfold, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "tilt");
    if (!lab) throw new Error("no tilt lab");
    expect(lab).toMatchObject({ name: "Tiles that lean", switch: { kind: "core", key: "labs.tilt" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "unfold") - 1);
    expect(coreLabsFrom({ "labs.tilt": true }).tilt).toBe(true);
    expect(coreLabsFrom({}).tilt).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("Tiles that lean");
    expect(ROW_IDS.labs?.["tiles that lean"]).toBe(labRowId("tilt"));
  });

  it("Unfold is a core switch, off by default, just before the trail labs, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "unfold");
    if (!lab) throw new Error("no unfold lab");
    expect(lab).toMatchObject({ name: "Opening and icon animation", switch: { kind: "core", key: "labs.unfold" } });
    expect(lab.defaultOn).toBeUndefined();
    // Preview cards for tabs (from the tab branch) sits between Unfold and the trail labs.
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "trailcanvas") - 2);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.unfold": true }).unfold).toBe(true);
    expect(coreLabsFrom({}).unfold).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("Unfold");
    expect(ROW_IDS.labs?.["opening animation"]).toBe(labRowId("unfold"));
    expect(ROW_IDS.labs?.["opening and icon animation"]).toBe(labRowId("unfold"));
  });

  it("Fledge is a core switch, off by default, just before Tiles that lean, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "fledge");
    if (!lab) throw new Error("no fledge lab");
    expect(lab).toMatchObject({ name: "Open a pane as its own app", switch: { kind: "core", key: "labs.fledge" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "tilt") - 1);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.fledge": true }).fledge).toBe(true);
    expect(coreLabsFrom({}).fledge).toBe(false);
    for (const w of ["Fledge", "Open as an app", "Own app", "Standalone app", "Dock icon", "App in the Dock"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("fledge"));
    }
  });

  it("This site does not allow embedding lives in the Browser, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "framerefused");
    if (!lab) throw new Error("no framerefused lab");
    expect(lab).toMatchObject({ name: "This site does not allow embedding", switch: { kind: "app", app: BROWSER_APP, key: "labsFrameRefused" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "droplet") - 1);
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "molt") + 1);
    expect(labNeeds(lab, new Set())).toBe("Browser");
    expect(labNeeds(lab, new Set([BROWSER_APP]))).toBeNull();
    expect(SECTION_KEYWORDS.labs).toContain("This site does not allow embedding");
    expect(ROW_IDS.labs?.["this site does not allow embedding"]).toBe(labRowId("framerefused"));
  });

  it("Translate a page lives in the Browser, off by default, says where the text goes, and is found in Settings", () => {
    const lab = LABS.find((l) => l.id === "translate");
    if (!lab) throw new Error("no translate lab");
    expect(lab).toMatchObject({ name: "Translate a page", switch: { kind: "app", app: BROWSER_APP, key: "labsTranslate" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.sentence).toContain("goes to the AI model you connected");
    for (const w of ["Translate page", "Translation"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("translate"));
    }
  });

  it("Liquid selection bar lives in Canvas, off by default, just before Fan out, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "droplet");
    if (!lab) throw new Error("no droplet lab");
    expect(lab).toMatchObject({ name: "Liquid selection bar", switch: { kind: "app", app: CANVAS_APP, key: "labsDroplet" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(LABS[LABS.indexOf(lab) + 1]?.id).toBe("fanout");
    expect(labNeeds(lab, new Set())).toBe("Canvas");
    expect(labNeeds(lab, new Set([CANVAS_APP]))).toBeNull();
    expect(SECTION_KEYWORDS.labs).toContain("Liquid selection bar");
    expect(ROW_IDS.labs?.["liquid selection bar"]).toBe(labRowId("droplet"));
  });

  it("Fan out lives in Builder and Fan out from Creative in Creative, both off by default, side by side, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "fanout");
    const creative = LABS.find((l) => l.id === "fanoutcreative");
    if (!lab || !creative) throw new Error("no fan out labs");
    expect(lab).toMatchObject({ name: "Fan out", switch: { kind: "app", app: BUILDER_APP, key: "labsFanOut" } });
    expect(creative).toMatchObject({ name: "Fan out from Creative", switch: { kind: "app", app: CREATIVE_APP, key: "labsFanOut" } });
    for (const l of [lab, creative]) expect(l.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(creative.alsoNeeds).toBe("fanout");
    expect(LABS.slice(LABS.indexOf(lab), LABS.indexOf(lab) + 2)).toEqual([lab, creative]);
    expect(labNeeds(lab, new Set())).toBe("Builder");
    expect(labNeeds(creative, new Set([BUILDER_APP]))).toBe("Creative");
    expect(SECTION_KEYWORDS.labs).toContain("Fan out");
    expect(ROW_IDS.labs?.["fan out"]).toBe(labRowId("fanout"));
    expect(ROW_IDS.labs?.["fan out in builder"]).toBe(labRowId("fanoutcreative"));
  });
  it("Where work has been has a switch in each of Canvas, Creative and Builder, all off by default, last in the list, and found in Settings", () => {
    const ids = ["trailcanvas", "trailcreative", "trailbuilder"] as const;
    const labs = ids.map((id) => LABS.find((l) => l.id === id));
    expect(LABS.slice(-3)).toEqual(labs);
    expect(labs.map((l) => l?.switch)).toEqual([
      { kind: "app", app: CANVAS_APP, key: "labsTrail" }, { kind: "app", app: CREATIVE_APP, key: "labsTrail" }, { kind: "app", app: BUILDER_APP, key: "labsTrail" },
    ]);
    for (const l of labs) { expect(l?.defaultOn).toBeUndefined(); expect(l?.alsoNeeds).toBeUndefined(); }
    expect(SECTION_KEYWORDS.labs).toContain("Where work has been");
    expect(ROW_IDS.labs?.trail).toBe(labRowId("trailcanvas"));
    expect(ROW_IDS.labs?.["where work has been in creative"]).toBe(labRowId("trailcreative"));
    expect(ROW_IDS.labs?.["where work has been in builder"]).toBe(labRowId("trailbuilder"));
  });
  it("Open asks has a Creative switch, off by default, and is found in Settings", () => {
    const lab = LABS.find((l) => l.id === "asks");
    expect(lab?.switch).toEqual({ kind: "app", app: CREATIVE_APP, key: "labsAsks" });
    expect(lab?.defaultOn).toBeUndefined();
    expect(SECTION_KEYWORDS.labs).toContain("Open asks");
    expect(ROW_IDS.labs?.["open asks"]).toBe(labRowId("asks"));
    expect(ROW_IDS.labs?.["ask for help"]).toBe(labRowId("asks"));
  });


  it("JSON and number ranges in app settings is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "typedfields");
    if (!lab) throw new Error("no typedfields lab");
    expect(lab).toMatchObject({ name: "JSON and number ranges in app settings", switch: { kind: "core", key: "labs.typedfields" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "molt") - 1);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.typedfields": true }).typedfields).toBe(true);
    expect(coreLabsFrom({}).typedfields).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("JSON and number ranges in app settings");
    expect(ROW_IDS.labs?.["json and number ranges in app settings"]).toBe(labRowId("typedfields"));
  });

  it("Preview cards for tabs is a core switch, off by default, just before the trail switches, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "tabcards");
    if (!lab) throw new Error("no tabcards lab");
    expect(lab).toMatchObject({ name: "Preview cards for tabs", switch: { kind: "core", key: "labs.tabcards" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(LABS[LABS.length - 4]).toBe(lab);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.tabcards": true }).tabcards).toBe(true);
    expect(coreLabsFrom({}).tabcards).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("Preview cards for tabs");
    expect(ROW_IDS.labs?.["preview cards for tabs"]).toBe(labRowId("tabcards"));
  });

  it("Live cards for websites is a core switch, off by default, in the sidebar's group, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "sitecards");
    if (!lab) throw new Error("no sitecards lab");
    expect(lab).toMatchObject({ name: "Live cards for websites", switch: { kind: "core", key: "labs.sitecards" }, place: "sidebar" });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.sitecards": true }).sitecards).toBe(true);
    expect(coreLabsFrom({}).sitecards).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("Live cards for websites");
    expect(ROW_IDS.labs?.["live cards for websites"]).toBe(labRowId("sitecards"));
  });

  it("Live pieces of websites is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "pieces");
    expect(lab).toMatchObject({ name: "Live pieces of websites", switch: { kind: "core", key: "labs.pieces" } });
    expect(lab?.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.pieces": true }).pieces).toBe(true);
    expect(coreLabsFrom({}).pieces).toBe(false);
    expect(SECTION_KEYWORDS.labs).toContain("Live pieces of websites");
    expect(ROW_IDS.labs?.["live pieces of websites"]).toBe(labRowId("pieces"));
  });

  it("Make an app from this is a core switch, off by default, in Builder's group, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "makeapp");
    if (!lab) throw new Error("no makeapp lab");
    expect(lab).toMatchObject({ name: "Make an app from this", switch: { kind: "core", key: "labs.makeapp" }, place: "dev.mini.builder" });
    expect(lab.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.makeapp": true }).makeapp).toBe(true);
    expect(coreLabsFrom({}).makeapp).toBe(false);
    expect(ROW_IDS.labs?.["make an app from this"]).toBe(labRowId("makeapp"));
  });

  it("Your events from other workspaces is a core switch, off by default, in Schedule's group, and says who sees them", () => {
    const lab = LABS.find((l) => l.id === "otherschedules");
    if (!lab) throw new Error("no otherschedules lab");
    expect(lab).toMatchObject({ name: "Your events from other workspaces", switch: { kind: "core", key: "labs.otherSchedules" }, place: SCHEDULE_APP });
    expect(lab.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.otherSchedules": true }).otherschedules).toBe(true);
    expect(coreLabsFrom({}).otherschedules).toBe(false);
    for (const said of ["Only you see them", "only on this device", "nothing is copied", "people in this workspace don't see them", "the Agent is not told"]) expect(lab.sentence).toContain(said);
    for (const w of ["Your events from other workspaces", "Other schedules"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("otherschedules"));
    }
  });

  it("Events in projects is a core switch beside Projects, off by default, needs it, and says who is not told", () => {
    const lab = LABS.find((l) => l.id === "projectevents");
    if (!lab) throw new Error("no projectevents lab");
    expect(lab).toMatchObject({ name: "Events in projects", switch: { kind: "core", key: "labs.projectEvents" }, place: "sidebar", alsoNeeds: "projects" });
    expect(lab.defaultOn).toBeUndefined();
    expect(LABS[LABS.indexOf(lab) - 1]?.id).toBe("projects");
    expect(coreLabsFrom({ "labs.projectEvents": true }).projectevents).toBe(true);
    expect(labWaitsOn(lab, { projectevents: true, projects: false })?.name).toBe("Projects");
    for (const said of ["It stays on this device", "nobody else sees", "the Agent is not told", "It needs Projects to be on"]) expect(lab.sentence).toContain(said);
    expect(lab.sentence.length).toBeLessThanOrEqual(320);
    for (const w of ["Events in projects", "Add an event to a project"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("projectevents"));
    }
  });

  it("Roll back a new version is a core switch, off by default, and needs no app", () => {
    const lab = LABS.find((l) => l.id === "librollback");
    if (!lab) throw new Error("no librollback lab");
    expect(lab).toMatchObject({ name: "Roll back a new version", switch: { kind: "core", key: "labs.librollback" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.alsoNeeds).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "typedfields") - 1);
    expect(labNeeds(lab, new Set())).toBeNull();
    expect(coreLabsFrom({ "labs.librollback": true }).librollback).toBe(true);
    expect(coreLabsFrom({}).librollback).toBe(false);
  });

  it("Narrate each step lives in Voice, off by default, and is found by its words in Settings", () => {
    const lab = LABS.find((l) => l.id === "stepnarrate");
    if (!lab) throw new Error("no stepnarrate lab");
    expect(lab).toMatchObject({ name: "Narrate each step", switch: { kind: "app", app: VOICE_APP, key: "labsNarrateSteps" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(LABS.indexOf(lab)).toBe(LABS.findIndex((l) => l.id === "librollback") - 1);
    expect(labNeeds(lab, new Set([AGENT_APP]))).toBe("Voice");
    expect(labNeeds(lab, new Set([VOICE_APP]))).toBeNull();
    expect(SECTION_KEYWORDS.labs).toContain("Narrate each step");
    expect(ROW_IDS.labs?.["narrate each step"]).toBe(labRowId("stepnarrate"));
  });

  it("shows every app a lab lives in by its name, never by its id", () => {
    const appLabs = LABS.filter((l) => l.switch.kind === "app");
    expect(appLabs.length).toBeGreaterThan(0);
    for (const lab of appLabs) {
      if (lab.switch.kind !== "app") continue;
      const name = (LAB_APP_NAMES as Record<string, string | undefined>)[lab.switch.app];
      expect(name, `${lab.id} lives in ${lab.switch.app}, which has no name to show`).toBeTruthy();
      expect(name).not.toContain("dev.mini.");
      expect(labNeeds(lab, new Set())).toBe(name);
    }
    const creative = LABS.find((l) => l.id === "doorwaycreative");
    expect(creative && labNeeds(creative, new Set([AGENT_APP]))).toBe("Creative");
  });

  it("Fill in your details lives in the Browser, off by default, and found in Settings by the words people use", () => {
    const lab = LABS.find((l) => l.id === "filldetails");
    if (!lab) throw new Error("no filldetails lab");
    expect(lab).toMatchObject({ name: "Fill in your details", switch: { kind: "app", app: BROWSER_APP, key: "labsDetails" } });
    expect(lab.defaultOn).toBeUndefined();
    for (const w of ["Fill in your details", "Autofill", "Fill forms", "Address in forms"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("filldetails"));
    }
  });

  it("Compare pages lives in the Browser, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "comparepages");
    if (!lab) throw new Error("no comparepages lab");
    // "compare" is Builder's own lab.
    expect(lab).toMatchObject({ name: "Compare pages", switch: { kind: "app", app: BROWSER_APP, key: "labsComparePages" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(labNeeds(lab, new Set())).toBe("Browser");
    for (const w of ["Compare pages", "Compare tabs"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("comparepages"));
    }
  });

  it("Say no to cookie notices lives in the Browser, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "cookienotices");
    expect(lab).toMatchObject({ name: "Say no to cookie notices", switch: { kind: "app", app: BROWSER_APP, key: "labsNotices" } });
    expect(lab?.defaultOn).toBeUndefined();
    for (const w of ["Say no to cookie notices", "Cookie banners", "Reject cookies"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("cookienotices"));
    }
  });

  it("Dark websites lives in the Browser, off by default, says what it leaves alone, and is found in Settings", () => {
    const lab = LABS.find((l) => l.id === "darkpages");
    if (!lab) throw new Error("no darkpages lab");
    expect(lab).toMatchObject({ name: "Dark websites", switch: { kind: "app", app: BROWSER_APP, key: "labsDarkPages" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.sentence).toContain("photos and videos are not changed");
    expect(labNeeds(lab, new Set())).toBe("Browser");
    for (const w of ["Dark websites", "Dark page"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("darkpages"));
    }
  });

  it("reads core switches flat or nested", () => {
    expect(coreLabsFrom({ "labs.kin": true })).toMatchObject({ kin: true, paper: false, recall: false });
    expect(coreLabsFrom({ labs: { customs: true } })).toMatchObject({ kin: true, customs: true, paper: false });
  });

  it("Pages across workspaces is a core switch, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "pagesacross");
    expect(lab).toMatchObject({ name: "Pages across workspaces", switch: { kind: "core", key: "labs.pagesacross" }, place: "sidebar" });
    expect(lab?.defaultOn).toBeUndefined();
    expect(coreLabsFrom({ "labs.pagesacross": true }).pagesacross).toBe(true);
    expect(SECTION_KEYWORDS.labs).toContain("Pages across workspaces");
    expect(ROW_IDS.labs?.["move tabs to another workspace"]).toBe(labRowId("pagesacross"));
  });

  it("History by workspace lives in the Browser, off by default, says who cannot read it, and is found in Settings", () => {
    const lab = LABS.find((l) => l.id === "workspacehistory");
    if (!lab) throw new Error("no workspacehistory lab");
    expect(lab).toMatchObject({ name: "History by workspace", switch: { kind: "app", app: BROWSER_APP, key: "labsWorkspaceHistory" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(lab.sentence).toContain("No Agent or other app can read which workspace a page was opened in");
    expect(labNeeds(lab, new Set())).toBe("Browser");
    for (const w of ["History by workspace", "Pages from this workspace"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("workspacehistory"));
    }
  });

  it("has unique ids and switch keys in the hub's ranking order", () => {
<<<<<<< HEAD
    expect(LABS.map((l) => l.id)).toEqual(["stain", "hands", "kin", "point", "pointlive", "paper", "customs", "touch", "bar", "baranswers", "premended", "lookagain", "recall", "seams", "wentto", "sendplace", "gravity", "askwhere", "replay", "tide", "tidesnooze", "tideline", "copycall", "hyper", "cairn", "journal", "receipt", "pair", "stream", "gathered", "talkpoint", "mise", "moving", "tape", "shades", "tagbots", "crew", "helperstory", "annotate", "wipe", "review", "diagram", "boardtalk", "flow", "lantern", "ports", "loops", "tallies", "sprout", "turn", "borrow", "cursorchat", "laser", "edgemarks", "follow", "spotlight", "rollcall", "framehop", "mapfaces", "cheer", "peek", "boardtimer", "measure", "focusframe", "dotvote", "tidyup", "boardfind", "listnotes", "outandback", "speakernotes", "boardtime", "boardthings", "porthole", "leash", "desktop", "backdrop", "setuptalk", "a11ypreview", "downloads", "seasons", "glance", "glide", "nocode", "firstlook", "agentids", "reel", "zoom", "readerzoom", "study", "studyreview", "pdfchanges", "keyfacts", "termsexplained", "pagebeside", "copytable", "pdfreferences", "readaloud", "formblanks", "chaptertime", "pdfreviewmarks", "teammarks", "phonepresent", "passon", "readto", "learnwords", "pdfechoes", "tablemath", "papertag", "keepdates", "reviewthrough", "cutout", "fillsign", "coverpdf", "quiet", "zoomout", "rim", "typeset", "rehearse", "doorway", "doorwaycreative", "livedoor", "invite", "faces", "teamspace", "sessionlooks", "lightup", "draw", "catchmeup", "undotogether", "catchup", "activity", "hostnotes", "pins", "reactions", "livenotify", "pointers", "stacks", "creativesound", "creativeprofile", "stickers", "marks", "actionitems", "steady", "present", "round", "welcome", "warmups", "reveal", "play", "occasions", "overdays", "helper", "hostplan", "followhost", "givefloor", "namesoff", "templates", "holdmove", "launchcard", "lanelife", "thumbreach", "lobby", "crmotion", "together", "sorttogether", "wrapupcreative", "kudos", "tactile", "buildalong", "boardmap", "mediacards", "remix", "asks", "huddle", "breakout", "rewind", "park", "agree", "coins", "calmroom", "decide", "cardlinks", "tipscreative", "games", "pour", "pourcreative", "creativecommands", "pourbuilder", "fifteen", "intenttile", "policyread", "kind", "xray", "cables", "nextthing", "copilot", "capitalwords", "plandayhours", "fillhours", "hourtargets", "river", "wrapup", "lookcloser", "calmboard", "dayparts", "weekahead", "leftoff", "blockersstay", "healthweeks", "roundup", "whosin", "sayitshort", "whatholds", "saidanddone", "nexttotasks", "walkboard", "whohasroom", "quietcards", "sinceyou", "tasksfromlist", "columnroom", "severaltasks", "dueahead", "plantoday", "taskseverywhere", "inboxbrief", "walkcheckin", "herealready", "comesround", "messagesbrief", "focustasks", "parkthought", "besthours", "nextstep", "blockplan", "quietdial", "siteswait", "plannednext", "focusgoal", "findtime", "holdfocus", "secondclock", "typeevent", "dayload", "endearly", "sharefree", "everyonesday", "notetodos", "newsshort", "fittasks", "otherschedules", "repeatweek", "appdates", "datetime", "datedone", "weekwent", "workhours", "daysaway", "bring", "getready", "earliertimes", "afterwards", "during", "nextSteps", "findSaid", "catchUp", "eventtasks", "pointSets", "todos", "todaynote", "quickinsert", "outline", "findnote", "relatednotes", "noteconnections", "followup", "notetables", "tableask", "asknotes", "notetemplates", "keptlists", "notepictures", "picknotes", "tidytags", "noteparts", "noteformat", "livemarks", "bringback", "movewords", "notecards", "gothrough", "printnote", "teamnote", "reword", "notecomments", "notereads", "todowho", "filepreviews", "filetables", "pickseveral", "filespace", "comparefiles", "foldernote", "filenames", "filetree", "filesgit", "sharedfiles", "clearcopies", "askfolder", "editpicture", "morekinds", "filefinder", "fileflags", "foldersetup", "newhere", "foldercheckpoint", "picturesready", "zipfiles", "cleanpapers", "lookphotos", "pdfpages", "filestory", "filestable", "smallpdf", "grid", "parts", "bothviews", "filechanges", "gitchanges", "codeleftoff", "branchwork", "runerrors", "twofiles", "fileproblems", "codehelp", "replacefiles", "jsonview", "logview", "database", "filelines", "linecomments", "edittogether", "codeguides", "commitfiles", "runandfix", "findnames", "notebook", "door", "dashwrite", "materials", "focusdim", "pond", "lanes", "deskhour", "sayit", "grow", "floor", "recdo", "routineweek", "rundetail", "recipefile", "stepfails", "recipeideas", "recipeshere", "pagewatch", "recipewhen", "sentenceapp", "surface", "moldtalk", "rewrite", "fork", "wakelater", "tabletrooms", "sayland", "pocket", "nightcrew", "worktreeseed", "chromeond", "remotehand", "circleit", "baton", "desktab", "commons", "pointertail", "cuesheet", "drift", "attention", "exthole", "designpick", "practice", "pagechecks", "pagecalls", "testrows", "testcompare", "testwatch", "testpretend", "testagent", "comparepages", "pagelinks", "sametab", "cookienotices", "darkpages", "filldetails", "workspacehistory", "pagemarkup", "pageguide", "collectpage", "islandcc", "widgetglance", "acrossday", "keptonhome", "keepwidget", "runcard", "phonetoday", "street", "phoneshell", "termdrop", "cmdlist", "openerrors", "afterfail", "stickycmd", "localsite", "outputfilter", "coversecrets", "termsetups", "sessionnote", "scripts", "repeatrun", "termsay", "runtime", "notesteps", "termcard", "libblocked", "addonperf", "enginesites", "genui", "comparesources", "rapid", "pointat", "compare", "words", "look", "ideas", "another", "carryapp", "apppics", "appnotes", "otherways", "versions", "askabout", "appsends", "appopens", "appsources", "apprealpreview", "allsizes", "lineup", "wherechanged", "watchwork", "plansteps", "timesplit", "planactual", "costsplit", "awayrecap", "spendpace", "liveboard", "outsideboards", "boardkits", "projects", "projectevents", "pagesacross", "closedtabs", "player", "sitecards", "pieces", "makeapp", "translate", "stepnarrate", "librollback", "typedfields", "molt", "framerefused", "droplet", "fanout", "fanoutcreative", "liveahead", "elsewhere", "take", "togetherbuilder", "winpicture", "heard", "livewindow", "livewindownotes", "fledge", "tilt", "unfold", "tabcards", "trailcanvas", "trailcreative", "trailbuilder"]);
=======
    expect(LABS.map((l) => l.id)).toEqual(["stain", "hands", "kin", "point", "pointlive", "paper", "customs", "touch", "bar", "baranswers", "premended", "lookagain", "recall", "seams", "wentto", "sendplace", "gravity", "askwhere", "replay", "tide", "tidesnooze", "tideline", "copycall", "hyper", "cairn", "journal", "receipt", "pair", "stream", "gathered", "talkpoint", "mise", "moving", "tape", "shades", "tagbots", "crew", "helperstory", "annotate", "wipe", "review", "diagram", "boardtalk", "flow", "lantern", "ports", "loops", "tallies", "gaps", "sprout", "turn", "borrow", "cursorchat", "laser", "edgemarks", "follow", "spotlight", "rollcall", "framehop", "mapfaces", "cheer", "peek", "boardtimer", "measure", "focusframe", "dotvote", "tidyup", "boardfind", "listnotes", "outandback", "speakernotes", "boardtime", "boardthings", "porthole", "leash", "desktop", "backdrop", "setuptalk", "a11ypreview", "downloads", "seasons", "glance", "glide", "nocode", "firstlook", "agentids", "reel", "zoom", "readerzoom", "study", "studyreview", "pdfchanges", "keyfacts", "termsexplained", "pagebeside", "copytable", "pdfreferences", "readaloud", "formblanks", "chaptertime", "pdfreviewmarks", "teammarks", "phonepresent", "passon", "readto", "learnwords", "pdfechoes", "tablemath", "papertag", "keepdates", "reviewthrough", "cutout", "fillsign", "coverpdf", "quiet", "zoomout", "rim", "typeset", "rehearse", "doorway", "doorwaycreative", "livedoor", "invite", "faces", "teamspace", "sessionlooks", "lightup", "draw", "catchmeup", "undotogether", "catchup", "activity", "hostnotes", "pins", "reactions", "livenotify", "pointers", "stacks", "creativesound", "creativeprofile", "stickers", "marks", "actionitems", "steady", "present", "round", "welcome", "warmups", "reveal", "play", "occasions", "overdays", "helper", "hostplan", "followhost", "givefloor", "namesoff", "templates", "holdmove", "launchcard", "lanelife", "thumbreach", "lobby", "crmotion", "together", "sorttogether", "wrapupcreative", "kudos", "tactile", "buildalong", "boardmap", "mediacards", "remix", "asks", "huddle", "breakout", "rewind", "park", "agree", "coins", "calmroom", "decide", "cardlinks", "tipscreative", "games", "pour", "pourcreative", "creativecommands", "pourbuilder", "fifteen", "intenttile", "policyread", "kind", "xray", "cables", "nextthing", "copilot", "capitalwords", "plandayhours", "fillhours", "hourtargets", "river", "wrapup", "lookcloser", "calmboard", "dayparts", "weekahead", "leftoff", "blockersstay", "healthweeks", "roundup", "whosin", "sayitshort", "whatholds", "saidanddone", "nexttotasks", "walkboard", "whohasroom", "quietcards", "sinceyou", "tasksfromlist", "columnroom", "severaltasks", "dueahead", "plantoday", "taskseverywhere", "inboxbrief", "walkcheckin", "herealready", "comesround", "messagesbrief", "focustasks", "parkthought", "besthours", "nextstep", "blockplan", "quietdial", "siteswait", "plannednext", "focusgoal", "findtime", "holdfocus", "secondclock", "typeevent", "dayload", "endearly", "sharefree", "everyonesday", "notetodos", "newsshort", "fittasks", "otherschedules", "repeatweek", "appdates", "datetime", "datedone", "weekwent", "workhours", "daysaway", "bring", "getready", "earliertimes", "afterwards", "during", "nextSteps", "findSaid", "catchUp", "eventtasks", "pointSets", "todos", "todaynote", "quickinsert", "outline", "findnote", "relatednotes", "noteconnections", "followup", "notetables", "tableask", "asknotes", "notetemplates", "keptlists", "notepictures", "picknotes", "tidytags", "noteparts", "noteformat", "livemarks", "bringback", "movewords", "notecards", "gothrough", "printnote", "teamnote", "reword", "notecomments", "notereads", "todowho", "filepreviews", "filetables", "pickseveral", "filespace", "comparefiles", "foldernote", "filenames", "filetree", "filesgit", "sharedfiles", "clearcopies", "askfolder", "editpicture", "morekinds", "filefinder", "fileflags", "foldersetup", "newhere", "foldercheckpoint", "picturesready", "zipfiles", "cleanpapers", "lookphotos", "pdfpages", "copyacross", "filestory", "filestable", "smallpdf", "grid", "parts", "bothviews", "filechanges", "gitchanges", "codeleftoff", "branchwork", "runerrors", "twofiles", "fileproblems", "codehelp", "replacefiles", "jsonview", "logview", "database", "filelines", "linecomments", "edittogether", "codeguides", "commitfiles", "runandfix", "findnames", "notebook", "door", "dashwrite", "materials", "focusdim", "pond", "lanes", "deskhour", "sayit", "grow", "floor", "recdo", "routineweek", "rundetail", "recipefile", "stepfails", "recipeideas", "recipeshere", "pagewatch", "recipewhen", "sentenceapp", "surface", "moldtalk", "rewrite", "fork", "wakelater", "tabletrooms", "sayland", "pocket", "nightcrew", "worktreeseed", "chromeond", "remotehand", "circleit", "baton", "desktab", "commons", "pointertail", "cuesheet", "drift", "attention", "exthole", "designpick", "practice", "pagechecks", "pagecalls", "testrows", "testcompare", "testwatch", "testpretend", "testagent", "comparepages", "pagelinks", "sametab", "cookienotices", "darkpages", "filldetails", "workspacehistory", "pagemarkup", "pageguide", "collectpage", "islandcc", "widgetglance", "acrossday", "keptonhome", "keepwidget", "runcard", "phonetoday", "street", "phoneshell", "termdrop", "cmdlist", "openerrors", "afterfail", "stickycmd", "localsite", "outputfilter", "coversecrets", "termsetups", "sessionnote", "scripts", "repeatrun", "termsay", "runtime", "notesteps", "termcard", "libblocked", "addonperf", "enginesites", "genui", "comparesources", "rapid", "pointat", "compare", "words", "look", "ideas", "another", "carryapp", "apppics", "appnotes", "otherways", "versions", "askabout", "appsends", "appopens", "appsources", "apprealpreview", "allsizes", "lineup", "wherechanged", "watchwork", "plansteps", "timesplit", "planactual", "costsplit", "awayrecap", "spendpace", "liveboard", "outsideboards", "boardkits", "projects", "projectevents", "pagesacross", "closedtabs", "player", "sitecards", "pieces", "makeapp", "translate", "stepnarrate", "librollback", "typedfields", "molt", "framerefused", "droplet", "fanout", "fanoutcreative", "liveahead", "elsewhere", "take", "togetherbuilder", "winpicture", "heard", "livewindow", "livewindownotes", "fledge", "tilt", "unfold", "tabcards", "trailcanvas", "trailcreative", "trailbuilder"]);
>>>>>>> origin/main
    const keys = LABS.map((l) => (l.switch.kind === "core" ? l.switch.key : `${l.switch.app}:${l.switch.key}`));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(LABS.map((l) => l.id)).size).toBe(LABS.length);
  });

  it("a lab that builds on another names a lab that exists and waits on nothing itself, and Fork the moment builds on Tape and is off by default", () => {
    for (const l of LABS) if (l.alsoNeeds) expect(LABS.find((x) => x.id === l.alsoNeeds && !x.alsoNeeds), l.id).toBeDefined();
    const fork = LABS.find((l) => l.id === "fork");
    if (!fork) throw new Error("no fork lab");
    expect(fork).toMatchObject({ name: "Open an earlier moment as a room", switch: { kind: "core", key: "labs.fork" }, alsoNeeds: "tape" });
    expect(fork.defaultOn).toBeUndefined();
    // Labs says so while Tape is off, and says nothing before the switches are read or once Tape is on.
    expect(labWaitsOn(fork, { fork: true, tape: false })?.name).toBe("Rewind the desk");
    expect(labWaitsOn(fork, { fork: false })?.id).toBe("tape");
    expect(labWaitsOn(fork, { tape: true })).toBeNull();
    expect(labWaitsOn(fork, undefined)).toBeNull();
    // Recent answers in the bar rides on "The bar knows the pane", and Labs says so while that one is off.
    const answers = LABS.find((l) => l.id === "baranswers");
    if (!answers) throw new Error("no baranswers lab");
    expect(answers).toMatchObject({ switch: { kind: "core", key: "labs.baranswers" }, alsoNeeds: "bar" });
    expect(answers.defaultOn).toBeUndefined();
    expect(labWaitsOn(answers, { baranswers: true, bar: false })?.name).toBe("App commands first in the command bar");
    expect(labWaitsOn(answers, { baranswers: true, bar: true })).toBeNull();
    // Requests wait for an answer does nothing without Tide, and Labs says so while Tide is off.
    const snooze = LABS.find((l) => l.id === "tidesnooze");
    if (!snooze) throw new Error("no tidesnooze lab");
    expect(snooze).toMatchObject({ switch: { kind: "core", key: "labs.tidesnooze" }, alsoNeeds: "tide" });
    expect(labWaitsOn(snooze, { tidesnooze: true, tide: false })?.name).toBe("Notices that wait while you read");
    expect(labWaitsOn(snooze, { tidesnooze: true, tide: true })).toBeNull();
    const tape = LABS.find((l) => l.id === "tape");
    if (!tape) throw new Error("no tape lab");
    expect(labWaitsOn(tape, { tape: false })).toBeNull();
  });

  it("Say it, land it is one core switch for the phone and the shell, off by default, and says what leaves your computer", () => {
    const l = LABS.find((x) => x.id === "sayland");
    if (!l) throw new Error("no sayland lab");
    expect(l).toMatchObject({ name: "Send a thought from your phone", switch: { kind: "core", key: "labs.sayland" } });
    expect(l.defaultOn).toBeUndefined();
    expect(LABS.map((x) => x.id)).toContain("sayland");
    expect(l.sentence).toContain("never sends");
    expect(l.sentence).toContain("Room names");
  });

  it("explains each lab in a few short sentences: about 220 characters, 320 when it needs them", () => {
    // It opens under the "?" on a lab's row, below the short line (labShort.ts). Longer, and nobody reads the part that matters:
    // what it keeps, sends, reads or costs. Words worth finding that no longer fit go in labMoreWords.ts.
    // A new lab may run a little over while it is being written, never to the walls of text this list once had.
    for (const l of LABS) expect(l.sentence.length, l.id).toBeLessThanOrEqual(480);
    expect(LABS.filter((l) => l.sentence.length > 320).length).toBeLessThanOrEqual(LABS.length / 20);
  });

  it("finds a lab by the words its shorter sentence left out", () => {
    const rows = new Set(LABS.map((l) => labRowId(l.id)));
    for (const [words, row] of Object.entries(LAB_MORE_WORDS)) {
      expect(rows.has(row), words).toBe(true);
      expect(SECTION_KEYWORDS.labs).toContain(words);
      expect(ROW_IDS.labs?.[words.toLowerCase()]).toBe(row);
    }
  });

  it("calls each lab by plain words, and finds it by the design hub's name too", () => {
    const hub = { stain: "Stain", kin: "Kin", cairn: "Cairn", tide: "Tide", mise: "Mise en place", porthole: "Porthole", molt: "Molt", baton: "Baton", glance: "Glance-safe", rim: "Ambient rim" } as const;
    for (const [id, name] of Object.entries(hub)) {
      expect(LABS.map((l) => l.name)).not.toContain(name);
      expect(SECTION_KEYWORDS.labs).toContain(name);
      expect(ROW_IDS.labs?.[name.toLowerCase()]).toBe(labRowId(id as (typeof LABS)[number]["id"]));
    }
    expect(new Set(LABS.map((l) => l.name)).size).toBe(LABS.length);
  });

  it("What links to this page lives in the Browser, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "pagelinks");
    if (!lab) throw new Error("no pagelinks lab");
    expect(lab).toMatchObject({ name: "What links to this page", switch: { kind: "app", app: BROWSER_APP, key: "labsPageLinks" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(labNeeds(lab, new Set())).toBe("Browser");
    for (const w of ["What links to this page", "Backlinks"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("pagelinks"));
    }
  });
  it("A link goes to the page you already have open lives in the Browser, off by default, and found in Settings", () => {
    const lab = LABS.find((l) => l.id === "sametab");
    if (!lab) throw new Error("no sametab lab");
    expect(lab).toMatchObject({ name: "A link goes to the page you already have open", switch: { kind: "app", app: BROWSER_APP, key: "labsSameTab" } });
    expect(lab.defaultOn).toBeUndefined();
    expect(labNeeds(lab, new Set())).toBe("Browser");
    for (const w of ["A link goes to the page you already have open", "Duplicate tabs from links"]) {
      expect(SECTION_KEYWORDS.labs).toContain(w);
      expect(ROW_IDS.labs?.[w.toLowerCase()]).toBe(labRowId("sametab"));
    }
  });

  it("every lab is findable in Settings search and lands on its row", () => {
    const rows = Object.values(ROW_IDS.labs ?? {});
    for (const l of LABS) {
      expect(SECTION_KEYWORDS.labs).toContain(l.name);
      expect(rows).toContain(labRowId(l.id));
    }
  });
});
