import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const src = fileURLToPath(new URL("../src", import.meta.url));
const css = readFileSync(`${src}/ui/agent.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Drawn marks, not words: 3:1 is their floor (WCAG 1.4.11), and each measures 3.1 or more. */
const ICONS: Record<string, string> = {
  '.sicon[data-s="waiting"]': "a step's icon",
  '.sicon[data-s="waiting"] > .sglyph': "a step's icon",
  '.smark[data-m="waiting"]': "the dot on a step's icon",
  ".mini .send": "the arrow on the send button",
};

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(src, ICONS)).toEqual([]);
});

// Opacity on a whole card fades its small print and its buttons too: at .6 the muted lines measured 2.4:1.
test("an off, queued or faded card never dims all of its text", () => {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/\.(?:mem-item[^\s]*(?:dormant|superseded)[^\s]*|bs-trigger-card\.off|nc-member\.off|crew-member\.queued)$/.test(m[1]!.trim())) expect(m[2], m[1]!.trim()).not.toMatch(/opacity/);
  }
});

// With no colour of its own the hint takes the engine's grey, which measured 2.4:1 on the white box.
test("the hint in the message box has a readable ink", () => {
  expect(/\.composer:not\(\.hero\) textarea::placeholder \{([^}]*)\}/.exec(css)?.[1]).toMatch(/color: var\(--faint\); opacity: 1;/);
});
