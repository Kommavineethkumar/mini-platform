// @vitest-environment happy-dom
// The look of the ready-made apps (core/ready/look.txt, picture.ts and "Colours and pictures" in app.txt): a colour for each word that
// can be read in light and dark, a picture for each kind of thing, one for each app while it is empty, and the open record beside its
// list where there is room.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { isHex, parseStyle, surfacesFor } from "../src/core/app/look";
import { glyphBody } from "../src/core/appIcon";
import { draftOf } from "../src/core/blueprints";
import { FALLBACK_ART } from "../src/core/draw/pictureArt";
import { composeApp } from "../src/core/ready/compose";
import look from "../src/core/ready/look.txt?raw";
import { ownApp } from "../src/core/ready/own";
import { emptyPicture, THINGS } from "../src/core/ready/picture";
import { type ReadySpec, STYLES } from "../src/core/ready/spec";
import { SPECS } from "../src/core/ready/specs";
import { contrast } from "../src/core/themeColour";
import { office } from "./office";

const spec = (id: string) => SPECS.find((s) => s.id === id) as ReadySpec;

// ---- colour, as a browser works it out --------------------------------------------------------------------

type Lab = readonly [number, number, number];
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const coded = (c: number) => { const v = Math.min(1, Math.max(0, c)); return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; };
function labOf(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => linear(Number.parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function hexOf([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return `#${[4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.round(coded(c) * 255).toString(16).padStart(2, "0")).join("")}`;
}
const mix = (x: Lab, part: number, y: Lab) => x.map((v, i) => v * part + (y[i] as number) * (1 - part)) as unknown as Lab;
const wheel = (L: number, C: number, hue: number): Lab => [L, C * Math.cos((hue * Math.PI) / 180), C * Math.sin((hue * Math.PI) / 180)];
const numbers = (re: RegExp) => (re.exec(look) ?? []).slice(1).map(Number);

describe("a colour for a word", () => {
  const [dotL, dotC] = numbers(/--dot: oklch\((\.\d+) calc\((\.\d+)/) as [number, number];
  const [fill] = numbers(/--fill: color-mix\(in oklab, var\(--dot\) (\d+)%, var\(--card\)\)/) as [number];
  const [inkL, inkC, ink] = numbers(/--ink: color-mix\(in oklab, oklch\((\.\d+) calc\((\.\d+)[^%]* (\d+)%, var\(--text\)\)/) as [number, number, number];
  // The surfaces an app has: the kit's own by itself, Mini's in a window of Mini, and those of its ground (core/app/look.ts).
  const grounds = SPECS.flatMap((s) => (["light", "dark"] as const).flatMap((theme): [string, string, string][] => {
    const { ground, accent } = parseStyle(s.style), on = isHex(accent) ? surfacesFor(ground, accent, theme) : null;
    return on ? [[`${s.id}, ${theme}`, on.card, theme === "light" ? "#18181b" : "#f4f4f5"]] : [];
  }));
  it.each([["light", "#ffffff", "#18181b"], ["dark", "#17171c", "#f4f4f5"], ["dark, on a black page", "#000000", "#f4f4f5"], ...grounds])("can be read all around the wheel: %s", (_name, card, text) => {
    const worst = Array.from({ length: 360 }, (_, hue) => [0, 1].map((chroma) => {
      const ground = hexOf(mix(wheel(dotL, dotC * chroma, hue), fill / 100, labOf(card)));
      return contrast(hexOf(mix(wheel(inkL, inkC * chroma, hue), ink / 100, labOf(text))), ground);
    })).flat().reduce((a, b) => Math.min(a, b));
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SPECS.map((s) => [s.id, s] as const))("%s names colours only for words it has, and pictures there are", (_id, s) => {
    const { hues = {}, marks = {}, ...rest } = s;
    const said = JSON.stringify(rest);
    for (const word of Object.keys(hues)) expect(said, word).toContain(word);
    for (const name of Object.values(marks)) expect(THINGS[name] ?? glyphBody(name), name).toBeTruthy();
  });
  it("never is the only sign: what has a picture or initials alone is left out for a screen reader, and its words are beside it", () => {
    const { html } = composeApp(spec("budget"));
    expect(html).toContain('const unread = (el) => { el.setAttribute("aria-hidden", "true"); return el; };');
    expect(html).toContain('const el = unread(tint(make("span", "mark"), by || ""));');
  });
});

describe("the picture of an empty app", () => {
  it.each(SPECS.map((s) => [s.id, s] as const))("%s has one of its own", (_id, s) => {
    const kind = Object.values(s.views)[0]?.kind ?? "list";
    expect(emptyPicture(s.icon, kind)).not.toBe(FALLBACK_ART);
  });
  it("differs from one app to the next", () => expect(new Set(SPECS.map((s) => emptyPicture(s.icon, Object.values(s.views)[0]?.kind ?? "list"))).size).toBe(SPECS.length));
});

it("has a ground and corners of its own, and no two of the same colour, ground and heading look alike", () => {
  const styles = Object.values(STYLES).map((s) => parseStyle(s));
  expect(styles.filter((s) => !s.ground || !s.shape)).toEqual([]);
  expect(new Set(styles.map((s) => [s.accent, s.ground, s.shape, s.display, s.layout].join(" "))).size).toBe(styles.length);
});

it("names three at most in the line under its name", () => {
  const { html } = composeApp(spec("leave"));
  const few = /^const few = (.*);$/m.exec(html)?.[1] ?? "";
  const said = new Function(`return (${few})`)() as (all: string[], by?: string) => string;
  expect(said(["Ana", "Bo", "Chi"])).toBe("Ana, Bo, Chi");
  expect(said(["Ana", "Bo", "Chi", "Dana", "Eli"])).toBe("Ana, Bo and 3 more");
});

// ---- in use ------------------------------------------------------------------------------------------------

const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });
function open(s: ReadySpec, kv: [string, unknown][]) {
  const { html } = composeApp(s);
  const d = { ...withApp(draftOf("focus"), { html, header: { name: s.name, description: s.description, icon: s.icon, permissions: [] }, turns: [], head: -1, snapshots: {} }), name: s.name };
  return office(d).person("Me", "member", { team: false, kv });
}

it("adds the first one from the middle of the empty screen, where the only main button is", async () => {
  const p = open(spec("desk"), [["tb:notes:n1", rec("n1", { text: "Mine", request: "gone" })]]);
  const start = () => p.el("#open-empty [data-add]");
  await wait(() => expect(start().hidden).toBe(false));
  expect(p.el("#add").hidden).toBe(true);
  expect(start().textContent).toBe("New request");
  start().click();
  await wait(() => expect(p.el("#editor").hasAttribute("open")).toBe(true));
});

it("keeps the list beside the open record in a wide window, and closes it again", async () => {
  const p = open(spec("desk"), [["tb:requests:r1", rec("r1", { request: "Door lock sticks", status: "New", urgency: "Urgent" })], ["tb:requests:r2", rec("r2", { request: "Lamp is out", status: "New", urgency: "Normal" })]]);
  await wait(() => expect(p.el("#open-list").textContent).toContain("Lamp is out"));
  const main = p.el("main"), row = (id: string) => p.el(`[data-key="open ${id}"]`);
  Object.defineProperty(main, "clientWidth", { configurable: true, value: 1100 });
  row("r1").click();
  await wait(() => expect(p.el("#record-name").textContent).toBe("Door lock sticks"));
  expect(main.classList.contains("beside")).toBe(true);
  expect(p.el("#open").hidden).toBe(false);
  expect(row("r1").closest("li")?.getAttribute("aria-current")).toBe("true");
  // Another one in the list takes its place.
  row("r2").click();
  await wait(() => expect(p.el("#record-name").textContent).toBe("Lamp is out"));
  expect(p.el("#back-to").textContent).toBe("Close");
  p.el("#back").click();
  await wait(() => expect(p.el("#record").hidden).toBe(true));
  expect(main.classList.contains("beside")).toBe(false);
  // Without the room, the record takes the place of the list.
  Object.defineProperty(main, "clientWidth", { configurable: true, value: 600 });
  row("r1").click();
  await wait(() => expect(p.el("#record").hidden).toBe(false));
  expect(p.el("#open").hidden).toBe(true);
});

describe("a list of one's own", () => {
  const made = ownApp({ name: "House jobs", one: "job", fields: [{ label: "Job", type: "text" }, { label: "Status", type: "choice", options: ["New", "Doing", "Waiting", "Done", "Cancelled"] }, { label: "Urgency", type: "choice", options: ["Urgent", "Low", "New"] }] });
  it("gives each word of a choice a colour by what it means, and none to a word two of them share", () => {
    expect(made.hues).toEqual({ Doing: 250, Waiting: 75, Done: 150, Cancelled: null, Urgent: 25, Low: 75 });
  });
  it("has something in front of each line: initials for people, the first letter for anything else, who has it beside a tick", () => {
    const lead = (a: Parameters<typeof ownApp>[0]) => { const s = ownApp(a); return s.show[s.main]?.lead?.js; };
    expect(lead({ name: "Members", one: "member", fields: [{ label: "Name", type: "text" }] })).toBe("(r) => face(r.name)");
    expect(lead({ name: "Wine", one: "bottle", fields: [{ label: "Name", type: "text" }] })).toBe("(r) => mark(r.name)");
    expect(lead({ name: "Chores", one: "chore", fields: [{ label: "Chore", type: "text" }, { label: "Who", type: "text" }, { label: "Done", type: "yesno" }] })).toBe("(r) => face(r.who)");
    expect(lead({ name: "Chores", one: "chore", fields: [{ label: "Chore", type: "text" }, { label: "Done", type: "yesno" }] })).toBeUndefined();
  });
});
