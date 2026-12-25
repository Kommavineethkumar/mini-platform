// Shared filesystem walker and CSS rule parser for ui/shell static-analysis tests.
import { readdirSync } from "node:fs";
import { join } from "node:path";

const DEFAULT_SKIP_DIRS = new Set(["node_modules", "dist"]);

/** Recursively collect file paths under `dir`, skipping `skipDirs` and filtering by optional `match`. */
export function walkFiles(
  dir: string,
  match?: (name: string, fullPath: string) => boolean,
  skipDirs: ReadonlySet<string> = DEFAULT_SKIP_DIRS,
): string[] {
  const out: string[] = [];
  const visit = (cur: string) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) visit(full);
      } else if (!match || match(entry.name, full)) {
        out.push(full);
      }
    }
  };
  visit(dir);
  return out;
}

export interface CssRule {
  at: string[];
  selector: string;
  decls: Map<string, string>;
  forced: boolean;
  nested: boolean;
}

/** Parse CSS into style rules with enclosing at-rules, normalized selectors, and cascade declarations. */
export function parseCssRules(css: string): CssRule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: CssRule[] = [];
  const walk = (from: number, to: number, at: string[], forced: boolean, nested: boolean) => {
    for (let i = from; i < to; ) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) return;
      let depth = 0;
      let close = open;
      for (; close < to; close++) {
        if (src[close] === "{") depth++;
        else if (src[close] === "}" && --depth === 0) break;
      }
      const prelude = src.slice(i, open).trim();
      if (prelude.startsWith("@")) {
        if (!prelude.startsWith("@keyframes")) {
          walk(open + 1, close, [...at, prelude], forced || /forced-colors/.test(prelude), true);
        }
      } else {
        const decls = new Map<string, string>();
        for (const d of src.slice(open + 1, close).split(";")) {
          const c = d.indexOf(":");
          if (c > 0) decls.set(d.slice(0, c).trim(), d.slice(c + 1).trim());
        }
        out.push({ at, selector: prelude.replace(/\s+/g, " "), decls, forced, nested });
      }
      i = close + 1;
    }
  };
  walk(0, src.length, [], false, false);
  return out;
}
