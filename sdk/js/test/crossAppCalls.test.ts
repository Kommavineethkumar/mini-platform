// What one app asks of another must be allowed by its own manifest. An app whose `actions.invoke` names its actions gets
// `action_not_declared` for any other (crates/mini-host/src/dispatch.rs), and a test that stands in for the host never sees that: the
// button is there, the call is right, and it is refused for everybody. So every action of another app that an app's code names is in its
// list, an app that opens another app may do so (`shell.views`), and an intent that ends in an action hands on everything the action keeps.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url);
type Manifest = {
  actions?: { id: string; input?: { properties?: Record<string, unknown> } }[];
  capabilities?: { id: string; actions?: string[] }[];
  intents?: { intent: string; action?: string; map?: Record<string, unknown> }[];
};
const apps = new Map<string, Manifest>();
for (const d of readdirSync(repo("apps"))) if (existsSync(repo(`apps/${d}/manifest.json`))) apps.set(d, JSON.parse(readFileSync(repo(`apps/${d}/manifest.json`), "utf8")) as Manifest);
const owner = new Map([...apps].flatMap(([d, m]) => (m.actions ?? []).map((a) => [a.id, d] as const)));

/** Named in the code and never called by it. Each says what it is there for. */
const ONLY_NAMED: Record<string, readonly string[]> = {
  // Suggested to an assistant beside the answer (`also`), which calls them itself and under the person's rules for it.
  "trips": ["sharedcosts.group.add.v1", "sharedcosts.group.update.v1", "sharedcosts.group.delete.v1"],
  // Looked for in the list of actions, to know whether Tables is here. Tables is opened by its view.
  "reader": ["tables.open.v1"],
  // For whoever hands `discoverKitPalette` a way to call; nothing in Creative does yet.
  "creative": ["canvas.kit.list.v1", "builder.kit.list.v1"],
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(repo(dir))) {
    if (["node_modules", "dist", "test"].includes(name) || name.startsWith(".")) continue;
    const p = `${dir}/${name}`;
    if (statSync(repo(p)).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.(test|bench)\./.test(name)) out.push(p);
  }
  return out;
}
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
/** Another app's actions that the code of `app` names as a whole text. */
function named(app: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(repo(`apps/${app}/src`))) return out;
  for (const f of sources(`apps/${app}/src`)) for (const [, id = ""] of code(readFileSync(repo(f), "utf8")).matchAll(/["'`]([a-z][A-Za-z]*(?:\.[A-Za-z0-9]+)+\.v\d+)["'`]/g)) if (owner.has(id) && owner.get(id) !== app) out.add(id);
  return out;
}
const allows = (list: readonly string[], id: string) => list.some((x) => x === id || (x.startsWith("*.") && id.endsWith(x.slice(1))));

describe("calls from one app to another", () => {
  it("are in the caller's own list, where its manifest has one", () => {
    const refused: string[] = [];
    for (const [app, m] of apps) {
      const cap = (m.capabilities ?? []).find((c) => c.id === "actions.invoke");
      if (cap && !cap.actions) continue;
      for (const id of named(app)) if (!allows(cap?.actions ?? [], id) && !ONLY_NAMED[app]?.includes(id)) refused.push(`${app} calls ${id}`);
    }
    expect(refused).toEqual([]);
  });

  it("lead to an action that is there", () => {
    const gone = [...apps].flatMap(([app, m]) => (m.capabilities ?? []).filter((c) => c.id === "actions.invoke").flatMap((c) => (c.actions ?? []).filter((id) => !id.startsWith("*.") && !owner.has(id)).map((id) => `${app}: ${id}`)));
    expect(gone).toEqual([]);
  });
});

/** May not open another app yet: a new permission for everyone who has the app is its owner's to decide (apps/files/src/shelf/sent.ts). */
const WAITS_FOR_VIEWS = ["files"];

describe("another app's view", () => {
  it("is opened only by an app whose manifest may open views", () => {
    const refused: string[] = [];
    for (const [app, m] of apps) {
      if (!existsSync(repo(`apps/${app}/src`)) || WAITS_FOR_VIEWS.includes(app) || (m.capabilities ?? []).some((c) => c.id === "shell.views")) continue;
      for (const f of sources(`apps/${app}/src`)) if (/openView\(\{\s*app:\s*["'`]dev\./.test(code(readFileSync(repo(f), "utf8")))) refused.push(f);
    }
    expect(refused).toEqual([]);
  });
});

describe("intents that end in an action", () => {
  it("hand on the way back when the action keeps one", () => {
    const lost: string[] = [];
    for (const [app, m] of apps) for (const i of m.intents ?? []) {
      const takes = (m.actions ?? []).find((a) => a.id === i.action)?.input?.properties ?? {};
      if (i.map && "back" in takes && i.map.back !== "$.back") lost.push(`${app}: ${i.intent}`);
    }
    expect(lost).toEqual([]);
  });
});
