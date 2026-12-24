// What a Linux desktop shows for Mini outside its window: the launcher entry and the software centre page.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const ENTRY = "packaging/linux/mini.desktop";
const INFO = "packaging/linux/dev.mini.Mini.metainfo.xml";

/** { group: { key: value } } */
function readEntry() {
  const groups = {};
  let group;
  for (const line of readFileSync(ENTRY, "utf8").split("\n")) {
    const head = /^\[(.+)\]$/.exec(line);
    if (head) group = groups[head[1]] = {};
    else if (line.includes("=")) group[line.slice(0, line.indexOf("="))] = line.slice(line.indexOf("=") + 1);
  }
  return groups;
}
const list = (value) => (value ?? "").split(";").filter(Boolean);
const have = (tool) => spawnSync(tool, ["--version"]).error === undefined;

test("the launcher entry says what the window is and is one main window", () => {
  const main = readEntry()["Desktop Entry"];
  assert.equal(main.StartupWMClass, "mini");
  assert.equal(main.SingleMainWindow, "true", "or docks offer a New Window that only shows the same one");
  assert.ok(main.Comment.length <= 60 && !main.Comment.endsWith("."), main.Comment);
  assert.deepEqual(list(main.MimeType), ["x-scheme-handler/mini", "x-scheme-handler/ai"]);
});

test("every launcher action opens a view that accepts links from outside Mini", () => {
  const groups = readEntry();
  const actions = list(groups["Desktop Entry"].Actions);
  assert.ok(actions.length > 0);
  assert.deepEqual(Object.keys(groups).slice(1), actions.map((a) => `Desktop Action ${a}`));
  const manifests = readdirSync("apps").flatMap((dir) => {
    try { return [JSON.parse(readFileSync(`apps/${dir}/manifest.json`, "utf8"))]; } catch { return []; }
  });
  for (const action of actions) {
    const { Name, Exec } = groups[`Desktop Action ${action}`];
    assert.ok(Name);
    // Mini's own Settings: the desktop opens this link itself (deeplink.rs), with no app view to opt in.
    if (Exec === "mini mini://settings") continue;
    const app = /^mini "mini:\/\/open\?app=([a-z0-9.]+)"$/.exec(Exec)?.[1];
    assert.ok(app, Exec);
    const manifest = manifests.find((m) => m.id === app);
    // Without a view in the link the first one opens, and the host drops the link unless that view opted in.
    assert.equal(manifest?.views[0].outsideLinks, true, `${app} does not take links from outside`);
  }
});

test("the software centre page matches the launcher and the version", () => {
  const xml = readFileSync(INFO, "utf8");
  const one = (tag) => new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1];
  assert.ok(one("summary").length <= 35 && !one("summary").endsWith("."), one("summary"));
  assert.equal(one("launchable"), "mini.desktop");
  assert.equal(one("mediatype"), "x-scheme-handler/mini");
  assert.deepEqual([one("category")], list(readEntry()["Desktop Entry"].Categories));
  for (const scheme of ["light", "dark"]) assert.match(xml, new RegExp(`scheme_preference="${scheme}">#[0-9a-f]{6}<`));
  const version = /^version = "(.+)"$/m.exec(readFileSync("Cargo.toml", "utf8"))[1];
  assert.equal(/<release version="([^"]+)"/.exec(xml)[1], version, "add the release to the metainfo file");
});

test("both files pass the desktop's own validators", { skip: !(have("desktop-file-validate") && have("appstreamcli")) && "validators not installed" }, () => {
  assert.equal(execFileSync("desktop-file-validate", [ENTRY], { encoding: "utf8" }), "");
  execFileSync("appstreamcli", ["validate", "--no-net", INFO], { stdio: "pipe" });
});
