// What a person with low vision, a contrast theme or less motion gets in Creative: readable words on every pin, ticket and note.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = join(__dirname, "..", "src");
const css = (name: string) => readFileSync(join(src, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the last rule whose selector is exactly this. */
const rule = (sheet: string, selector: string) => { const at = sheet.lastIndexOf(`${selector} {`); return at < 0 ? "" : sheet.slice(at + selector.length + 2, sheet.indexOf("}", at)); };
const forced = (sheet: string) => sheet.split("@media (forced-colors: active)").slice(1).join("\n");

it("draws no text too faint to read", () => {
  expect(unreadable(src)).toEqual([]);
});

it("quietens a resolved comment and a ticket you are not going to without fading their words", () => {
  expect(css("pins.css")).toMatch(/\.creative-app \.pin\.done \{ border: 2px dashed var\(--peer, var\(--accent\)\); background: var\(--raised\); color: var\(--ink\); \}/);
  expect(css("pins.css")).toMatch(/\.pin-row\.done \.pin-row-first \{ color: var\(--muted\); \}/);
  expect(css("pins.css")).not.toMatch(/\.pin-row\.done \{[^}]*opacity/);
  expect(css("liveAhead.css")).not.toMatch(/\.ticket\[data-mine="out"\] \{[^}]*opacity/);
});

it("writes on a kind's ink, never white on its bright fill", () => {
  for (const sheet of ["liveAhead.css", "helper.css"]) expect(css(sheet), sheet).not.toMatch(/background: var\(--(k|agent)\); color: var\(--on-accent/);
});

it("draws every number and note at full ink", () => {
  for (const [sheet, s] of [["styles.css", ".creative-app .filter-chip .n"], ["helper.css", ".creative-app .helper-chip-n"], ["ScreenPeek.css", ".creative-app .screen-peek-was"]] as const) expect(rule(css(sheet), s), s).not.toMatch(/opacity/);
  expect(css("styles.css")).toMatch(/\.lanes\.dim-cold [^{]*\{[^}]*color: var\(--muted\)/);
});

it("keeps pins and the chosen person in forced colours", () => {
  const f = forced(css("pins.css"));
  expect(rule(f, ".creative-app .pin, .creative-app .pin-bubble")).toMatch(/border: 1px solid ButtonText/);
  expect(rule(f, '.pin-people > [role="option"][aria-selected="true"]')).toMatch(/background: Highlight/);
});

it("scrolls smoothly only with full motion", () => {
  for (const f of ["PinBoard.tsx", "CatchMeUpPanel.tsx"]) expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/behavior: "smooth"/);
});
