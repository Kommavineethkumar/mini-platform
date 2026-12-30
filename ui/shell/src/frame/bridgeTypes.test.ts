// `BridgeMessage` (@mini/types) is the contract apps are written against: it must name every message the shell posts
// to a frame and every message the shell accepts from one (docs/PUNCHLIST.md PL-6). A new `post(ctx, {type: "…"})`
// or parser case without a type fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import type { BridgeMessage } from "@mini/types";
import type { lookMessages } from "../state/appLooks";

/** Every `type` of the union. The `Record` makes the compiler fail when the union gains or loses a member. */
const KNOWN = {
  hello: true, "hello.wait": true, init: true, "events.sub": true, "host.event": true, "events.status": true, "handoff.done": true, "handoff.mode": true, setTitle: true, "sidebar.shows": true, "phone.show": true, "phone.press": true, "words.want": true, "words.open": true, words: true, "shared.show": true, "shared.ask": true, "shared.roles": true, "shared.rolesOpen": true, "shared.handed": true, typing: true, "shared.open": true, "shared.pick": true, "shared.picked": true, "shared.set": true, "shared.set.result": true, "shared.look": true, "shared.looked": true, "shared.find": true, "shared.found": true, "shared.changed": true, "shared.did": true, "shared.gone": true, "shared.linkable": true, "shared.linked": true, "shared.info": true, island: true, openView: true, closeView: true, toast: true, focus: true, requestRect: true,
  theme: true, accent: true, contrast: true, appearance: true, pack: true, context: true, team: true, visibility: true, rect: true, settings: true, lifecycle: true, slot: true, token: true, "token.refused": true, "token.refused.result": true,
  sidebar: true, motion: true, audience: true, room: true, command: true, commandResult: true, occlude: true, keepClear: true, "seam.crossed": true, "seam.lifted": true, "seam.changed": true, "action.did": true, "surface.hello": true, "surface.put": true, "surface.edit": true, "surface.seen": true, "surface.unlink": true, "surface.open": true, "surface.restore": true, "surface.long": true, "surface.choose": true, selection: true, "lasso.run": true, "glass.panels": true, contextMenu: true,
  "intent.send": true, "intent.result": true,
  "links.of": true, "links.result": true, "links.open": true,
  "addons.menu": true, "addons.menu.result": true, "addons.run": true, "addons.run.result": true,
  "widgets.suggest": true, "widgets.suggest.result": true, suggestions: true, "suggestion.act": true, "suggestions.watch": true, "dashwrite": true, "dashwrite.clear": true, "widgets.library": true, "widget.place": true,
  "developerMode.ask": true, "developerMode.result": true, "open.outside": true, "open.outside.result": true,
  "room.ask": true, "room.ask.result": true, "room.paste": true, "room.paste.result": true, "kin.open": true, "project.environment": true, "project.names": true, "project.go": true, "project.sessions": true, "project.vars": true, "schedule.others": true, "schedule.others.open": true, "project.ask": true, "project.keep": true, "project.pick": true, "contact.pick": true, "project.carry": true, "place.pick": true, "place.copied": true, "place.undone": true, "place.show": true, "stain.show": true, "stain.forgot": true, "files.moved": true,
  "request.review": true, "question.answer": true, "question.answer.result": true,
  "mic.start": true, "mic.stop": true, "mic.cancel": true, "mic.devices": true, "mic.pending": true, "mic.started": true,
  "mic.level": true, "mic.part": true, "mic.clip": true, "mic.error": true,
  "island.mode": true, "island.dock": true, "island.start": true, "island.state": true, "island.act": true, "island.hold": true,
  "link.hello": true, "link.bye": true, "link.ping": true, "link.publish": true, "link.call": true, "link.result": true,
  "link.status": true, "link.data": true,
  "collab.scope": true, "collab.scope.get": true, "collab.local": true, "collab.status": true, "collab.mode": true, "collab.who": true, "collab.away": true, "collab.keeps": true, announce: true, "app.error": true, unsaved: true,
  "toolbar.state": true, "toolbar.omnibox": true, "toolbar.page": true, "shell.key": true, "shell.hyper": true, "shell.keys": true, "shell.runkeys": true, "shell.appkeys": true, "shell.run": true, "shell.recents": true, "shell.labkey": true, "shell.chords": true, "shell.glide": true, "shell.dismiss": true, "calls.show": true, "calls.open": true, "calls.tile": true, "shell.chrome": true, "shell.busy": true, "shell.swipes": true, "shell.swipe": true, "ink.watch": true, "ink.stroke": true, "tail.watch": true, "tail.at": true,
  "point.at": true, "point.end": true, "point.part": true, "point.list": true, "point.parts": true, "point.hold": true, "point.held": true, "point.focus": true, "point.focused": true,
  "bar.preview": true, "bar.preview.end": true, "bar.preview.shown": true, "bar.fill": true, "bar.fill.shown": true,
  "hand.at": true, "hand.press": true, "hand.target": true, "hand.done": true,
  "layoutEdit.apply": true, "layoutEdit.enter": true, "layoutEdit.mode": true, "layoutEdit.scope": true, "layoutEdit.overrides": true,
  "layoutEdit.patch": true, "layoutEdit.select": true, "layoutEdit.exit": true,
  "layoutEdit.ready": true, "layoutEdit.selected": true, "layoutEdit.change": true, "layoutEdit.changes": true, "layoutEdit.regions": true, "layoutEdit.key": true,
  "layoutEdit.sites": true, "layoutEdit.sitesWanted": true, "layoutEdit.siteRevert": true, "layoutEdit.siteEdit": true, "layoutEdit.page": true,
  "overlay.rects": true, "overlay.live": true, "webview.bounds": true, "webview.bounds.clear": true,
  "appPins.read": true, "appPins.read.result": true, "appPins.change": true, "appPins.change.result": true,
  "appRecords.kinds": true, "appRecords.kinds.result": true, "appRecords.read": true, "appRecords.read.result": true, "appRecords.change": true, "appRecords.change.result": true, "appRecords.changed": true,
  "places.count": true, "places.count.result": true, "places.read": true, "places.read.result": true, "places.look": true, "places.look.result": true, "places.take": true, "places.take.result": true, "work.move": true, "work.move.result": true,
  "beside.list": true, "beside.list.result": true, "beside.note": true, "beside.item": true, "pages.into": true, "files.into": true, "files.carry": true, "files.offer": true, "files.offer.result": true, pieces: true,
} satisfies Record<BridgeMessage["type"], true>;
const known = (t: string) => t in KNOWN;

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..");
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}
// popWindows.ts, occlusion.ts and consoleLog.ts talk to the desktop window (`window.ipc`: native messages, among them the
// shell's `log` lines for the log file), not to app frames; apps never receive those, so they are not `BridgeMessage`s.
const files = [...walk(join(src, "frame")), ...walk(join(src, "state"))].filter((f) => !/(popWindows|occlusion|consoleLog)\.ts$/.test(f));

/** Message types the shell posts: `post(ctx, { type: "x" … })`, `broadcast({ type: "x" … })`, `frame.post({ type: "x" … })`. */
function posted(): Map<string, string> {
  const found = new Map<string, string>();
  const re = /\b(?:post|broadcast)\(([^;]{0,400}?)\btype:\s*"([a-zA-Z][\w.]*)"/g;
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(re)) found.set(m[2], f.slice(src.length + 1));
  }
  return found;
}

describe("BridgeMessage covers the bridge", () => {
  it("names every message the shell sends to a frame", () => {
    const sent = posted();
    expect(sent.size).toBeGreaterThan(10); // the scan found the posts at all
    const missing = [...sent].filter(([t]) => !known(t)).map(([t, f]) => `${t} (${f})`);
    expect(missing).toEqual([]);
  });

  it("names every message the shell accepts from a frame", () => {
    const text = readFileSync(join(src, "state", "bridgeMsg.ts"), "utf8");
    const body = text.slice(text.indexOf("switch (d.type)") >= 0 ? text.indexOf("switch (d.type)") : text.indexOf("switch ("));
    const cases = [...body.matchAll(/case "([\w.]+)"/g)].map((m) => m[1]);
    expect(cases.length).toBeGreaterThan(10);
    expect(cases.filter((t) => !known(t))).toEqual([]);
  });

  it("includes the messages punch-list PL-6 found missing", () => {
    for (const t of ["contextMenu", "slot", "token", "lifecycle", "sidebar", "motion", "occlude", "island.mode", "island.state", "island.act"]) expect(KNOWN).toHaveProperty([t]);
  });
});

/**
 * The `pack` message is the one the shell grows fields on (`look` arrived with theme format 2), and the spread in
 * `post(ctx, { type: "pack", ...m.pack })` hides an extra field from the compiler. So compare the two types themselves, and the
 * message the shell really builds against the member's source.
 */
describe("the public `pack` member matches the message the shell sends", () => {
  type PackMsg = Extract<BridgeMessage, { type: "pack" }>;
  type Sent = ReturnType<typeof lookMessages>["pack"];

  it("types: every field the shell sends is on the member, with a type the member accepts", () => {
    expectTypeOf<keyof Sent>().toExtend<keyof PackMsg>();
    expectTypeOf<Sent>().toExtend<Omit<PackMsg, "mini" | "type">>();
    expectTypeOf<NonNullable<Sent["look"]>>().toEqualTypeOf<NonNullable<PackMsg["look"]>>();
  });

  // The builder brings in a good part of the shell, which takes seconds on a busy computer: loaded before, not inside the test's time
  let build: typeof lookMessages;
  let packs: typeof import("../state/themePack").BUILTIN_PACKS;
  beforeAll(async () => {
    build = (await import("../state/appLooks")).lookMessages;
    packs = (await import("../state/themePack")).BUILTIN_PACKS;
  }, 60_000);

  it("source: every key of a real message with a look is named by the member", () => {
    const base = packs[0];
    if (!base) throw new Error("no built-in theme to build a message from");
    const pack = { ...base, format: 2 as const, look: { scales: { radii: { btn: 12 } }, components: { button: { rest: { radius: "$btn" } } } } };
    const sent = build("dev.x.app", "light", {}, "system", "system", pack, false).pack;
    expect(Object.keys(sent).sort()).toEqual(["frame", "layout", "look", "tokens"]); // a look was really built
    expect(Object.keys(sent.look ?? {}).sort()).toEqual(["c", "m"]);
    const member = readFileSync(join(here, "..", "..", "..", "..", "sdk", "types", "index.ts"), "utf8")
      .split("\n").find((l) => l.includes('type: "pack"'));
    expect(member).toBeDefined();
    for (const k of Object.keys(sent)) expect(member).toMatch(new RegExp(`[;{] ${k}\\??:`));
    expect(member).toContain("look?: { c: Record<string, string>; m: string[] }");
  });
});
