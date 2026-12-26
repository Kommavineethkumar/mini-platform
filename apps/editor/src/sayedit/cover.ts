// Change code by saying so (Labs, `labsSayEdit`): what must not leave. Files that look like they hold secrets are not sent from at
// all, and a value that looks like one is taken out of the rest and marked, so that it can be put back in what comes back. Pure.
import { coverLines, type Range, startsInKey } from "@mini/kit/src/secretCover";
import { maySecret } from "../gitchanges/secrets";
import type { Lang } from "../langs/names";

/** By their usual names, on top of the folders and endings the Files app keeps to itself. */
const NAMES = /^(?:\.npmrc|\.yarnrc(?:\.yml)?|\.netrc|_netrc|\.pgpass|\.my\.cnf|\.htpasswd|\.git-credentials|\.pypirc|\.dockercfg|\.vault[-_]pass.*|id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:p12|pfx|jks|keystore|kdbx?|ppk|asc|gpg|ovpn|tfstate|tfvars|env)|(?:.*[._-])?(?:secrets?|credentials?|passwords?)(?:[._-](?:local|dev|prod|production|staging|test))?\.(?:json|ya?ml|toml|ini|cfg|conf|properties|xml|txt|csv|env|plist)|.*service[-_]?account.*\.json|master\.key)$/i;
export const holdsSecrets = (path: string): boolean => maySecret(path) || NAMES.test(path.slice(path.lastIndexOf("/") + 1));

/** Where a value stands without quotes because that is how the file is written. In code, words without quotes are names. */
const PLAIN_VALUES = new Set<Lang>([null, "ini", "yaml", "toml", "shell", "dockerfile", "makefile", "nginx", "hcl", "json", "jsonc", "markdown", "diff", "powershell", "xml", "html", "ignore", "sql"]);
/** `getToken()`, `req.headers.token`, `new Secret(…)`, `props.password;`: says where a value comes from, and is not one. */
const EXPRESSION = /^(?:(?:await|new|this|self|typeof|&|\*|!)\s*)*[A-Za-z_$][\w$]*(?:(?:\?\.|\.|::|->)[A-Za-z_$][\w$]*)*(?:[<([{,;:)\]}?|&].*)?$/;
function valueHere(line: string, [from, to]: Range, lang: Lang): boolean {
  if (PLAIN_VALUES.has(lang)) return true;
  const before = line[from - 1] ?? "", text = line.slice(from, to);
  if (/["'`]/.test(before)) return true;
  // A long run of letters and digits is nobody's variable.
  return !EXPRESSION.test(text) || /^(?=\w*\d\w*\d\w*\d)[A-Za-z0-9_]{20,}[;,)]*$/.test(text);
}

export interface Cover {
  /** The lines with every such value out. Lines that follow each other in the file belong in one call, so a key over several is known for one. */
  lines(list: readonly string[]): string[];
  text(t: string): string;
  /** An answer with the values in their places again. `lost`: it names one that never was. */
  back(t: string): { text: string; lost: boolean };
  /** How many different values are out. */
  count(): number;
}
/** `all`: the whole text, so that the marks are not words it has already. */
export function makeCover(all: string, lang: Lang): Cover {
  let word = "hidden";
  while (all.includes(`[${word}-`)) word += "x";
  const values: string[] = [], mark = (v: string): string => { let i = values.indexOf(v); if (i < 0) i = values.push(v) - 1; return `[${word}-${i + 1}]`; };
  const lines = (list: readonly string[]): string[] => {
    const found = coverLines(list, startsInKey(list));
    return list.map((l, i) => {
      let out = "", at = 0;
      for (const r of found[i] ?? []) { if (r[0] < at || !valueHere(l, r, lang)) continue; out += l.slice(at, r[0]) + mark(l.slice(...r)); at = r[1]; }
      return at ? out + l.slice(at) : l;
    });
  };
  return {
    lines, text: (t) => lines(t.split("\n")).join("\n"), count: () => values.length,
    back(t) {
      let lost = false;
      const text = t.replace(new RegExp(String.raw`\[${word}-(\d+)\]`, "g"), (all, n: string) => { const v = values[Number(n) - 1]; if (v === undefined) lost = true; return v ?? all; });
      return { text, lost };
    },
  };
}
