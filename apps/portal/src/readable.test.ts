import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = fileURLToPath(new URL(".", import.meta.url));
const css = (file: string) => readFileSync(`${src}/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The rules of every forced-colours block (Windows contrast themes) of a stylesheet. */
const forced = (file: string) => [...css(file).matchAll(/@media \(forced-colors: active\) \{([\s\S]*?\})\s*\}/g)].map((m) => m[1]).join("\n");

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(src, {
    '.floor-dotrow[data-outcome="allowed"]': "colours the round dots (3:1); the count beside them is --ink2",
    '.floor-dotrow[data-outcome="asked"]': "colours the square dots (3:1); the count beside them is --ink2",
  })).toEqual([]);
});

test("a keyboard ring on the floor plan is drawn: the token is a colour, not a whole outline", () => {
  expect(css("sections/floor.css")).not.toMatch(/outline:\s*var\(--focus-ring\)/);
});

test("a name inside your own message sits on the bubble, not on a near-white wash", () => {
  expect(/\[data-mine\] \.msg-body \.msg-mention \{([^}]*)\}/.exec(css("sections/messages.css"))?.[1]).toMatch(/background: transparent;.*underline/);
});

test("the network's filters and its info button grow for a finger", () => {
  for (const name of [".net-tab", ".net-search", ".net-tbtn"]) expect(css("portal.css").split(`\n${name} {`)[1]?.split("}")[0]).toContain("min-height: var(--hit)");
  expect(css("portal.css")).toContain('.net-info::after { inset: -12px; }');
});

test("meters, the roadmap and what is chosen stay visible in Windows contrast themes", () => {
  const rules = forced("portal.css");
  for (const part of [".portal-meter > span", ".portal-roadmap-bar", '.net-tab[aria-pressed="true"]', '.portal-cardbtn[aria-pressed="true"]']) expect(rules).toContain(part);
});

test("the linked message and the picked person stay visible in Windows contrast themes", () => {
  const rules = forced("sections/messages.css");
  for (const part of [".msg-item[data-highlight]", '.msg-people li[aria-selected="true"]']) expect(rules).toContain(part);
});
