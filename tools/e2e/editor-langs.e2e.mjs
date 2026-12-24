// Editor: the files people actually write. Colours for many languages, each file's own indentation, the project's
// .editorconfig, and the editing keys hands expect, in a real browser against the real host.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace, APP = "dev.mini.editor";
const put = (path, text) => { mkdirSync(join(ws, path, ".."), { recursive: true }); writeFileSync(join(ws, path), text); };
const disk = (path) => readFileSync(join(ws, path), "utf8");

const FILES = {
  "rota.py": `"""Who stands at which stall, and when."""
from dataclasses import dataclass


@dataclass
class Shift:
    person: str
    stall: str = "Bread"
    hours: float = 3.5


def longest(shifts: list[Shift]) -> Shift | None:
    # The first one wins when two are the same.
    best = None
    for shift in shifts:
        if best is None or shift.hours > best.hours:
            best = shift
    return best
`,
  "main.go": `package main

import "fmt"

// Stall is one table at the market.
type Stall struct {
\tName   string
\tPeople int
}

func main() {
\tfor i, s := range []Stall{{"Bread", 2}, {"Plants", 1}} {
\t\tfmt.Printf("%d: %s\\n", i, s.Name)
\t}
}
`,
  "deploy": `#!/usr/bin/env bash
set -euo pipefail

# Where the pages go.
TARGET="\${1:-staging}"

if [ "$TARGET" = "live" ]; then
  echo "Sending to $TARGET"
  for page in pages/*.html; do
    cp "$page" "/srv/$TARGET/"
  done
fi
`,
  "Makefile": "CC := gcc\nAPP = market\n\n.PHONY: all\nall: $(APP) ## Build it\n\t@echo \"Built $@\"\n\n$(APP): main.c\n\t$(CC) -o $@ $<\n",
  "ci.yml": "name: Checks\non:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4 # the code\n      - name: Test\n        run: |\n          make test\n        env:\n          CI: true\n",
  "Dockerfile": "# The kitchen display\nFROM node:22-alpine AS build\nWORKDIR /app\nCOPY package.json ./\nRUN npm ci && npm run build\nENV PORT=8080\nEXPOSE 8080\nCMD [\"node\", \"server.js\"]\n",
  "stalls.sql": "-- Stalls with room left\nSELECT s.name, COUNT(p.id) AS people\nFROM stalls s\nLEFT JOIN people p ON p.stall_id = s.id\nWHERE s.open = TRUE AND s.size > 2\nGROUP BY s.name\nORDER BY people DESC;\n",
  "fix.patch": "--- a/rota.py\n+++ b/rota.py\n@@ -8,3 +8,3 @@ class Shift:\n     stall: str\n-    hours: float = 3\n+    hours: float = 3.5\n",
  "main.tf": "# The bucket the pages live in\nresource \"aws_s3_bucket\" \"pages\" {\n  bucket = \"market-${var.stage}\"\n  tags = {\n    Team  = \"stalls\"\n    Count = 3\n    Live  = true\n  }\n}\n",
  "rota.ex": "defmodule Rota do\n  @doc \"The longest shift\"\n  def longest(shifts) when is_list(shifts) do\n    shifts |> Enum.max_by(& &1.hours, fn -> nil end)\n  end\nend\n",
  "Stall.java": "package market;\n\n/** One table. */\npublic class Stall {\n    private final String name;\n\n    public Stall(String name) {\n        this.name = name; // kept as given\n    }\n}\n",
  ".env": "# Only for this computer\nPORT=8080\nNAME=\"Riverside market\"\n",
  "App.vue": "<script setup lang=\"ts\">\nconst name: string = \"Bread\";\n</script>\n\n<template>\n  <p :class=\"kind\">{{ name }}</p>\n</template>\n\n<style scoped>\np { color: red; }\n</style>\n",
  "notes.md": "# Notes\n\nRun it like this:\n\n```python\nfor shift in shifts:\n    print(shift.person)  # each one\n```\n",
  "win/Makefile": "all: a b\r\n\techo a  \r\n\techo b",
  "web/.editorconfig": "root = true\n\n[*]\nindent_style = tab\ntrim_trailing_whitespace = true\ninsert_final_newline = true\n\n[*.{yml,json}]\nindent_style = space\nindent_size = 2\n",
  "web/menu.js": "export function menu() {\n  return [\"Soup\", \"Bread\"];  \n}",
};
for (const [p, text] of Object.entries(FILES)) put(p, text);

const treeRow = (path) => `.trow[data-path="${path}"]`;
const paneWidth = (page, w) => page.evaluate((px) => { document.querySelector("iframe").style.width = `${px}px`; }, w);

try {
  const { page, frame } = await t.open(APP, { w: 1100, h: 700, fresh: true, params: { path: "rota.py" } });
  const text = (sel) => frame.locator(sel).first().textContent();
  const open = async (path) => { await frame.click(treeRow(path)); await frame.waitForSelector(`.tabs [data-on="true"][title="${path}"]`); await page.waitForTimeout(350); };
  const doc = () => frame.evaluate(() => [...document.querySelectorAll(".cm-host .cm-line")].map((l) => l.textContent).join("\n"));
  const colours = () => frame.evaluate(() => new Set([...document.querySelectorAll(".cm-host .cm-line span[class]")].map((s) => getComputedStyle(s).color)).size);
  await frame.waitForSelector(".cm-content");

  await check("every kind of file has colours, its name and its own indentation in the bar", async () => {
    const want = { "rota.py": ["Python", "Spaces: 4"], "main.go": ["Go", "Tabs"], deploy: ["Shell script", "Spaces: 2"], Makefile: ["Makefile", "Tabs"], "ci.yml": ["YAML", "Spaces: 2"], Dockerfile: ["Dockerfile", "Spaces: 4"], "stalls.sql": ["SQL", "Spaces: 2"], "fix.patch": ["Changes (diff)", "Spaces: 2"], "main.tf": ["Terraform", "Spaces: 2"], "rota.ex": ["Elixir", "Spaces: 2"], "Stall.java": ["Java", "Spaces: 4"], ".env": ["Settings file", "Spaces: 2"], "App.vue": ["Vue", "Spaces: 2"], "notes.md": ["Markdown", "Spaces: 2"] };
    for (const [path, [lang, indent]] of Object.entries(want)) {
      await open(path);
      assert.equal(await text(".status .lang"), lang, path);
      assert.equal(await text(".status .indent"), indent, path);
      assert.ok((await colours()) >= (path === ".env" || path === "fix.patch" ? 2 : 3), `${path} has ${await colours()} colours`);
      await snap(page, `lang-${path.replace(/\W/g, "-")}`);
    }
  });

  await check("Enter and Tab write tabs in a makefile and four spaces in Python", async () => {
    await open("Makefile");
    await frame.click(".cm-host .cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("clean:");
    await page.keyboard.press("Enter");
    await page.keyboard.type("rm -f market");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    assert.match(disk("Makefile"), /clean:\n\trm -f market$/);
    await open("rota.py");
    await frame.click(".cm-host .cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("def shortest(shifts):");
    await page.keyboard.press("Enter");
    await page.keyboard.type("return min(shifts)");
    assert.match(await doc(), /def shortest\(shifts\):\n {4}return min\(shifts\)/);
  });

  await check("the keys: comment, copy, move, delete, several places, all of them real presses", async () => {
    await page.keyboard.press("ControlOrMeta+/");
    assert.match(await doc(), /\n {4}# return min\(shifts\)/);
    assert.equal(await page.locator('[role="dialog"]').count(), 0, "Mini's own list of shortcuts stays closed");
    await page.keyboard.press("ControlOrMeta+/");
    await page.keyboard.press("Shift+Alt+ArrowDown");
    assert.match(await doc(), /return min\(shifts\)\n {4}return min\(shifts\)/);
    await page.keyboard.press("ControlOrMeta+Shift+k");
    assert.doesNotMatch(await doc(), /return min\(shifts\)\n {4}return min\(shifts\)/);
    await page.keyboard.press("Home");
    await page.keyboard.press("ControlOrMeta+d");
    await page.keyboard.press("ControlOrMeta+d");
    assert.equal(await frame.locator(".cm-host .cm-selectionBackground").count() >= 1, true);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+F2");
    await page.waitForTimeout(100);
    assert.equal(await frame.locator(".cm-host .cm-cursor").count(), 2);
    await snap(page, "keys-all-like");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+Alt+ArrowUp");
    assert.equal(await frame.locator(".cm-host .cm-cursor").count(), 2);
    await page.keyboard.press("Escape");
  });

  await check("the indentation menu, then the whole file as one step, and Undo", async () => {
    await open("main.go");
    await frame.click(".status .indent");
    await frame.waitForSelector('[role="menu"][aria-label="Indent new lines with"]');
    await page.waitForTimeout(250);
    await snap(page, "indent-menu");
    await frame.click('[role="menuitem"]:has-text("2 spaces")');
    await frame.waitForSelector('[role="menuitem"]:has-text("Change the file to 2 spaces")');
    await page.waitForTimeout(150);
    await snap(page, "indent-menu-file");
    await frame.click('[role="menuitem"]:has-text("Change the file to 2 spaces")');
    assert.match(await doc(), /\n {4}fmt\.Printf/);
    assert.equal(await text(".status .indent"), "Spaces: 2");
    await page.keyboard.press("ControlOrMeta+z");
    if (!/\n\t\tfmt\.Printf/.test(await doc())) { await frame.click(".cm-host .cm-content"); await page.keyboard.press("ControlOrMeta+z"); }
    assert.match(await doc(), /\n\t\tfmt\.Printf/);
  });

  await check("another language from the keyboard", async () => {
    await frame.focus(".status .lang");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('input[aria-label="Find a language"]');
    await page.waitForTimeout(250);
    await snap(page, "lang-menu");
    await page.keyboard.type("rus");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.status .lang:text-is("Rust")');
    assert.equal(await frame.evaluate(() => document.activeElement?.classList.contains("lang")), true, "the focus is back on the button");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.lang-row:has-text("from the file")');
    await page.waitForTimeout(250);
    await snap(page, "lang-menu-back");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".lang-pick", { state: "detached" });
  });

  await check("More › Keyboard shortcuts", async () => {
    await frame.click('[aria-label="More"]');
    await page.waitForTimeout(200);
    await snap(page, "more-menu");
    await frame.click('[role="menuitem"]:has-text("Keyboard shortcuts")');
    await frame.waitForSelector(".act-shortcuts");
    await page.waitForTimeout(350);
    await snap(page, "keys-dialog");
    await page.keyboard.press("Escape");
    await frame.waitForSelector(".act-shortcuts", { state: "detached" });
  });

  await check("a file nobody edited is saved byte for byte, Windows endings, tabs and all", async () => {
    await frame.click(treeRow("win")); await frame.waitForSelector(treeRow("win/Makefile"));
    await open("win/Makefile");
    await frame.click(".cm-host .cm-content");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(500);
    assert.equal(disk("win/Makefile"), FILES["win/Makefile"]);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("!");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    assert.equal(disk("win/Makefile"), `${FILES["win/Makefile"]}!`);
  });

  await check(".editorconfig decides what is typed and what a Save writes, and nothing before that", async () => {
    await frame.click(treeRow("web")); await frame.waitForSelector(treeRow("web/menu.js"));
    await open("web/menu.js");
    await frame.waitForSelector('.status .indent:text-is("Tabs")');
    assert.equal(disk("web/menu.js"), FILES["web/menu.js"]);
    await frame.click(".cm-host .cm-content");
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.type("// Today\n");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector(".status .sb.saved");
    assert.equal(disk("web/menu.js"), "// Today\nexport function menu() {\n  return [\"Soup\", \"Bread\"];\n}\n");
    put("web/.editorconfig", "[*.js]\nindent_style = space\nindent_size = 8\n");
    await frame.waitForSelector('.status .indent:text-is("Spaces: 8")', { timeout: 15000 });
  });

  await check("pasted code goes in where it lands, and one Undo gives it as it was copied", async () => {
    await open("Stall.java");
    await frame.click('.cm-line:has-text("kept as given")');
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await frame.evaluate((code) => { const d = new DataTransfer(); d.setData("text/plain", code); document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, "if (name == null) {\n  throw new Error();\n}");
    await page.waitForTimeout(150);
    assert.match(await doc(), /\n {8}if \(name == null\) \{\n {12}throw new Error\(\);\n {8}\}/);
    await page.keyboard.press("ControlOrMeta+z");
    assert.match(await doc(), /\n {8}if \(name == null\) \{\n {2}throw new Error\(\);\n\}/);
  });

  await check("a narrow window keeps the bar on one line", async () => {
    await open("rota.py");
    await paneWidth(page, 420);
    await page.waitForTimeout(300);
    const box = await frame.locator(".status").boundingBox();
    assert.ok(box.height < 34, `the bar is ${box.height} high`);
    assert.ok(await frame.evaluate(() => { const s = document.querySelector(".status"); return s.scrollWidth <= s.clientWidth + 1; }), "nothing runs out of it");
    await snap(page, "narrow");
    await frame.click(".status .lang");
    await page.waitForTimeout(300);
    await snap(page, "narrow-lang");
    await page.keyboard.press("Escape");
    await page.close();
  });

  await check("dark", async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 700, theme: "dark", params: { path: "rota.py" } });
    await frame.waitForSelector(".cm-line span[class]");
    await page.waitForTimeout(400);
    await snap(page, "dark-python");
    await frame.click(".status .indent");
    await page.waitForTimeout(250);
    await snap(page, "dark-indent");
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
