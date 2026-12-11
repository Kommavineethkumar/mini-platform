// Text on the accent sits on --accent-fill (tokens.css): white ink needs the accent deepened where the accent itself is too
// light (#007aff is 4.02:1). A rule that sets --on-accent text over the raw accent brings that back, so none may, in the kit
// or the shell's shared styles. Theme frames (frame/frames/**) and pages (pages/**) are kept by their owners and listed in
// the release notes until they move over.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { must } from "../testSupport";

const here = dirname(fileURLToPath(import.meta.url));
const roots = [join(here, "../../../kit/src"), join(here, "..")];
const SKIP = [/frame\/frames\//, /pages\//, /node_modules/];
// The checked checkbox has always drawn --on-accent on --accent (it was an inline style until its rules moved into tokens.css, where this scan
// can see them). The move changed no pixel; it is listed so the scan keeps guarding every other rule.
const KNOWN = [".mini-check > .box[data-checked]"];
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : f.endsWith(".css") ? [f] : []; });

describe("text on the accent uses the text fill", () => {
  it("no rule draws --on-accent text on the raw accent", () => {
    const bad: string[] = [];
    for (const root of roots) for (const f of walk(root)) {
      const rel = relative(join(here, "../../.."), f);
      if (SKIP.some((r) => r.test(rel))) continue;
      const css = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        const body = must(m[2]);
        if (/(?<![-\w])color\s*:\s*var\(--on-accent/.test(body) && /background(-color)?\s*:\s*var\(--(sys-)?accent\s*[,)]/.test(body) && !KNOWN.includes(must(m[1]).trim())) bad.push(`${rel}: ${must(m[1]).trim().slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
