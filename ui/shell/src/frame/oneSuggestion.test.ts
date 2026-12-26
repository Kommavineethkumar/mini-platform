// Home shows one suggestion at a time: a card that waits is hidden by a rule like `.first-day ~ .next-thing { display: none; }`, in the
// stylesheet of the card before it. home.css lays the cards out and comes after those files, so a layout rule there that is as strong
// would show every waiting card again. A layout rule may say `display` only in `:where(…)`, which has no strength.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const dir = resolve(import.meta.dirname);
const CARD = /\.(season-card|mise|next-thing|starter-offer|invite-offer|coming|first-day|work-left|wrap-ready|kick-ready|steps-missed)(?![\w-])/;
const rules = readdirSync(dir).filter((f) => f.endsWith(".css")).flatMap((file) =>
  [...readFileSync(resolve(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = "", body = ""]) => ({ file, selector: selector.trim(), body })));

it("no layout rule brings back a card that waits for its turn", () => {
  const showing = rules.filter((r) => /(^|;)\s*display:(?!\s*none)/.test(r.body))
    // What the rule is about is the last part of its selector.
    .filter((r) => CARD.test(r.selector.split(/\s+(?![^()]*\))/).at(-1) ?? ""))
    .filter((r) => /\s(?![^()]*\))/.test(r.selector) && !r.selector.startsWith(":where("));
  expect(showing.map((r) => `${r.file}: ${r.selector}`)).toEqual([]);
});

it("the rules that make a card wait are there", () => {
  expect(rules.filter((r) => r.selector.includes("~") && CARD.test(r.selector) && /display:\s*none/.test(r.body)).length).toBeGreaterThan(8);
});
