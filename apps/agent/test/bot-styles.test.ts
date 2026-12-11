// The bot screens' own classes against the Agent stylesheet: every class a screen names has a rule (a screen whose
// classes have none is drawn as bare, unlaid-out controls), and those rules take their colours, text sizes and corner
// radii from the kit's tokens.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../src/ui/agent.css");

/** The screens, and the prefix of the classes that are theirs alone. */
const SCREENS: readonly { file: string; prefix: string }[] = [
  { file: "../src/ui/bots/Create.tsx", prefix: "bot-create" },
  { file: "../src/ui/bots/IdentityFields.tsx", prefix: "bot-create" },
  { file: "../src/ui/bots/Home.tsx", prefix: "bots-" },
  { file: "../src/ui/bots/Home.tsx", prefix: "hero-bot" },
];

/** Every class with `prefix` that the file's markup names. */
function classesIn(file: string, prefix: string): string[] {
  const out = new Set<string>();
  for (const m of read(file).matchAll(/class=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    for (const name of (m[1] ?? m[2] ?? "").split(/\s+/)) if (name.startsWith(prefix) && /^[a-z0-9-]+$/.test(name)) out.add(name);
  }
  return [...out].sort();
}

/** The stylesheet's rules whose selector names a class with `prefix`. */
function rulesFor(prefix: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (selector.includes(`.${prefix}`)) out.push({ selector, body: m[2] ?? "" });
  }
  return out;
}

const styled = (name: string) => new RegExp(`\\.${name}(?![a-z0-9-])`).test(css);

describe("the bot screens' styles", () => {
  for (const { file, prefix } of SCREENS) {
    const there = existsSync(new URL(file, import.meta.url));
    it.skipIf(!there)(`gives every ${prefix} class in ${file.split("/").pop()} a rule`, () => {
      const names = classesIn(file, prefix);
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => !styled(n))).toEqual([]);
    });

    it.skipIf(!there)(`takes the ${prefix} rules' colours, text sizes and corners from the kit's tokens`, () => {
      const rules = rulesFor(prefix);
      expect(rules.length).toBeGreaterThan(0);
      for (const { selector, body } of rules) {
        expect(body, selector).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
        for (const size of body.matchAll(/font-size:\s*([^;]+)/g)) expect(size[1], selector).toMatch(/^var\(--fs-[a-z]+\)$/);
        for (const r of body.matchAll(/border-radius:\s*([^;]+)/g)) expect(r[1], selector).toMatch(/^(var\(--r-[a-z0-9]+\)|var\(--c-[a-z]+-r, var\(--r-[a-z0-9]+\)\)|0|50%)$/);
      }
    });
  }
});
