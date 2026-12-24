// What a person sees of Mini on Windows before its window opens: the icon, the setup program, the exe's manifest, the
// portable ZIP and the Store package. These read the files; docs/RELEASING.md says what to try by hand on Windows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const bytes = (rel) => readFileSync(join(root, rel));
const read = (rel) => bytes(rel).toString("utf8");
const nsi = read("packaging/windows/mini.nsi");

const pngSize = (b) => {
  assert.equal(b.toString("latin1", 1, 4), "PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test("mini.ico has a frame for every size Windows asks for at 100 to 300 % scaling", () => {
  const ico = bytes("assets/brand/mini.ico");
  const frames = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i;
    const [side, size, offset] = [ico[at] || 256, ico.readUInt32LE(at + 8), ico.readUInt32LE(at + 12)];
    const data = ico.subarray(offset, offset + size);
    const drawn = data[0] === 0x89 ? pngSize(data)[0] : data.readInt32LE(4);
    assert.equal(drawn, side, `the ${side} px frame holds a ${drawn} px picture`);
    return side;
  });
  assert.deepEqual(frames, [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]);
  assert.ok(ico.length < 100_000, `mini.ico is inside mini.exe: ${ico.length} bytes`);
});

test("the setup pictures are Mini's own, one for each display scale, on the colour of the panel", () => {
  const panel = /PANEL_COLOR "([0-9A-F]{6})"/.exec(nsi)[1];
  const drawn = [100, 125, 150, 175, 200, 300];
  for (const [kind, side, ground] of [["panel", 112, panel], ["header", 40, "FFFFFF"]]) {
    for (const scale of drawn) {
      const bmp = bytes(`packaging/windows/art/${kind}-${scale}.bmp`);
      assert.equal(bmp.toString("latin1", 0, 2), "BM");
      assert.equal(bmp.readInt32LE(18), Math.floor((side * scale) / 100), `${kind}-${scale} width`);
      const corner = bmp.subarray(bmp.readUInt32LE(10)); // bottom left, blue first
      assert.equal(Buffer.from([corner[2], corner[1], corner[0]]).toString("hex").toUpperCase(), ground, `${kind}-${scale} ground`);
    }
  }
  const used = [...nsi.matchAll(/art\\\$\{KIND\}-(\d+)\.bmp/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
  assert.deepEqual(used, drawn);
  assert.match(nsi, /SS_CENTERIMAGE/); // drawn at its own size, never stretched
});

test("setup speaks plainly, in the Windows font, and asks only what a person has to decide", () => {
  assert.match(nsi, /^SetFont "Segoe UI" 9$/m);
  assert.doesNotMatch(nsi, /MUI_PAGE_COMPONENTS|MUI_ABORTWARNING/);
  for (const words of ["Install Mini", "Update Mini", "Mini is up to date", "Mini is still open.", "Put a shortcut on the desktop", "Your notes and settings stay as they are.", "Your notes and settings stay on this computer.", "Mini is removed"]) {
    assert.ok(nsi.includes(words), `mini.nsi does not say "${words}"`);
  }
  assert.doesNotMatch(nsi, /—|–/);
  // Three lines of room above the folder on the uninstall page: a longer text is cut off.
  const top = /MUI_UNCONFIRMPAGE_TEXT_TOP "([^"]*)"/.exec(nsi)[1].split("$\\r$\\n");
  assert.ok(top.length <= 3 && top.every((line) => line.length <= 70), top.join(" / "));
});

test("setup and uninstall check that Mini is closed before they touch a file", () => {
  for (const section of [/Section "Mini" SecMain\n {2}Call StopIfOpen/, /Section "Uninstall"\n {2}Call un\.StopIfOpen/]) assert.match(nsi, section);
  assert.match(nsi, /^AllowSkipFiles off$/m);
  const code = /\$\{If\} \$\{Silent\}\n\s+SetErrorLevel (\d+)/.exec(nsi)[1];
  assert.match(read("packaging/winget/Mini.Mini.installer.yaml"), new RegExp(`InstallerReturnCode: ${code}\\n {2}ReturnResponse: packageInUse`));
});

test("the shortcuts carry the id that Mini's notifications use, and the installed app has its links", () => {
  const id = /pub const AUMID: &str = "([^"]+)"/.exec(read("crates/mini-desktop/src/notifications/windows.rs"))[1];
  assert.ok(nsi.includes(`!define AUMID "${id}"`));
  assert.match(nsi, /PKEY_AppUserModel_ID[\s\S]*IPropertyStore::SetValue/);
  assert.equal(nsi.match(/CreateShortCut/g).length, 1, "every shortcut is made by MakeShortcut");
  for (const name of ["HelpLink", "URLInfoAbout", "InstallDate", "EstimatedSize", "DisplayIcon"]) assert.match(nsi, new RegExp(`\\$\\{UNINST_KEY\\}" "${name}"`));
});

test("mini.exe asks for modern controls, sharp drawing on every display and UTF-8 names", () => {
  const manifest = /const MANIFEST: &str = r#"([\s\S]*?)"#;/.exec(read("crates/mini/build.rs"))[1];
  assert.match(manifest, /name="Microsoft\.Windows\.Common-Controls" version="6\.0\.0\.0" processorArchitecture="\*" publicKeyToken="6595b64144ccf1df"/);
  assert.match(manifest, /<ws1:dpiAware>true\/pm<\/ws1:dpiAware>/);
  assert.match(manifest, /<ws2:dpiAwareness>PerMonitorV2, PerMonitor<\/ws2:dpiAwareness>/);
  assert.match(manifest, /<ws3:activeCodePage>UTF-8<\/ws3:activeCodePage>/);
  assert.match(manifest, /<ws2:longPathAware>true</);
});

test("the portable ZIP's text and launcher are plain Windows files that say what is wrong", () => {
  for (const file of ["README.txt", "Mini (portable).cmd"]) {
    const text = read(`packaging/windows/${file}`);
    assert.doesNotMatch(text, /[^\r]\n/, `${file} needs CRLF line endings`);
    assert.ok([...text].every((c) => c.codePointAt(0) < 128), `${file} is ASCII`);
    assert.ok(text.split("\r\n").every((line) => line.replace(/^echo /, "").length <= 80), `${file} has a line over 80 characters`);
  }
  const launcher = read("packaging/windows/Mini (portable).cmd");
  assert.match(launcher, /if not exist "%~dp0mini\.exe" goto zipped/);
  assert.match(launcher, /Extract All/);
  assert.equal(launcher.match(/^pause\r$/gm).length, 2);
});

test("the Store package has a picture for every scale, and for the taskbar without a plate", () => {
  const dir = "packaging/windows/store-assets";
  const tiles = { Square44x44Logo: [44, 44], StoreLogo: [50, 50], Square150x150Logo: [150, 150], Wide310x150Logo: [310, 150] };
  const want = new Map();
  for (const [name, sides] of Object.entries(tiles)) {
    for (const scale of [100, 125, 150, 200, 400]) want.set(`${name}.scale-${scale}.png`, sides.map((n) => Math.floor((n * scale + 50) / 100)));
  }
  for (const n of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
    for (const form of ["", "_altform-unplated", "_altform-lightunplated"]) want.set(`Square44x44Logo.targetsize-${n}${form}.png`, [n, n]);
  }
  assert.deepEqual(readdirSync(join(root, dir)).sort(), [...want.keys()].sort());
  for (const [name, size] of want) assert.deepEqual(pngSize(bytes(`${dir}/${name}`)), size, name);
  const manifest = read("packaging/windows/AppxManifest.xml");
  const named = [...manifest.matchAll(/Assets\\(\w+)\.png/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(named)].sort(), Object.keys(tiles).sort());
  assert.match(read("packaging/windows/make-store-msix.ps1"), /store-assets\\\*\.png/);
});

const makensis = ["/usr/bin/makensis", "/opt/homebrew/bin/makensis", "/usr/local/bin/makensis"].find((p) => existsSync(p));
test("mini.nsi compiles without a warning, with the names the packaging script passes", { skip: !makensis }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-nsis-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "mini.exe"), "stand-in");
  writeFileSync(join(dir, "note.txt"), "text");
  const defines = [...read("scripts/package-windows.sh").matchAll(/-D([A-Z_]+)=/g)].map((m) => m[1]);
  assert.ok(defines.includes("EXE") && defines.includes("OUTFILE"));
  const value = { VERSION: "0.2.0-rc.1", VERSION_NUMERIC: "0.2.0.0", EXE: join(dir, "mini.exe"), OUTFILE: join(dir, "Mini-setup.exe"), ICON: join(root, "assets/brand/mini.ico") };
  execFileSync(makensis, ["-V2", "-WX", ...new Set(defines.map((d) => `-D${d}=${value[d] ?? join(dir, "note.txt")}`)), join(root, "packaging/windows/mini.nsi")], { stdio: "pipe" });
  assert.ok(existsSync(join(dir, "Mini-setup.exe")));
});
