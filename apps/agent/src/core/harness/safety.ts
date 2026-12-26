// The security indicator: a fixed rule over what the Agent wrote in a run (files, notes, commands, code in its answer). It looks
// for a short list of plain mistakes and says where. Finding nothing means that this rule found nothing, and is said that way.
// Pure.
import { looksSecret } from "../memory/safety";
import type { Run, Step } from "../types";

export type Weight = "risky" | "look";
export interface Finding { weight: Weight; what: string; where: string }

const MAX_TEXT = 200_000, MAX_FINDINGS = 8;
/** What a line looks like, and what is wrong with it. `risky`: it does harm as it stands. `look`: it may be meant. */
const RULES: readonly { weight: Weight; what: string; re: RegExp }[] = [
  { weight: "risky", what: "Runs a program straight from the internet", re: /\b(?:curl|wget)\b[^\n|;]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\biex\s*\(?\s*(?:irm|iwr|invoke-webrequest)\b/i },
  { weight: "risky", what: "Switches off the check that a site is who it says", re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|verify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|\bcurl\b[^\n]*\s(?:-k|--insecure)\b|sslVerify\s+false/ },
  { weight: "risky", what: "Deletes far more than one folder", re: /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(?:--no-preserve-root\s+)?(?:\/|~|\$HOME|\/\*)(?:\s|$)/i },
  { weight: "look", what: "Runs text as code", re: /\beval\s*\(|\bnew Function\s*\(|\bexec\s*\(\s*(?:f["']|["'][^"'\n]*["']\s*[+%]|request|input)|\bos\.system\s*\(|shell\s*=\s*True/ },
  { weight: "look", what: "Puts text into a page without cleaning it", re: /\.innerHTML\s*\+?=(?!=)(?!\s*["'`][^$"'`]*["'`]\s*;?\s*$)|dangerouslySetInnerHTML|\bv-html\s*=|document\.write\s*\(/m },
  { weight: "look", what: "Builds a database question out of text", re: /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n;]{0,120}(?:["']\s*(?:\+|%|\.format)|\$\{|f["'])/ },
  { weight: "look", what: "Lets everybody change a file", re: /\bchmod\s+(?:-R\s+)?(?:0?777|a\+w|o\+w)\b/ },
  { weight: "look", what: "Lets any site in", re: /Access-Control-Allow-Origin["']?\s*[:,]\s*["']\*/i },
  { weight: "look", what: "Uses an old way to protect passwords", re: /\b(?:md5|sha1)\s*\([^)\n]*pass(?:word|wd)/i },
];

/** Looks through one piece of text. */
export function findingsIn(text: string, where: string): Finding[] {
  const t = text.slice(0, MAX_TEXT), out: Finding[] = [];
  if (looksSecret(t)) out.push({ weight: "risky", what: "Holds something that looks like a password, a key or a card number", where });
  for (const r of RULES) if (r.re.test(t)) out.push({ weight: r.weight, what: r.what, where });
  return out;
}

const strings = (v: unknown, out: string[] = [], depth = 0): string[] => {
  if (depth > 5 || out.length > 200) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1);
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out, depth + 1);
  return out;
};
/** A step that wrote or ran something: only what the Agent gave it is looked at, not what came back. */
const wrote = (s: Step): boolean => s.kind === "tool" && !s.blocked && !s.simulated && s.status === "ok" && s.input !== undefined && ((!!s.risk && s.risk !== "read") || !!s.action?.includes("bash_background"));

export interface SafetyCheck { findings: Finding[]; looked: number }

/** What the run produced, each step by its title, and the code in its answer. `looked`: how many pieces there were to look at. */
export function checkSafety(run: Pick<Run, "steps" | "segments">): SafetyCheck {
  const findings: Finding[] = [];
  let looked = 0;
  const look = (text: string, where: string) => {
    if (!text.trim()) return;
    looked++;
    for (const f of findingsIn(text, where)) if (findings.length < MAX_FINDINGS && !findings.some((x) => x.what === f.what && x.where === f.where)) findings.push(f);
  };
  for (const s of run.steps) if (wrote(s)) look(strings(s.input).join("\n"), s.title);
  const answer = run.segments.flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n");
  look([...answer.matchAll(/```[^\n]*\n([\s\S]*?)(?:```|$)/g)].map((m) => m[1] ?? "").join("\n"), "the answer");
  return { findings, looked };
}
