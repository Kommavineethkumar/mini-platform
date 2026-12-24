// "Ask the Agent to write tests for it": the request that waits in the Agent's box, never sent from here. It names the file, the place
// where this project keeps such tests (worked out from the tests its neighbours have) and the project's own runner.
import type { ProjectReader } from "../../../terminal/src/projectCommands";
import { fenced, MAX_ASK_CHARS } from "../ask";
import { maySecret } from "../gitchanges/secrets";
import { distance } from "../names/model";
import { basename, dirname, extname, join } from "../paths";
import { isTestFile } from "../scripts/testFiles";
import { commandOf, type RunOptions, wholeRunFor } from "../scripts/testRuns";
import { codeNamed, langOfFile, stemOfTest } from "./byName";
import { holdsOwnTests } from "./find";
import type { Project } from "./uses";

/** Where the tests of a file go. */
export interface Home {
  path: string;
  /** Another test of this project, kept that way. Without one the place is only the usual one for the language. */
  like?: string;
}
/** Neighbours asked for the file they are for; each costs a look through the list of files. */
const MAX_PAIRS = 40;
const bareOf = (path: string): string => basename(path).replace(/\.[^.]+$/, "");

/** The name a test of `code` gets when it is made like `test`, which is for the file called `stem`. */
function nameLike(code: string, test: string, stem: string): string {
  const own = bareOf(code), t = basename(test), at = t.toLowerCase().indexOf(stem.toLowerCase());
  if (!stem || at < 0) return `${own}.test.${extname(basename(code))}`;
  const before = t.slice(0, at), after = t.slice(at + stem.length), ext = extname(t), mine = extname(basename(code));
  // A component's test holds tags too, so it keeps the code's own ending; plain JavaScript tests of TypeScript stay that.
  const end = /^[jt]sx$/.test(mine) && ext === mine.slice(0, 2) ? mine : ext;
  return `${before}${own}${after.slice(0, after.length - ext.length)}${end}`;
}
/** The folder that stands to `code` as `test`'s does to the file it is for. */
function folderLike(code: string, test: string, pair: string): string | null {
  const c = dirname(code), t = dirname(test).split("/").filter(Boolean), p = dirname(pair).split("/").filter(Boolean);
  if (t.join("/") === p.join("/")) return c;
  if (p.every((d, i) => t[i] === d)) return [...c.split("/").filter(Boolean), ...t.slice(p.length)].join("/"); // `__tests__` beside it
  let head = 0, tail = 0;
  while (head < t.length && head < p.length && t[head] === p[head]) head++;
  while (tail < t.length - head && tail < p.length - head && t[t.length - 1 - tail] === p[p.length - 1 - tail]) tail++;
  const from = p.slice(0, p.length - tail).join("/"), to = t.slice(0, t.length - tail).join("/");
  if (c !== from && !c.startsWith(from ? `${from}/` : "")) return null;
  const rest = c === from ? "" : c.slice(from ? from.length + 1 : 0);
  // One flat folder of tests: nothing says that a deeper file gets a folder of its own there.
  return tail || !rest ? join(to, rest).replace(/\/$/, "") : to;
}

export function homeOf(code: string, files: readonly string[]): Home {
  const lang = langOfFile(code), own = bareOf(code), dir = dirname(code);
  if (lang === "go") return { path: join(dir, `${own}_test.go`), ...one(files.find((f) => f.endsWith("_test.go"))) };
  const near = files.filter((f) => f !== code && isTestFile(f) && langOfFile(f) === lang).sort((a, b) => distance(code, a) - distance(code, b) || (a < b ? -1 : 1)).slice(0, MAX_PAIRS);
  for (const test of near) {
    const [pair] = codeNamed(test, files), folder = pair && folderLike(code, test, pair);
    if (pair && folder !== null && folder !== undefined) return { path: join(folder, nameLike(code, test, stemOfTest(test))), like: test };
  }
  // Tests, but none that says by its name which file it is for: beside the nearest one, named the same way.
  const [first] = near;
  if (first && lang !== "rs") return { path: join(dirname(first), nameLike(code, first, stemOfTest(first))), like: first };
  switch (lang) {
    case "py": return { path: join(top(dir, "tests"), `test_${own}.py`) };
    case "rs": return { path: code };
    case "rb": return { path: join(top(dir, "spec"), `${own}_spec.rb`) };
    case "java": return { path: join(dir.replace(/(^|\/)src\/main\//, "$1src/test/"), `${own}Test.${extname(basename(code))}`) };
    default: return { path: join(dir, `${own}.test.${/^(?:vue|svelte)$/.test(extname(basename(code))) ? "ts" : extname(basename(code))}`) };
  }
}
const one = (like: string | undefined) => (like ? { like } : {});
/** `name` beside the folder of code at the top of `dir`: tests/ for src/shop. */
const top = (dir: string, name: string): string => { const at = dir.split("/").findIndex((d) => /^(?:src|lib|app)$/.test(d)); return join(at < 0 ? "" : dir.split("/").slice(0, at).join("/"), name); };

/** A text that says no more than which runner a project's package.json is for. */
const BLANK: Record<string, string> = { js: 'test("", () => {});', py: "import pytest\ndef test_x(): pass\n", go: "package x\nfunc TestX(t *testing.T) {\n}\n", rs: "#[test]\nfn x() {\n}\n", java: "class X {}", rb: "x" };
/** The words before the names: "npx vitest run", "node --test". */
async function runnerFor(home: Home, project: Project, io: ProjectReader, o: RunOptions): Promise<{ command: string; folder: string } | null> {
  const lang = langOfFile(home.path), blank = BLANK[lang] ?? "", texts = [home.like ? await project.folder.read(home.like) : null, blank, ...(lang === "js" ? [`import test from "node:test";\n${blank}`] : [])];
  for (const text of texts) {
    if (!text) continue;
    if (text !== texts[0] && text.includes("node:test") && !(await saysNodeTest(home.path, project))) continue;
    const w = await wholeRunFor(home.path, text, io, o).catch(() => null), command = w && commandOf(w.start, [...(w.join ? [`${w.join}${w.words.flat().join(",")}`] : w.words.flat()), ...(w.only ?? [])], o.quote);
    if (w && command) return { command, folder: w.folder };
  }
  return null;
}
async function saysNodeTest(path: string, project: Project): Promise<boolean> {
  for (let d = dirname(path); ; d = dirname(d)) {
    const text = await project.folder.has(join(d, "package.json")) ? await project.folder.read(join(d, "package.json")) : null;
    if (text !== null) return /"[^"]*\bnode\b[^"]*--test\b/.test(text);
    if (!d) return false;
  }
}

/** Files named in one request, so that what comes back can be read. */
export const MAX_FILES = 5;
/** The `ask.agent` hand-off for one file, or for a few changed ones that have no tests. */
export async function writeAsk(paths: readonly string[], project: Project, io: ProjectReader, o: RunOptions = {}) {
  const files = paths.slice(0, MAX_FILES), homes = files.map((p) => homeOf(p, project.files)), [home] = homes, [code] = files;
  if (!home || !code) return null;
  // Rust that keeps its tests in the same file elsewhere keeps them there here too.
  const inside = home.path === code, own = inside && (await Promise.all(project.files.filter((f) => f.endsWith(".rs") && f !== code).slice(0, 20).map(async (f) => holdsOwnTests(f, (await project.folder.read(f)) ?? "")))).some(Boolean);
  const how = await runnerFor(home, project, io, o), single = files.length === 1, sentences: string[] = [];
  if (single) sentences.push(`Write tests for \`${code}\`.`, inside ? `Put them in a tests module at the end of the same file${own ? ", as this project does" : ""}.` : home.like ? `Put them in \`${home.path}\`, the way \`${home.like}\` is kept.` : `This project has no tests of this kind yet, so put them in \`${home.path}\` unless you find a better place.`);
  else sentences.push(`Write tests for these files:\n${files.map((f, i) => `- \`${f}\`, in ${homes[i]?.path === f ? "a tests module at the end of it" : `\`${homes[i]?.path}\``}`).join("\n")}\n${home.like ? `Write them the way \`${home.like}\` is written.` : "This project has no tests of this kind yet, so choose a better place if you find one."}`);
  if (how) sentences.push(`${single ? "They run" : "The first of them runs"} with \`${how.command}\`${how.folder ? ` in \`${how.folder}\`` : ""}.`);
  else sentences.push("Look up which test runner this project uses first.");
  sentences.push(`Test what the code does now, and tell me if something in it looks wrong instead of changing it.`);
  const attachments: { kind: string; title: string; text: string }[] = [];
  let room = MAX_ASK_CHARS;
  for (const f of files) {
    const text = maySecret(f) ? null : await project.folder.read(f);
    if (text?.trim() && text.length <= room) { room -= text.length; attachments.push({ kind: "file", title: f, text: fenced(text, extname(basename(f))) }); }
  }
  return { intent: "ask.agent" as const, data: { prompt: sentences.join(" "), attachments } };
}
