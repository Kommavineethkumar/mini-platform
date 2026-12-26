// @vitest-environment happy-dom
// Mini's bot icons: each a whole drawing on its canvas, with two eyes, readable on light and dark, and nothing in it that could run.
import { describe, expect, it } from "vitest";
import { BOT_JOB_ICONS, botIconFor } from "@mini/types";
import { BOT_ICON_ANY, BOT_ICON_NAMES, botIconHue, botIconSvg, botIconUrl, isBotIcon } from "./botIcons";

const read = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

describe("Mini's bot icons", () => {
  it.each(BOT_ICON_NAMES)("%s is a whole drawing, in real colours, with its two eyes", (name) => {
    const svg = botIconSvg(name), doc = read(svg);
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(svg).not.toMatch(/NaN|undefined|<script|href|style=|on\w+=/);
    for (const m of svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)) expect(m[1]).toMatch(/^(none|url\(#[ab]\)|#[0-9a-f]{6})$/);
    for (const m of svg.matchAll(/url\(#([ab])\)/g)) expect(svg).toContain(`id="${m[1]}"`);
    // Two alike, side by side and taller than wide: the camera's are smaller, to fit its lens.
    const eyes = [...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)" fill="#[0-9a-f]{6}"\/>/g)].filter((m) => Number(m[2]) <= 5.5 && Number(m[3]) > Number(m[2]) && Number(m[4]) * 2 === Number(m[2]));
    expect(eyes).toHaveLength(2);
    expect(eyes[0]?.slice(1)).toEqual(eyes[1]?.slice(1));
  });
  it("keeps orange for Mini's own mark, whatever hue is asked for", () => {
    for (const h of [23, 33, 43]) expect(botIconSvg("mail", h)).toMatch(botIconSvg("mail", h < 34 ? 22 : 44));
    for (const n of BOT_ICON_NAMES) { const h = botIconHue(n); expect(h > 22 && h < 44, n).toBe(false); }
  });
  it("gives one address per icon and hue, and knows its own names", () => {
    expect(botIconUrl("mail", 10)).toBe(botIconUrl("mail", 10));
    expect(botIconUrl("mail", 10)).not.toBe(botIconUrl("mail", 200));
    expect(isBotIcon("mail")).toBe(true);
    for (const v of ["", "Mail", "toString", undefined, 7]) expect(isBotIcon(v as string)).toBe(false);
    for (const n of BOT_ICON_ANY) expect(isBotIcon(n)).toBe(true);
  });
  it("has an icon for every job the look of a bot can name", () => {
    expect(BOT_JOB_ICONS.filter((n) => !isBotIcon(n))).toEqual([]);
  });
});

describe("botIconFor", () => {
  it("knows the built-in templates and the night shift by their seed", () => {
    expect(botIconFor({ seed: "tpl:watcher" })).toBe("watcher");
    expect(botIconFor({ seed: "tpl:archetype:release-notes-drafter~3", title: "Mail" })).toBe("release");
    expect(botIconFor({ seed: "nightcrew:ode" })).toBe("ode");
    expect(botIconFor({ seed: "tpl:custom" })).toBeUndefined();
  });
  it.each([
    ["Flight watcher", "travel"], ["Inbox helper", "mail"], ["Weekly metrics", "chart"], ["Meal planner", "kitchen"], ["PR reviewer", "reviewer"], ["Invoice chaser", "tally"],
    ["Bug fixer", "code"], ["Workspace health check", "watcher"], ["Security audit", "lock"], ["Customer support", "chat"], ["Scout", "research"], ["Daily digest", "morning"],
  ])("%s wears %s", (title, icon) => expect(botIconFor({ title })).toBe(icon));
  it("reads the name before the role and the role before the tagline, and says nothing when none names a job", () => {
    expect(botIconFor({ title: "Nora", role: "Email assistant", tagline: "Plans trips" })).toBe("mail");
    expect(botIconFor({ title: "Nora", role: "Assistant", tagline: "Plans trips" })).toBe("travel");
    expect(botIconFor({ title: "Nora", role: "Assistant" })).toBeUndefined();
    expect(botIconFor({})).toBeUndefined();
  });
});
