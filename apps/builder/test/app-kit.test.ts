// The app kit (core/app/kit.ts): the stylesheet Mini supplies to every generated html app. It must be in the preview and in
// the installed page, before the app's own styles, and the prompt must describe exactly what it holds.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { APP_KIT_ATTR, APP_KIT_CLASSES, APP_KIT_CSS, APP_KIT_PROMPT, APP_KIT_VARS, appKitCss, appKitStyle, ownedByApp } from "../src/core/app/kit";
import { systemPrompt } from "../src/core/app/prompt";
import { BRIDGE_CSS, KIT_OWNED_VARS, sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const SCRIPT = "document.getElementById('add').addEventListener('click', () => { document.title = 'x'; });";
const page = (style: string, body = '<main class="page"><button id="add" class="button primary">Add</button></main>') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tasks</title>
<style>${style}</style>
</head>
<body>
${body}
<script>
${SCRIPT}
</script>
</body>
</html>`;

/** An app as the new prompt asks for it: no variables, no base styles, only its own rule. */
const NEW_APP = page(".board{display:grid;gap:12px;color:var(--text)}");
/** An app made before the kit: its own palette, light and dark, and its own card, button, row and empty state. */
const OLD_APP = page(
  ':root{--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b}:root.dark,:root[data-theme="dark"]{--page:#0f0f12}' +
    "body{margin:0;background:var(--page)}.card{background:var(--card)}.btn{height:36px}.list .item{padding:12px;border-bottom:1px solid var(--border)}.empty{text-align:center}",
  '<div class="card"><button id="add" class="btn">Add</button><ul class="list"><li class="item">One</li></ul></div>',
);

function installed(html: string): string {
  const draft: Draft = { ...draftOf("focus"), app: { html, header: { name: "Tasks", description: "A list.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } };
  return unzipStored(installPackage(draft))["ui/index.html"] ?? "";
}
const preview = (html: string, theme: "light" | "dark" = "light") => buildAppDoc(html, { theme });

const kitOf = (doc: string) => new RegExp(`<style ${APP_KIT_ATTR}>\\n([\\s\\S]*?)\\n</style>`).exec(doc)?.[1];
/** Every class name a selector of `css` uses, the theme's own (`:root.dark`, `:not(.light)`) aside. Declarations hold no `.name` that starts with a letter. */
const classesIn = (css: string) => [...new Set([...css.matchAll(/(?<!:root|:not\()\.([a-z][a-z-]*)(?=[^{}]*\{)/g)].map((m) => m[1] ?? ""))];
const declared = (block: string) => [...block.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);

describe("the kit stylesheet", () => {
  it("stays a few KB", () => {
    expect(new TextEncoder().encode(APP_KIT_CSS).length).toBeLessThan(5 * 1024);
  });

  it("defines exactly the classes in its table", () => {
    expect(classesIn(APP_KIT_CSS).sort()).toEqual(APP_KIT_CLASSES.map(([name]) => name).sort());
  });

  it("uses only the variables it tells apps about", () => {
    const used = [...new Set([...APP_KIT_CSS.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] ?? ""))];
    expect(used.filter((v) => !(APP_KIT_VARS as readonly string[]).includes(v))).toEqual([]);
  });

  it("never declares the colours that are Mini's own, so the shell's accent still reaches the app", () => {
    for (const name of KIT_OWNED_VARS) expect(APP_KIT_CSS).not.toMatch(new RegExp(`${name}\\s*:`));
  });

  it("every variable an app may use is Mini's own, or declared by the kit and mapped by the bridge", () => {
    const own = declared(APP_KIT_CSS);
    const bridged = declared(BRIDGE_CSS);
    for (const name of APP_KIT_VARS) {
      if ((KIT_OWNED_VARS as readonly string[]).includes(name)) continue;
      expect(own).toContain(name);
      expect(bridged).toContain(name);
    }
  });

  it("gives the dark values under the system setting unless .light, and under .dark and data-theme", () => {
    const system = /@media \(prefers-color-scheme:dark\)\{:root:not\(\.light\)\{([^}]*)\}\}/.exec(APP_KIT_CSS)?.[1];
    const forced = /:root\.dark,:root\[data-theme="dark"\]\{([^}]*)\}/.exec(APP_KIT_CSS)?.[1];
    expect(system).toBe("--page:#0f0f12;--card:#17171c;--border:#2a2a33;--text:#f4f4f5");
    expect(forced).toBe(system);
    expect(/^:root\{([^}]*)\}/.exec(APP_KIT_CSS)?.[1]).toContain("--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b");
  });

  it("shares no class name with Mini's own kit, so none of its rules reach a generated app", () => {
    const shared = ["tokens", "tactile", "keyboard", "flow"].map((f) => readFileSync(new URL(`../node_modules/@mini/kit/src/${f}.css`, import.meta.url), "utf8")).join("\n");
    for (const [name] of APP_KIT_CLASSES) {
      // A rule that needs one of Mini's classes next to the name (`.btn.primary`, `:not(.primary, .danger)`) cannot match here.
      const bare = [...shared.matchAll(new RegExp(`([^{}\\n]{0,80})\\.${name}(?![\\w-])`, "g"))].filter((m) => !/(?:\.[\w-]+|:not\([^)]*)$/.test(m[1] ?? ""));
      expect(bare.map((m) => m[0])).toEqual([]);
    }
  });
});

describe("the kit in the page", () => {
  it("is in the preview and in the installed page, the same text", () => {
    const a = kitOf(preview(NEW_APP));
    const b = kitOf(installed(NEW_APP));
    expect(a).toBe(APP_KIT_CSS);
    expect(b).toBe(APP_KIT_CSS);
  });

  it("comes after Mini's tokens and before the app's own styles and the bridge, in both", () => {
    for (const doc of [preview(NEW_APP), installed(NEW_APP)]) {
      const kit = doc.indexOf(`<style ${APP_KIT_ATTR}>`);
      const own = doc.indexOf(".board{display:grid");
      const bridge = doc.indexOf("data-mini-bridge");
      expect(kit).toBeGreaterThan(0);
      expect(kit).toBeLessThan(own);
      expect(own).toBeLessThan(bridge);
      expect(doc.match(new RegExp(APP_KIT_ATTR, "g"))).toHaveLength(1);
    }
    const previewDoc = preview(NEW_APP);
    expect(previewDoc.indexOf("--ground")).toBeLessThan(previewDoc.indexOf(`<style ${APP_KIT_ATTR}>`));
    const installedDoc = installed(NEW_APP);
    expect(installedDoc.indexOf("/shared/v1/kit.css")).toBeLessThan(installedDoc.indexOf(`<style ${APP_KIT_ATTR}>`));
  });

  it("the dark preview carries the dark values and switches the page to dark", () => {
    const doc = preview(NEW_APP, "dark");
    expect(kitOf(doc)).toContain(':root.dark,:root[data-theme="dark"]{--page:#0f0f12');
    expect(doc).toContain('"theme":"dark"');
  });

  it("an app that defines no variables and no base styles passes the checks", () => {
    expect(checkApp(sanitize(NEW_APP).html, { icon: "list" })).toEqual([]);
  });
});

describe("an app made before the kit", () => {
  it("is seen to style itself", () => {
    expect(ownedByApp(OLD_APP)).toEqual({ classes: ["item", "empty"], base: true });
    expect(ownedByApp(NEW_APP)).toEqual({ classes: [], base: false });
  });

  it("gets no kit rule for a class it has its own rule for, and no base rules, so its look does not change", () => {
    const css = appKitCss(OLD_APP);
    expect(classesIn(css)).not.toContain("item");
    expect(classesIn(css)).not.toContain("empty");
    expect(css).not.toContain("box-sizing:border-box}");
    expect(css).not.toMatch(/(^|\n)h1\{/);
    // What it does not style itself is still there, and so are the variables.
    expect(classesIn(css)).toContain("panel");
    expect(css).toContain("--page:#f8f8fa");
    expect(kitOf(preview(OLD_APP))).toBe(css);
    expect(kitOf(installed(OLD_APP))).toBe(css);
  });

  it("its own styles still come after the kit", () => {
    for (const doc of [preview(OLD_APP), installed(OLD_APP)]) expect(doc.indexOf(`<style ${APP_KIT_ATTR}>`)).toBeLessThan(doc.indexOf(".card{background:var(--card)}"));
  });

  it("a class that only works on another goes with it", () => {
    const css = appKitCss(page(".button{height:30px}"));
    for (const name of ["button", "primary", "danger", "icon"]) expect(classesIn(css)).not.toContain(name);
    expect(classesIn(css)).toContain("field");
  });

  it("a second class or a state on a kit class is not a rule of its own for it", () => {
    expect(ownedByApp(page(".item.done{opacity:.6}.item:hover{color:var(--accent)}.button.big{min-height:44px}")).classes).toEqual([]);
  });

  it("the kit's own element and the bridge are not read as the app's styles", () => {
    expect(ownedByApp(preview(NEW_APP).replace(/<style>[\s\S]*?<\/style>/g, ""))).toEqual({ classes: [], base: false });
  });

  it("appKitStyle without a page is the whole kit", () => {
    expect(appKitStyle()).toBe(`<style ${APP_KIT_ATTR}>\n${APP_KIT_CSS}\n</style>`);
  });
});

describe("the prompt and the kit", () => {
  it("the system prompt carries the kit's lines", () => {
    expect(systemPrompt()).toContain(APP_KIT_PROMPT);
  });

  it("names every class the kit defines and no class it does not", () => {
    const named = [...new Set([...systemPrompt().matchAll(/(?<![\w)])\.([a-z][a-z-]*)\b/g)].map((m) => m[1] ?? ""))];
    expect(named.sort()).toEqual(classesIn(APP_KIT_CSS).sort());
  });

  it("names every variable an app may use and no other", () => {
    const named = [...new Set([...systemPrompt().matchAll(/(--[a-z][\w-]*)/g)].map((m) => m[1] ?? ""))];
    expect(named.sort()).toEqual([...APP_KIT_VARS].sort());
  });

  it("no longer asks the model to write the palette or the base styles", () => {
    const prompt = systemPrompt();
    for (const old of ["#f8f8fa", "#0f0f12", "prefers-color-scheme", "System font stack", "14px radius"]) expect(prompt).not.toContain(old);
    expect(prompt).toContain("Keep the file under 16 KB");
  });
});
