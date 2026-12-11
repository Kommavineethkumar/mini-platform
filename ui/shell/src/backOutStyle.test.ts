// Backing out is never destructive (developer/ui-guidelines.md): Cancel, Close, Dismiss, Not now, Back, Go back,
// Keep editing and Never mind are plain or ghost buttons. Danger is for the action that loses something, so a
// back-out drawn in red reads as the risky choice. This scans the shell, the kit and every app for a danger-styled
// control whose whole label is a back-out. It reads one line at a time and only literal labels: a label on the
// next line, or a computed one, is not covered.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const appsDir = join(repo, "apps");
const roots = [here, join(repo, "ui/kit/src"), ...readdirSync(appsDir).map((app) => join(appsDir, app, "src"))];
const SKIP_DIR = new Set(["node_modules", "dist"]);
const isSource = (name: string) => /\.tsx?$/.test(name) && !/\.test\./.test(name);
const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (isDir(path)) return SKIP_DIR.has(name) ? [] : walk(path);
  return isSource(name) ? [path] : [];
});

const LABEL = "(?:Cancel|Close|Dismiss|Not now|Back|Go back|Keep editing|Never mind)";
// A literal as written in source: "Cancel", 'Cancel' or `Cancel`.
const QUOTED = `(["'\`])${LABEL}\\1`;
// The word in any spelling: kind="danger", kind={x ? "danger" : ""}, tone="danger", a bare `danger` prop, class="btn danger".
const DANGER = /\bdanger\b/;
// The whole text of the element is the label (bare, or as a string in braces), and then the next tag starts.
const TEXT_IS_LABEL = new RegExp(`^\\s*(?:${LABEL}|\\{\\s*${QUOTED}\\s*\\})\\s*<`, "i");
// The label handed over as a prop instead: label="Cancel", confirm={"Close"}.
const PROP_IS_LABEL = new RegExp(`\\b(?:label|confirm|confirmLabel)\\s*=\\s*(?:${QUOTED}|\\{\\s*${QUOTED}\\s*\\})`, "i");
const KEY_IS_LABEL = new RegExp(`\\b(?:label|confirm|confirmLabel)\\s*:\\s*${QUOTED}`, "i");
const KEY_IS_DANGER = /\bdanger\s*:\s*true\b/;

/** Where the opening tag that starts at `from` ends: the index of its `>`, or -1 when the line ends first. Braces and quotes are skipped, so `=>` and a `>` inside a string do not end it. */
function tagEnd(line: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < line.length; i++) {
    const c = line.charAt(i);
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return i;
  }
  return -1;
}

/** Each object literal on the line, as its own top level: what sits in a nested pair of braces is left out. */
function objectLiterals(line: string): string[] {
  const open: string[] = [];
  const done: string[] = [];
  for (const c of line) {
    if (c === "{") open.push("");
    else if (c === "}") { const body = open.pop(); if (body !== undefined) done.push(body); }
    else if (open.length > 0) open[open.length - 1] += c;
  }
  return done;
}

function lineHits(line: string): boolean {
  if (!DANGER.test(line)) return false;
  for (const tag of line.matchAll(/<[A-Za-z][\w.]*/g)) {
    const from = tag.index + tag[0].length;
    const end = tagEnd(line, from);
    const attrs = end < 0 ? line.slice(from) : line.slice(from, end);
    if (!DANGER.test(attrs)) continue;
    if (PROP_IS_LABEL.test(attrs)) return true;
    if (end >= 0 && TEXT_IS_LABEL.test(line.slice(end + 1))) return true;
  }
  return objectLiterals(line).some((body) => KEY_IS_DANGER.test(body) && KEY_IS_LABEL.test(body));
}

/** The lines of `text` that style a back-out as danger, each as "line number: source". */
function backOutHits(text: string): string[] {
  return text.split("\n").flatMap((line, i) => (lineHits(line) ? [`${i + 1}: ${line.trim()}`] : []));
}

describe("a back-out is never styled as danger", () => {
  it("scans the shell, the kit and the apps", () => {
    expect(roots.length).toBeGreaterThan(3);
    const files = roots.filter(isDir).flatMap(walk);
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.endsWith("pages/common/ui.tsx"))).toBe(true);
    expect(files.some((f) => f.includes("/ui/kit/src/"))).toBe(true);
    expect(files.some((f) => f.includes("/apps/"))).toBe(true);
    expect(files.filter((f) => /\.test\.|node_modules|\/dist\//.test(f))).toEqual([]);
  });

  it("no back-out button, link or menu item is danger", () => {
    const bad = roots.filter(isDir).flatMap(walk).flatMap((f) => backOutHits(readFileSync(f, "utf8")).map((hit) => `${relative(repo, f)}:${hit}`));
    expect(bad).toEqual([]);
  });

  it("catches each spelling of danger on a back-out label", () => {
    const caught = [
      '<Button kind="danger">Cancel</Button>',
      '<Button kind={x ? "danger" : ""}>Close</Button>',
      "<MenuItem danger>Dismiss</MenuItem>",
      '<LinkButton tone="danger">Not now</LinkButton>',
      '{ label: "Cancel", danger: true }',
      '<button class="btn danger" onClick={() => close()}>Go back</button>',
      '<Button kind="danger" onClick={(e) => { if (a > b) leave(e); }}>Keep editing</Button>',
      '<Button kind="danger">{"Never mind"}</Button>',
      "<Button kind='danger'> Back </Button>",
      '<ConfirmDialog title="Leave?" confirm="Cancel" danger onConfirm={leave} onClose={stay} />',
      '<Button kind="danger" label="Close" icon="x" />',
      'const items = [{ label: "Rename" }, { danger: true, onClick: () => { stop(); }, label: "Dismiss" }];',
      "confirmWith({ confirmLabel: 'Not now', danger: true })",
      '{busy ? null : <Button kind="danger" onClick={stop}>Cancel</Button>}',
    ];
    for (const line of caught) expect(backOutHits(line), line).toEqual([`1: ${line}`]);
  });

  it("lets through an action, a loss, and a plain back-out", () => {
    const fine = [
      '<Button kind="danger">Close and stop the app</Button>',
      '<Button kind="danger">Cancel job</Button>',
      '<Button kind="danger">Discard</Button>',
      '<Button kind="danger">Delete list</Button>',
      "<Button>Cancel</Button>",
      '<Button kind="ghost" onClick={close}>Close</Button>',
      "<MenuItem danger>Close all private tabs</MenuItem>",
      '<Button onClick={onClose}>Cancel</Button><Button kind="danger" onClick={remove}>Delete list</Button>',
      '<Button kind="danger" onClick={remove}>Delete list</Button><Button onClick={onClose}>Cancel</Button>',
      '{ label: "Cancel job", danger: true }',
      '{ label: "Cancel" }, { label: "Delete", danger: true }',
      '{ label: "Cancel", danger: false }',
      '<ConfirmDialog title="Cancel the run?" confirm="Cancel run" danger onConfirm={stop} onClose={close} />',
      '<Button kind="danger"><Icon name="x" /> Backup and erase</Button>',
    ];
    for (const line of fine) expect(backOutHits(line), line).toEqual([]);
  });

  it("numbers the lines of a file", () => {
    expect(backOutHits('const a = 1;\n  <Button kind="danger">Cancel</Button>\nconst b = 2;')).toEqual(['2: <Button kind="danger">Cancel</Button>']);
  });
});
