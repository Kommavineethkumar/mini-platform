#!/usr/bin/env node
// Third-party licence notices for everything that SHIPS with Mini, plus the licence policy check.
//
//   node tools/third-party-notices.mjs            regenerate THIRD_PARTY_NOTICES.md and third-party-licenses.json
//   node tools/third-party-notices.mjs --check    write nothing; exit 1 when the committed files are out of date or a
//                                                 licence breaks the policy below (this is what CI runs)
//   node tools/third-party-notices.mjs --policy   only print the policy result
//
// What counts as "ships":
//   Rust  every crate linked into the `mini` binary for each of the three release targets (normal dependencies only:
//         dev-dependencies, build-dependencies and proc-macro crates are not in the binary), from
//         `cargo metadata --filter-platform <target>`; licence files are read from the crate's source folder.
//   JS    every production dependency of every pnpm workspace package (ui/shell, sdk/*, ui/kit, apps/*), from
//         `pnpm ls --prod -r`; licence files are read from node_modules/.pnpm.
//   Other bundled native code that no manifest declares (SQLite, the WebView2 loader) is listed in NATIVE below.
//
// No network access of its own. `cargo metadata` needs the crate sources of the other two platforms; if they are not in
// ~/.cargo/registry yet, cargo downloads them (or run `cargo fetch --locked --target <triple>` first).
// Output is deterministic: no dates, no absolute paths, everything sorted.
//
// This is engineering tooling, not legal advice. docs/LICENSING.md explains the policy and what each licence asks for.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Plain code-point ordering: the output must not depend on the locale of the machine that runs this.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const vcmp = (a, b) => cmp(a.split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? x.padStart(10, "0") : x)).join("."), b.split(/[.+-]/).map((x) => (/^\d+$/.test(x) ? x.padStart(10, "0") : x)).join("."));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_MD = join(ROOT, "THIRD_PARTY_NOTICES.md");
const OUT_JSON = join(ROOT, "third-party-licenses.json");

// ------------------------------------------------------------------------------------------------ policy
// Keep in step with deny.toml (cargo-deny reads that file; this tool applies the same rules to Rust AND JavaScript).
export const POLICY = {
  allow: [
    "MIT", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Zlib",
    "Unicode-3.0", "Unicode-DFS-2016", "MPL-2.0", "CC0-1.0", "BSL-1.0", "0BSD", "Unlicense",
  ],
  // Licence families that are refused outright (and reported as such, not just as "unknown").
  deny: [/^A?GPL-/, /^LGPL-/, /^GPL/, /^AGPL/, /^LGPL/, /^SSPL-/, /^BUSL-/, /^Elastic-/, /^CC-BY-NC/, /^CC-BY-ND/, /^Commons-Clause/, /^Sleepycat/, /^OSL-/, /^EUPL-/, /^CPAL-/, /^RPL-/, /^QPL-/],
  // Per-package exceptions: package name -> extra SPDX ids that are accepted for that package only.
  exceptions: {
    "webpki-roots": ["CDLA-Permissive-2.0"], // Mozilla's CA list as data; permissive, attribution only
    "libbz2-rs-sys": ["bzip2-1.0.6"], // bzip2 in Rust, to unpack the speech downloads; permissive (keep the notice, do not misrepresent the origin)
  },
  // Licences with obligations beyond "keep the notice": reported in the notices file and the audit.
  copyleft: {
    "MPL-2.0": "File-level copyleft. Files under it stay under it; if Mini ships them unmodified in a binary it must tell recipients where the source of those files is (MPL-2.0 section 3.2).",
  },
  // Identifiers that are not SPDX but that this tool allows because it adds the text itself (see NATIVE).
  allowRefs: ["LicenseRef-PublicDomain-SQLite"],
  // Licences accepted for bundled font files only (never for code): see the font entries in NATIVE.
  fonts: ["OFL-1.1"],
};

// How much a licence asks of a redistributor (lower is easier). Used to choose one side of an "A OR B" expression.
const RANK = {
  "MIT-0": 0, "0BSD": 0, "Unlicense": 0, "CC0-1.0": 0, "LicenseRef-PublicDomain-SQLite": 0,
  "MIT": 1, "ISC": 1, "BSD-2-Clause": 1, "BSD-3-Clause": 1, "Zlib": 1, "Unicode-3.0": 1, "Unicode-DFS-2016": 1, "BSL-1.0": 1,
  "CDLA-Permissive-2.0": 1, "bzip2-1.0.6": 1, "Apache-2.0": 2, "Apache-2.0 WITH LLVM-exception": 2, "MPL-2.0": 3,
};
// Tie-break among equal ranks (MIT first because its text is the shortest to carry).
const PREFER = ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Zlib", "Unicode-3.0", "BSL-1.0", "Apache-2.0"];
const GROUP_ORDER = ["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC", "Zlib", "Unicode-3.0", "Unicode-DFS-2016", "0BSD", "CC0-1.0", "BSL-1.0", "MPL-2.0", "CDLA-Permissive-2.0", "bzip2-1.0.6", "OFL-1.1", "LicenseRef-PublicDomain-SQLite"];

// Rust targets that ship, and how they are named in the output.
const TARGETS = [
  { triple: "x86_64-unknown-linux-gnu", name: "linux" },
  { triple: "aarch64-apple-darwin", name: "macos" },
  { triple: "x86_64-pc-windows-msvc", name: "windows" },
];

// Bundled native code that no Cargo or npm manifest declares as its own package. `text` is added by hand because the
// source file only carries a blessing or the text lives outside the crate; check it when the dependency is upgraded.
const NATIVE = [
  {
    name: "SQLite", ecosystem: "native", license: "LicenseRef-PublicDomain-SQLite",
    via: "libsqlite3-sys (rusqlite feature `bundled`)", platforms: ["linux", "macos", "windows"],
    version: () => sqliteVersion(),
    homepage: "https://www.sqlite.org/copyright.html",
    // SQLite's own words, from the header of sqlite3.c (checked against the file below).
    text: "The author disclaims copyright to this source code.  In place of\na legal notice, here is a blessing:\n\n   May you do good and not evil.\n   May you find forgiveness for yourself and forgive others.\n   May you share freely, never taking more than you give.",
    marker: "May you do good and not evil",
    note: "Public domain. No notice is required; the blessing is reproduced because it is the only text the authors give.",
  },
  {
    name: "WebView2 loader (static library)", ecosystem: "native", license: "BSD-3-Clause",
    via: "webview2-com-sys (links WebView2LoaderStatic.lib from Microsoft's WebView2 SDK)", platforms: ["windows"],
    version: () => "from webview2-com-sys " + (rustVersions.get("webview2-com-sys") ?? "?"),
    homepage: "https://www.nuget.org/packages/Microsoft.Web.WebView2",
    copyright: ["Copyright (C) Microsoft Corporation. All rights reserved."],
    // Standard BSD-3-Clause body as Microsoft publishes it for the SDK. VERIFY against LICENSE.txt of the Microsoft.Web.WebView2
    // NuGet package that webview2-com-sys vendors before a release (the crate itself carries no copy).
    body: "Redistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are\nmet:\n\n   * Redistributions of source code must retain the above copyright\nnotice, this list of conditions and the following disclaimer.\n   * Redistributions in binary form must reproduce the above\ncopyright notice, this list of conditions and the following disclaimer\nin the documentation and/or other materials provided with the\ndistribution.\n   * The name of Microsoft Corporation, or the names of its contributors\nmay not be used to endorse or promote products derived from this\nsoftware without specific prior written permission.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS\n\"AS IS\" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT\nLIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR\nA PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT\nOWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,\nSPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT\nLIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,\nDATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY\nTHEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT\n(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE\nOF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.",
    note: "Text reproduced from the standard form; confirm against the SDK's LICENSE.txt (see docs/LICENSING.md, checklist).",
  },
  // Icons. The UI kit's icon set is generated (tools/icons/generate.mjs) from Lucide, and part of Lucide derives from Feather.
  // Only the path data is copied into ui/kit/src/icons.ts; both licence texts are kept beside the generator and reproduced here.
  {
    name: "Lucide icons", ecosystem: "native", source: "icons", license: "ISC AND MIT",
    via: "Outline glyph path data generated into ui/kit/src/icons.ts from the lucide-static dev dependency of ui/kit (ISC); the glyphs Lucide derives from Feather are MIT (Cole Bemis)",
    platforms: ["linux", "macos", "windows"], usedBy: ["ui/kit"],
    version: () => (readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8").match(/^ {2}lucide-static@(\d[^\s:]*):/m) ?? [])[1] ?? "?",
    homepage: "https://lucide.dev",
    repository: "https://github.com/lucide-icons/lucide",
    iconFiles: [["tools/icons/LICENSE-Lucide.txt", "ISC"], ["tools/icons/LICENSE-Feather.txt", "MIT"]],
    note: "ISC for Lucide; MIT for the glyphs derived from Feather. Both ask that the copyright notice and permission notice stay with copies: they are reproduced here.",
  },
  // The names and words of the emoji that Notes offers as icons of a note: only that list, copied into one file of the app.
  {
    name: "emojibase-data", ecosystem: "native", source: "icons", license: "MIT",
    via: "Names and search words of emoji generated into apps/notes/src/look/emojiData.ts from emojibase-data (MIT)",
    platforms: ["linux", "macos", "windows"], usedBy: ["apps/notes"],
    version: () => (readFileSync(join(ROOT, "apps/notes/src/look/emojiData.ts"), "utf8").match(/emojibase-data (\d[^\s]*)/) ?? [])[1] ?? "?",
    homepage: "https://emojibase.dev",
    repository: "https://github.com/milesj/emojibase",
    iconFiles: [["apps/notes/src/look/LICENSE-emojibase.txt", "MIT"]],
    note: "MIT asks that the copyright notice and permission notice stay with copies: they are reproduced here.",
  },
  // Fonts. The UI kit and relay web client each ship a copy of the same Latin variable fonts.
  // Each entry is audited: the licence must be one POLICY.fonts accepts,
  // Every licence copy must match the wording reproduced in the notices with its copyright line, and every file in
  // `assets` must still have the audited SHA-256, so swapping a font file fails the check until this entry is reviewed.
  // `version` is the font's own name table (name ID 5). Neither licence file declares a Reserved Font Name, so a subset
  // may keep the upstream name (OFL-1.1 condition 3).
  {
    name: "Google Sans", ecosystem: "native", source: "font", license: "OFL-1.1",
    via: "Variable Latin text font in ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2, tools/relay-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2 and tools/site-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2",
    platforms: ["linux", "macos", "windows"], usedBy: ["ui/kit", "tools/relay-web"],
    version: () => "14.000",
    repository: "https://github.com/googlefonts/googlesans",
    licenceFiles: ["ui/kit/src/fonts/OFL-GoogleSans.txt", "tools/relay-web/public/vendor/fonts/OFL-GoogleSans.txt", "tools/site-web/public/vendor/fonts/OFL-GoogleSans.txt"],
    assets: ["ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2", "tools/relay-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2", "tools/site-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2"],
    sha256: "215cc18cf3c463e59219e851b705583d77198ab8c5fb79bd8fd2cdd579ad6bd8",
    note: "SIL Open Font License 1.1: the font may be bundled and redistributed with software, may not be sold by itself, and a modified version must stay under the same licence.",
  },
  {
    name: "Google Sans Code", ecosystem: "native", source: "font", license: "OFL-1.1",
    via: "Variable Latin monospace font in ui/kit/src/fonts/GoogleSansCode-Variable-Latin.woff2, tools/relay-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2 and tools/site-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2",
    platforms: ["linux", "macos", "windows"], usedBy: ["ui/kit", "tools/relay-web"],
    version: () => "7.001",
    repository: "https://github.com/googlefonts/googlesans-code",
    licenceFiles: ["ui/kit/src/fonts/OFL-GoogleSansCode.txt", "tools/relay-web/public/vendor/fonts/OFL-GoogleSansCode.txt", "tools/site-web/public/vendor/fonts/OFL-GoogleSansCode.txt"],
    assets: ["ui/kit/src/fonts/GoogleSansCode-Variable-Latin.woff2", "tools/relay-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2", "tools/site-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2"],
    sha256: "98eee6fe6dc8f6341f80caf9c7e72a5241dd78188d403a12bc6aeb23a3e8c1a3",
    note: "SIL Open Font License 1.1: the font may be bundled and redistributed with software, may not be sold by itself, and a modified version must stay under the same licence.",
  },
];

// Third-party JavaScript that is copied into the repository (no package manifest, so `pnpm ls` cannot see it) and ships inside an
// app package. Each entry is audited like any package: the banner in `banner` must still name the version and licence declared
// here (so an upgrade that changes either fails the check), the licence must pass POLICY, and the folder's LICENSE file is reproduced.
const VENDORED_JS = [
  {
    name: "pdfjs-dist", dir: "apps/reader/vendor/pdfjs", usedBy: ["apps/reader", "ui/filetext"], license: "Apache-2.0",
    // The banner of both files: `/*! pdf.js v4.5.136 (build 3a21f03b0) | Copyright 2024 Mozilla Foundation | Apache-2.0 | https://github.com/mozilla/pdf.js | ... */`
    banner: ["pdf.min.mjs", "pdf.worker.min.mjs"], bannerName: "pdf.js", version: "4.5.136",
    repository: "https://github.com/mozilla/pdf.js", homepage: "https://mozilla.github.io/pdf.js/",
    via: "vendored in apps/reader/vendor/pdfjs (pdf.js generic build, minified without other changes); shipped in the Reader and Files app packages and in the shell",
  },
];

// Things Mini uses but does NOT ship. Listed so the notices say so (and so that a change shows up in review).
const NOT_BUNDLED = [
  { name: "WebKitGTK 4.1 and GTK 3 (and their libraries, e.g. libsoup 3, libjavascriptcoregtk, libdbus)", where: "Linux", license: "LGPL-2.1-or-later and others", how: "Linked dynamically from the operating system. The .deb depends on libwebkit2gtk-4.1-0 and libgtk-3-0; the tarball and AppImage use the copy already installed.", change: "If Mini ever bundles them (for example an AppImage that carries WebKitGTK), the LGPL applies to Mini's distribution: ship their licence texts, offer their source, and allow the user to replace the library." },
  { name: "WebView2 runtime (Evergreen)", where: "Windows", license: "Microsoft WebView2 Runtime licence terms", how: "Installed by Microsoft's bootstrapper, which the NSIS installer carries (or downloads). The runtime itself is not part of Mini's files.", change: "A fixed-version runtime inside Mini's files would make Mini a redistributor of the Edge/Chromium notices; do not do that without reading Microsoft's redistribution terms." },
  { name: "WebKit (WKWebView)", where: "macOS", license: "part of macOS", how: "System framework; nothing of it is copied into Mini.app.", change: "None." },
  { name: "Chrome for Testing (the Chromium engine pack)", where: "all desktop platforms, only when the user chooses it", license: "Google Chrome terms of service; Chromium and third-party notices inside the download", how: "Mini downloads it straight from Google on the user's request and verifies its SHA-256. Mini never hosts or redistributes it. Its own open-source notices are in the download (chrome://credits in that browser).", change: "A Mini-built or Mini-hosted engine would be redistribution: it needs its own notices bundle (Chromium's credits page) and a licence review." },
  { name: "sherpa-onnx 2.0.3 (speech engine, with ONNX Runtime)", where: "macOS, only when the user installs a speech model in Voice settings", license: "Apache-2.0 (ONNX Runtime: MIT)", how: "Mini downloads it straight from the sherpa-onnx project's release page on the user's request and verifies its SHA-256. Mini never hosts or redistributes it. Its licence file is in the download.", change: "None." },
  { name: "Whisper base.en speech-to-text model (OpenAI, converted by sherpa-onnx)", where: "macOS, only when the user installs a speech model in Voice settings", license: "MIT", how: "Mini downloads it straight from the sherpa-onnx project's release page on the user's request and verifies its SHA-256. Mini never hosts or redistributes it.", change: "None." },
  { name: "Pocket TTS text-to-speech model and its sample voice (Kyutai)", where: "macOS, only when the user installs a speech model in Voice settings", license: "CC-BY-4.0", how: "Mini downloads it straight from the sherpa-onnx project's release page on the user's request and verifies its SHA-256. Mini never hosts or redistributes it. Voice settings shows the attribution next to the model, and the licence file is in the download.", change: "None." },
  { name: "Microsoft Edge WebView2 Evergreen bootstrapper", where: "Windows installer", license: "Microsoft redistribution terms", how: "The NSIS installer embeds Microsoft's unmodified MicrosoftEdgeWebview2Setup.exe, which Microsoft permits applications to redistribute.", change: "Keep it unmodified and from Microsoft's fwlink." },
];

// ------------------------------------------------------------------------------------------------ SPDX
function canonId(id) {
  const all = [...new Set([...Object.keys(RANK), ...POLICY.allow, "Apache-2.0", "MIT", "GPL-3.0-only", "GPL-2.0-only", "LGPL-2.1-only"])];
  const hit = all.find((a) => a.toLowerCase() === id.toLowerCase());
  return hit ?? id;
}

/** Parse an SPDX licence expression (Cargo's old "A/B" form means OR). Returns a tree or null. */
export function parseSpdx(expr) {
  if (!expr || typeof expr !== "string") return null;
  const toks = expr.replace(/\s*\/\s*/g, " OR ").match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const op = (t) => (t ? t.toUpperCase() : "");
  function atom() {
    const t = toks[i++];
    if (t === "(") { const n = or(); if (toks[i++] !== ")") throw new Error("unbalanced parentheses"); return n; }
    if (!t || t === ")" || ["AND", "OR", "WITH"].includes(op(t))) throw new Error(`unexpected "${t ?? "end"}"`);
    let id = t, plus = false;
    if (id.endsWith("+")) { id = id.slice(0, -1); plus = true; }
    const node = { id: canonId(id) + (plus ? "+" : "") };
    if (op(peek()) === "WITH") { i++; node.exception = toks[i++]; }
    return node;
  }
  function and() { const kids = [atom()]; while (op(peek()) === "AND") { i++; kids.push(atom()); } return kids.length === 1 ? kids[0] : { and: kids }; }
  function or() { const kids = [and()]; while (op(peek()) === "OR") { i++; kids.push(and()); } return kids.length === 1 ? kids[0] : { or: kids }; }
  try { const n = or(); if (i !== toks.length) throw new Error(`unexpected "${toks[i]}"`); return n; } catch { return null; }
}
const leafName = (n) => n.id + (n.exception ? ` WITH ${n.exception}` : "");
export function idsOf(n, acc = new Set()) {
  if (n.or || n.and) (n.or ?? n.and).forEach((k) => idsOf(k, acc)); else acc.add(n.id);
  return acc;
}
function leafAllowed(n, extra) {
  if (n.id.endsWith("+")) return false; // "or later" forms are GPL-like in practice; spell them out if one ever shows up
  const ok = (s) => POLICY.allow.includes(s) || extra.includes(s) || POLICY.allowRefs.includes(s);
  if (ok(leafName(n))) return true;
  // An exception only adds permissions to its base (Apache-2.0 WITH LLVM-exception is Apache-2.0 and more).
  return Boolean(n.exception) && ok(n.id);
}
const rank = (name) => RANK[name] ?? 5;
const prefIdx = (name) => { const i = PREFER.indexOf(name); return i < 0 ? 99 : i; };
/** Choose which licence(s) Mini relies on. Returns {ok, chosen: string[]}; for OR, the allowed side that asks least. */
export function elect(n, extra = []) {
  if (n.or) {
    const opts = n.or.map((k) => elect(k, extra)).filter((o) => o.ok);
    if (!opts.length) return { ok: false, chosen: [] };
    opts.sort((a, b) => Math.max(...a.chosen.map(rank)) - Math.max(...b.chosen.map(rank)) || a.chosen.length - b.chosen.length
      || Math.min(...a.chosen.map(prefIdx)) - Math.min(...b.chosen.map(prefIdx)) || cmp(a.chosen.join(), b.chosen.join()));
    return opts[0];
  }
  if (n.and) {
    const parts = n.and.map((k) => elect(k, extra));
    return { ok: parts.every((p) => p.ok), chosen: [...new Set(parts.flatMap((p) => p.chosen))].sort() };
  }
  return leafAllowed(n, extra) ? { ok: true, chosen: [leafName(n)] } : { ok: false, chosen: [] };
}
const isDenied = (id) => POLICY.deny.some((re) => re.test(id));

// ------------------------------------------------------------------------------------------------ licence texts
const LICENCE_FILE = /^(licen[cs]e|copying|notice|unlicense|copyright)([-_. ].*)?$/i;
const CODE_EXT = /\.(rs|toml|json|c|h|cc|cpp|hpp|js|mjs|cjs|ts|tsx|py|sh|yml|yaml|lock|in|am|ac|html|css|png|svg|gz|zip)$/i;
const SKIP_DIRS = new Set(["tests", "test", "examples", "example", "benches", "bench", "docs", "doc", "target", "node_modules", "vendor", ".git", "fuzz", "testdata", "fixtures"]);
const MAX_TEXT = 300 * 1024;

/** Identify a licence text by its wording (not by file name). Returns an SPDX id, "GPL-family" for refused ones, or null. */
export function detect(text) {
  const t = text.replace(/\s+/g, " ");
  if (/SIL OPEN FONT LICENSE Version 1\.1/i.test(t)) return "OFL-1.1"; // before MIT: it also grants "free of charge"
  if (/Apache License,? Version 2\.0/i.test(t) && /TERMS AND CONDITIONS FOR USE/i.test(t)) return "Apache-2.0";
  if (/Mozilla Public License,? (Version|v\.?) ?2\.0/i.test(t)) return "MPL-2.0"; // mentions the GPL as a "secondary licence"
  if (/GNU (Lesser |Library |Affero )?General Public License/i.test(t)) return "GPL-family";
  if (/Community Data License Agreement - Permissive - Version 2\.0/i.test(t)) return "CDLA-Permissive-2.0";
  if (/The origin of this software must not be misrepresented/i.test(t) && /name of the author may not be used to endorse/i.test(t)) return "bzip2-1.0.6";
  if (/UNICODE LICENSE V3/i.test(t)) return "Unicode-3.0";
  if (/Unicode Data Files and Software License|UNICODE, INC\. LICENSE AGREEMENT/i.test(t)) return "Unicode-DFS-2016";
  if (/Boost Software License/i.test(t)) return "BSL-1.0";
  if (/CC0 1\.0 Universal|Creative Commons Zero/i.test(t)) return "CC0-1.0";
  if (/free and unencumbered software released into the public domain/i.test(t)) return "Unlicense";
  if (/OpenSSL License|Original SSLeay License/i.test(t)) return null;
  if (/This software is provided ['"‘]?as-is['"’]?, without any express or implied warranty/i.test(t)) return "Zlib";
  if (/Permission is hereby granted, free of charge/i.test(t)) return /shall be included in all copies/i.test(t) ? "MIT" : "MIT-0";
  if (/Redistribution and use in source and binary forms/i.test(t)) return /Neither the name|may be used to endorse|may not be used to endorse/i.test(t) ? "BSD-3-Clause" : "BSD-2-Clause";
  if (/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted/i.test(t))
    return /provided that the above copyright notice and this permission notice appear/i.test(t) ? "ISC" : "0BSD";
  return null;
}

const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const SPLITTABLE = new Set(["MIT", "MIT-0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "Zlib"]);
export const normText = (s) => s.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/\f/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
const squash = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** Split "Copyright (c) 2015 X" lines off the front of a permissive licence so that the shared wording can be kept once. */
export function splitCopyright(text, id) {
  const clean = normText(text);
  if (id === "Apache-2.0") {
    // The standard text, then (maybe) an appendix and a project-specific copyright line: keep the standard part once.
    const start = clean.search(/Apache License\s+Version 2\.0/i);
    const m = /END OF TERMS AND CONDITIONS/i.exec(clean);
    if (start < 0 || !m) return { holders: [], body: clean };
    const tail = clean.slice(m.index + m[0].length);
    if (/LLVM|exception/i.test(tail)) return { holders: [], body: clean.slice(start) }; // an added exception is part of the licence
    const holders = tail.split("\n").map((l) => l.trim()).filter((l) => /^copyright\b/i.test(l) && !/yyyy|\[name of copyright owner\]/i.test(l));
    const from = clean.lastIndexOf("\n", start) + 1; // keep the first line's indentation, as in the original
    return { holders, body: clean.slice(from, m.index + m[0].length).trim() };
  }
  if (id === "OFL-1.1") {
    // "Copyright <year> The <font> Project Authors (...)" (with any Reserved Font Name), then the text every OFL font shares.
    const at = clean.search(/^This Font Software is licensed under the SIL Open Font License/m);
    if (at < 0) return { holders: [], body: clean };
    const holders = clean.slice(0, at).split("\n").map((l) => l.trim()).filter((l) => /^copyright\b/i.test(l));
    return { holders, body: clean.slice(at).trim() };
  }
  if (!SPLITTABLE.has(id)) return { holders: [], body: clean };
  const lines = clean.split("\n");
  let i = 0;
  const blank = (l) => l.trim() === "";
  const title = (l) => /^(the\s+)?([\w .()-]{0,40}\s)?licen[cs]e(\s*\(.*\))?\s*:?$/i.test(l.trim()) && l.trim().length < 60 || /^[=\-*#\s]{3,}$/.test(l);
  while (i < lines.length && (blank(lines[i]) || title(lines[i]))) i++;
  const holders = [];
  const isCopy = (l) => /^\s*(copyright\b|\(c\)|©|portions\b.*copyright)/i.test(l) || /^\s*all rights reserved\.?\s*$/i.test(l);
  while (i < lines.length) {
    if (isCopy(lines[i])) { if (!/^\s*all rights reserved\.?\s*$/i.test(lines[i])) holders.push(lines[i].trim()); i++; continue; }
    // a blank line (or two) between copyright lines
    let j = i; while (j < lines.length && blank(lines[j])) j++;
    if (j > i && j < lines.length && isCopy(lines[j]) && holders.length) { i = j; continue; }
    break;
  }
  if (!holders.length) return { holders: [], body: clean };
  return { holders, body: lines.slice(i).join("\n").trim() };
}

/** Licence-like files in `dir`: the root, plus bundled-source folders up to three levels down. */
export function findLicenceFiles(dir, { nested = true } = {}) {
  const found = [];
  const walk = (d, depth) => {
    let names;
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const name of names) {
      const p = join(d, name);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (nested && depth < 3 && !SKIP_DIRS.has(name.toLowerCase()) && !/^xz-|^wasi-/.test(name)) walk(p, depth + 1); continue; }
      if (!st.isFile() || !LICENCE_FILE.test(name) || CODE_EXT.test(name) || st.size > MAX_TEXT || st.size === 0) continue;
      found.push({ rel: relative(dir, p).split(sep).join("/"), abs: p, nested: depth > 0 });
    }
  };
  walk(dir, 0);
  return found.sort((a, b) => cmp(a.rel, b.rel));
}

// ------------------------------------------------------------------------------------------------ Rust
let rustVersions = new Map();
const cargoBin = () => {
  if (process.env.CARGO) return process.env.CARGO;
  const home = join(homedir(), ".cargo", "bin", process.platform === "win32" ? "cargo.exe" : "cargo");
  try { execFileSync("cargo", ["--version"], { stdio: "ignore" }); return "cargo"; } catch { return existsSync(home) ? home : "cargo"; }
};
function cargoMetadata(triple) {
  const base = ["metadata", "--format-version", "1", "--filter-platform", triple, "--locked"];
  const run = (extra) => execFileSync(cargoBin(), [...base, ...extra], { cwd: ROOT, maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CARGO_TERM_COLOR: "never" } });
  try { return JSON.parse(run(["--offline"])); }
  catch {
    try { return JSON.parse(run([])); } // cargo itself may download the other platforms' crates
    catch (e2) { throw new Error(`cargo metadata failed for ${triple}: ${String(e2.stderr ?? e2.message).trim().split("\n").slice(0, 6).join("\n")}\n(run \`cargo fetch --locked --target ${triple}\` while online)`); }
  }
}

function collectRust() {
  const byKey = new Map();
  const buildOnly = new Map();
  for (const { triple, name } of TARGETS) {
    const m = cargoMetadata(triple);
    const pk = new Map(m.packages.map((p) => [p.id, p]));
    const nodes = new Map(m.resolve.nodes.map((n) => [n.id, n]));
    const root = m.packages.find((p) => p.name === "mini" && p.source === null);
    if (!root) throw new Error("package `mini` not found in cargo metadata");
    const isProcMacro = (p) => p.targets.some((t) => t.kind.includes("proc-macro"));
    const shipped = new Set([root.id]);
    const stack = [root.id];
    while (stack.length) {
      const n = nodes.get(stack.pop());
      for (const d of n.deps) {
        if (!d.dep_kinds.some((k) => k.kind === null) || shipped.has(d.pkg)) continue;
        const p = pk.get(d.pkg);
        if (isProcMacro(p)) continue; // runs at compile time, not linked
        shipped.add(d.pkg); stack.push(d.pkg);
      }
    }
    // Everything else the build touches (build scripts, proc macros, their dependencies), for the audit only.
    for (const p of m.packages) {
      if (shipped.has(p.id) || p.source === null) continue;
      const key = `${p.name}@${p.version}`;
      if (!buildOnly.has(key)) buildOnly.set(key, { name: p.name, version: p.version, license: p.license ?? null });
    }
    for (const id of shipped) {
      const p = pk.get(id);
      if (p.source === null) continue; // Mini's own crates
      const key = `${p.name}@${p.version}`;
      let c = byKey.get(key);
      if (!c) {
        c = { ecosystem: "rust", name: p.name, version: p.version, declared: p.license ?? null, licenseFile: p.license_file ?? null, dir: dirname(p.manifest_path),
          authors: p.authors ?? [], repository: p.repository ?? null, homepage: p.homepage ?? null, source: p.source?.startsWith("git+") ? p.source : "crates.io", platforms: new Set(), usedBy: [] };
        byKey.set(key, c);
      }
      c.platforms.add(name);
    }
  }
  for (const k of [...buildOnly.keys()]) if (byKey.has(k)) buildOnly.delete(k);
  rustVersions = new Map([...byKey.values()].map((c) => [c.name, c.version]));
  return { components: [...byKey.values()], buildOnly: [...buildOnly.values()] };
}

function sqliteVersion() {
  const c = rustComponents.find((x) => x.name === "libsqlite3-sys");
  if (!c) return "unknown";
  try {
    const src = readFileSync(join(c.dir, "sqlite3", "sqlite3.c"), "utf8");
    return /#define SQLITE_VERSION\s+"([^"]+)"/.exec(src)?.[1] ?? "unknown";
  } catch { return "unknown"; }
}

// ------------------------------------------------------------------------------------------------ JavaScript
function collectJs() {
  let raw;
  try {
    const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    raw = execFileSync(pnpm, ["ls", "--prod", "-r", "--depth", "Infinity", "--json"], { cwd: ROOT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
  } catch (e) {
    throw new Error(`pnpm ls failed (${String(e.stderr ?? e.message).trim().split("\n")[0]}). Run \`pnpm install --frozen-lockfile\` first.`);
  }
  const importers = JSON.parse(raw.toString());
  const rel = (p) => relative(ROOT, p).split(sep).join("/") || ".";
  const byKey = new Map();
  for (const imp of importers) {
    const owner = rel(imp.path);
    if (owner === ".") continue;
    const seen = new Set();
    const walk = (deps) => {
      for (const [name, d] of Object.entries(deps ?? {})) {
        if (String(d.version).startsWith("link:") || !d.path) { // a workspace package: Mini's own, but its dependencies ship too
          const sub = importers.find((x) => x.path === d.path);
          if (sub && !seen.has(sub.path)) { seen.add(sub.path); walk(sub.dependencies); }
          continue;
        }
        const key = `${name}@${d.version}`;
        let c = byKey.get(key);
        if (!c) { c = { ecosystem: "js", name, version: d.version, dir: d.path, platforms: new Set(["linux", "macos", "windows"]), usedBy: new Set() }; byKey.set(key, c); }
        c.usedBy.add(owner);
        if (!seen.has(key)) { seen.add(key); walk(d.dependencies); }
      }
    };
    walk(imp.dependencies);
  }
  for (const c of byKey.values()) {
    const pj = JSON.parse(readFileSync(join(c.dir, "package.json"), "utf8"));
    let lic = pj.license ?? pj.licenses;
    if (Array.isArray(lic)) lic = lic.map((l) => (typeof l === "string" ? l : l.type)).join(" OR ");
    else if (lic && typeof lic === "object") lic = lic.type;
    c.declared = lic ?? null;
    c.repository = (typeof pj.repository === "string" ? pj.repository : pj.repository?.url ?? null)?.replace(/^git\+/, "").replace(/\.git$/, "") ?? null;
    c.homepage = pj.homepage ?? null;
    c.source = "npm";
    c.usedBy = [...c.usedBy].sort();
  }
  return [...byKey.values()];
}

// ------------------------------------------------------------------------------------------------ vendored JavaScript
/** The VENDORED_JS entries as components, checked against the banners of their files. Problems fail the check. */
function collectVendoredJs(problems) {
  const out = [];
  for (const v of VENDORED_JS) {
    const dir = join(ROOT, v.dir);
    const c = { ecosystem: "js", name: v.name, version: v.version, dir, declared: v.license, platforms: new Set(["linux", "macos", "windows"]), usedBy: v.usedBy, via: v.via, repository: v.repository, homepage: v.homepage, source: "vendored", vendoredFiles: [] };
    for (const f of v.banner) {
      const rel = `${v.dir}/${f}`;
      let head = "";
      try { head = readFileSync(join(dir, f), "utf8").slice(0, 600); } catch { problems.push(`vendored ${v.name}: ${rel} is missing`); continue; }
      const m = /^\/\*!\s*(\S+)\s+v(\S+)\s.*?\|\s*(Copyright[^|]*?)\s*\|\s*([^|\s]+)\s*\|/.exec(head);
      if (!m) { problems.push(`vendored ${v.name}: ${rel} no longer starts with a "/*! name vX | Copyright ... | licence |" banner; update VENDORED_JS after checking the licence`); continue; }
      if (m[1] !== v.bannerName || m[2] !== v.version) problems.push(`vendored ${v.name}: ${rel} says ${m[1]} v${m[2]} but VENDORED_JS declares ${v.bannerName} v${v.version}`);
      if (m[4] !== v.license) problems.push(`vendored ${v.name}: ${rel} declares licence "${m[4]}" but VENDORED_JS says "${v.license}"`);
      c.copyright = m[3].trim();
      c.vendoredFiles.push(rel);
    }
    if (!findLicenceFiles(dir, { nested: false }).length) problems.push(`vendored ${v.name}: no LICENSE file in ${v.dir}`);
    out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ vendored code scan
// Files that carry someone else's licence header. Anything listed in VENDORED_ACK is known and described; a new hit fails the check.
const VENDORED_ACK = {
  "apps/notes/src/look/emojiData.ts": "names and search words of emoji from emojibase-data, MIT (NATIVE: emojibase-data)",
  "ui/kit/src/fonts/GoogleSans-Variable-Latin.woff2": "Google Sans, variable Latin subset, OFL-1.1 (NATIVE: Google Sans)",
  "tools/relay-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2": "Google Sans, variable Latin subset, OFL-1.1 (NATIVE: Google Sans)",
  "tools/site-web/public/vendor/fonts/GoogleSans-Variable-Latin.woff2": "Google Sans, variable Latin subset, OFL-1.1 (NATIVE: Google Sans)",
  "ui/kit/src/fonts/GoogleSansCode-Variable-Latin.woff2": "Google Sans Code, variable Latin subset, OFL-1.1 (NATIVE: Google Sans Code)",
  "tools/relay-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2": "Google Sans Code, variable Latin subset, OFL-1.1 (NATIVE: Google Sans Code)",
  "tools/site-web/public/vendor/fonts/GoogleSansCode-Variable-Latin.woff2": "Google Sans Code, variable Latin subset, OFL-1.1 (NATIVE: Google Sans Code)",
  "ui/kit/src/fonts/OFL-GoogleSans.txt": "the licence text of Google Sans (reproduced in the notices)",
  "ui/kit/src/fonts/OFL-GoogleSansCode.txt": "the licence text of Google Sans Code (reproduced in the notices)",
};
// Mini's own shell capture (record-demo.mjs, commit 6b755bdf2). Review fresh footage before
// updating either digest. A replacement or another video still triggers the binary asset check.
const MINI_RECORDINGS = new Map([
  // Made for the Browser's player test page: one plain colour and a quiet tone, drawn by ffmpeg (test-pages/player/README.md).
  ["apps/browser/test-pages/player/film.webm", "57ad82363bd86e722849e8ef7e92e7c6899062f98a2919ded84ffef33779dc1e"],
  // The same for its notes on a video: ffmpeg's test picture with its second on it (test-pages/video-notes/README.md).
  ["apps/browser/test-pages/video-notes/lesson.webm", "c0de5f28a1153b31aab7fc13e24f84ca0cac896c58168676814b8f3b1a5fb241"],
  ["apps/browser/test-pages/video-notes/second.webm", "feadfec2303f67ee5ebe8675d4aa9daf0c0d94798bf74f2b13c8bfad87d146b6"],
  ["tools/site-web/public/vendor/demo/hero.mp4", "e137b0e6251a7ec89aedaafe344b40deeb2638005d6b21af8c26ea76dd2d3b94"],
  ["tools/site-web/public/vendor/demo/hero.webm", "b03881b8417678290b3cb2542019958da31531002b062f1139e20efea5105f8a"],
]);
export function isFirstPartyRecording(file, read = readFileSync) {
  const digest = MINI_RECORDINGS.get(file);
  return digest !== undefined && sha(read(join(ROOT, file))) === digest;
}
function scanVendored() {
  let files = [];
  try { files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, maxBuffer: 1 << 28 }).toString().split("\0").filter(Boolean); }
  catch { return { files: [], note: "git is not available; the vendored-code scan was skipped" }; }
  const hits = [];
  const scanExt = /\.(js|mjs|cjs|ts|tsx|css|rs|c|h|cpp|html|svg|py|sh)$/i;
  const binaryAssets = /\.(woff2?|ttf|otf|eot|wav|mp3|ogg|m4a|mp4|webm)$/i;
  for (const f of files) {
    if (/^(docs|developer|packages)\//.test(f)) continue;
    if (binaryAssets.test(f)) {
      if (!isFirstPartyRecording(f)) hits.push({ file: f, kind: "binary asset" });
      continue;
    }
    if (!scanExt.test(f)) continue;
    let head;
    try { head = readFileSync(join(ROOT, f), "utf8").slice(0, 3000); } catch { continue; }
    if (/SPDX-License-Identifier:\s*(?!UNLICENSED)|@license\b|\bLicensed under (the )?(MIT|Apache|BSD|ISC|GPL|MPL)|This file is part of (?!Mini)|Copyright\s*(\(c\)|©)\s*\d{4}(?!.*\bMini\b)/i.test(head))
      hits.push({ file: f, kind: "licence header" });
  }
  hits.sort((a, b) => cmp(a.file, b.file));
  const unknown = hits.filter((h) => !(h.file in VENDORED_ACK));
  return { files: hits, unknown };
}

// ------------------------------------------------------------------------------------------------ build the model
let rustComponents = [];

export function build() {
  const rust = collectRust();
  rustComponents = rust.components;
  const js = collectJs();
  const problems = []; // things that fail the check
  const notes = [];    // things worth knowing, never failing
  const comps = [];

  const vendoredJs = collectVendoredJs(problems);
  const all = [...rustComponents, ...js, ...vendoredJs];
  for (const c of all) {
    const extra = POLICY.exceptions[c.name] ?? [];
    const tree = c.declared ? parseSpdx(c.declared) : null;
    c.platforms = [...c.platforms].sort();
    c.spdx = c.declared;
    if (!tree) {
      // No (or unreadable) expression: use the files, and fail the policy so that a person decides.
      problems.push(`${c.ecosystem === "rust" ? "crate" : "package"} ${c.name} ${c.version}: ${c.declared ? `licence expression "${c.declared}" cannot be parsed` : "declares no licence"}`);
    }
    const el = tree ? elect(tree, extra) : { ok: false, chosen: [] };
    c.elected = el.chosen;
    if (tree && !el.ok) {
      const ids = [...idsOf(tree)];
      const denied = ids.filter(isDenied);
      problems.push(`${c.ecosystem === "rust" ? "crate" : "package"} ${c.name} ${c.version}: licence "${c.declared}" is ${denied.length ? "refused (" + denied.join(", ") + ")" : "not on the allow-list"}`);
    }
    if (c.elected.some((id) => POLICY.copyleft[id.replace(/ WITH .*/, "")])) c.copyleft = c.elected.filter((id) => POLICY.copyleft[id]).map((id) => id);
    // Texts.
    const declaredIds = tree ? idsOf(tree) : new Set();
    const electedBase = new Set(c.elected.map((e) => e.replace(/ WITH .*/, "")));
    const wanted = [];
    const files = findLicenceFiles(c.dir, { nested: c.ecosystem === "rust" });
    for (const f of files) {
      const text = normText(readFileSync(f.abs, "utf8"));
      const id = detect(text);
      if (id === "GPL-family" && !f.nested) problems.push(`${c.name} ${c.version}: ${f.rel} is a GPL-family text`);
      // Drop the file of an alternative that was not elected (LICENSE-APACHE when MIT was chosen); keep everything unidentified.
      if (!f.nested && id && declaredIds.has(id) && !electedBase.has(id) && tree) continue;
      wanted.push({ rel: f.rel, id, text, nested: f.nested });
    }
    c.files = wanted;
    const needsText = c.elected.some((e) => rank(e) >= 1);
    if (!wanted.length && needsText && c.elected.length === 1 && c.elected[0] === "MIT") {
      // Published without a licence file: write the standard MIT wording with the holders named in the package metadata.
      const who = (c.authors ?? []).map((a) => a.replace(/\s*<[^>]*>/, "").trim()).filter(Boolean);
      wanted.push({ rel: "(generated: the package ships no licence file)", id: "MIT", text: `Copyright (c) ${who.length ? who.join(", ") : `the ${c.name} authors`}\n\n${MIT_BODY}`, nested: false, generated: true });
      c.generated = true;
    }
    if (c.generated) notes.push(`${c.name} ${c.version} (${c.declared}) ships no licence file: MIT text generated from the package metadata (ask upstream to include one)`);
    else if (!wanted.length && needsText) { c.noText = true; notes.push(`${c.name} ${c.version} (${c.declared}) ships no licence file and cannot be filled in automatically; add it by hand`); problems.push(`${c.name} ${c.version}: no licence text available for ${c.elected.join(" AND ")}`); }
    if (wanted.length && needsText && !wanted.some((w) => w.id && electedBase.has(w.id)) && !wanted.some((w) => !w.id)) notes.push(`${c.name} ${c.version}: its licence files do not match the elected licence (${c.elected.join(" AND ")})`);
    comps.push(c);
  }

  // Manual native components.
  for (const n of NATIVE) {
    const present = n.platforms.some((p) => rustComponents.some((r) => r.platforms.includes(p)));
    if (n.name === "SQLite" && !rustComponents.some((r) => r.name === "libsqlite3-sys")) continue;
    if (n.name.startsWith("WebView2") && !rustComponents.some((r) => r.name === "webview2-com-sys")) continue;
    if (!present) continue;
    const c = { ecosystem: "native", name: n.name, version: n.version(), declared: n.license, spdx: n.license, elected: [n.license], platforms: n.platforms, usedBy: n.usedBy ?? [], via: n.via, homepage: n.homepage, repository: n.repository ?? null, source: n.source ?? "bundled", note: n.note, dir: null, files: [] };
    if (n.text) {
      if (n.marker && rustComponents.some((r) => r.name === "libsqlite3-sys")) {
        const lib = rustComponents.find((r) => r.name === "libsqlite3-sys");
        try { if (!readFileSync(join(lib.dir, "sqlite3", "sqlite3.c"), "utf8").includes(n.marker)) notes.push("SQLite's source no longer carries the blessing this tool reproduces; check the text in NATIVE"); } catch { /* source not available */ }
      }
      c.files.push({ rel: "(public-domain dedication in sqlite3.c)", id: null, text: n.text, nested: false, dedicated: n.license });
    } else if (n.body) {
      c.files.push({ rel: "(licence of the vendored SDK)", id: "BSD-3-Clause", text: [...n.copyright, "", n.body].join("\n"), nested: false });
    } else if (n.iconFiles) {
      for (const [file, id] of n.iconFiles) {
        let text;
        try { text = normText(readFileSync(join(ROOT, file), "utf8")); } catch { problems.push(`icons ${n.name}: its licence file ${file} is missing`); continue; }
        if (detect(text) !== id) problems.push(`icons ${n.name}: ${file} reads as ${detect(text) ?? "an unknown licence"}, not ${id}`);
        c.files.push({ rel: file, id, text, nested: false });
      }
    } else if (n.licenceFiles) {
      // A font: an accepted font licence, its text beside the font, and the font files that were audited.
      if (!POLICY.fonts.includes(n.license)) problems.push(`font ${n.name}: licence "${n.license}" is not accepted for fonts (POLICY.fonts)`);
      for (const file of n.licenceFiles) {
        let text;
        try { text = normText(readFileSync(join(ROOT, file), "utf8")); } catch { problems.push(`font ${n.name}: its licence file ${file} is missing`); continue; }
        const id = detect(text);
        if (id !== n.license) problems.push(`font ${n.name}: ${file} reads as ${id ?? "an unknown licence"}, not ${n.license}`);
        if (c.files.length && text !== c.files[0].text) problems.push(`font ${n.name}: ${file} differs from ${c.files[0].rel}`);
        c.files.push({ rel: file, id: n.license, text, nested: false });
      }
      c.assets = [];
      for (const file of n.assets) {
        let got;
        try { got = sha(readFileSync(join(ROOT, file))); } catch { problems.push(`font ${n.name}: ${file} is missing`); continue; }
        if (got !== n.sha256) problems.push(`font ${n.name}: ${file} is not the audited file (sha256 ${got}); check its licence and version, then update NATIVE`);
        c.assets.push(file);
      }
    }
    comps.push(c);
  }

  // Intern texts: one entry per distinct wording, with the holders and components that use it.
  const texts = new Map();
  for (const c of comps) {
    c.textIds = [];
    c.holders = [];
    for (const f of c.files) {
      const id = f.dedicated ?? f.id;
      const { holders, body } = splitCopyright(f.text, f.id);
      if (c.copyright && !holders.includes(c.copyright)) holders.push(c.copyright); // vendored: the banner's notice
      const key = sha(squash(body)).slice(0, 12);
      let t = texts.get(key);
      if (!t) { t = { id: key, license: id, body, users: [] }; texts.set(key, t); }
      else if (body.length > t.body.length * 2) t.body = body;
      t.users.push({ c, rel: f.rel, holders });
      if (!c.textIds.includes(key)) c.textIds.push(key);
      for (const h of holders) if (!c.holders.includes(h)) c.holders.push(h);
    }
  }

  const sortComps = (a, b) => ["rust", "js", "native"].indexOf(a.ecosystem) - ["rust", "js", "native"].indexOf(b.ecosystem) || cmp(a.name, b.name) || vcmp(a.version, b.version);
  comps.sort(sortComps);

  // Policy over the build-only crates is advisory.
  const buildNotes = [];
  for (const b of rust.buildOnly) {
    const tree = b.license ? parseSpdx(b.license) : null;
    if (!tree || !elect(tree, POLICY.exceptions[b.name] ?? []).ok) buildNotes.push(`${b.name} ${b.version}: ${b.license ?? "no licence"} (build-time only, not shipped)`);
  }
  const vendored = scanVendored();
  for (const c of comps.filter((x) => x.source === "vendored")) {
    for (const f of c.vendoredFiles) if (!vendored.files.some((h) => h.file === f)) vendored.files.push({ file: f, kind: "vendored library" });
  }
  for (const c of comps.filter((x) => x.source === "font")) {
    for (const f of c.assets ?? []) { vendored.files = vendored.files.filter((h) => h.file !== f); vendored.files.push({ file: f, kind: `font (${c.declared})` }); }
  }
  for (const f of Object.keys(VENDORED_ACK)) if (!existsSync(join(ROOT, f))) problems.push(`VENDORED_ACK describes ${f}, which no longer exists; remove the entry`);
  vendored.files.sort((a, b) => cmp(a.file, b.file));
  if (vendored.unknown?.length) for (const h of vendored.unknown) problems.push(`vendored code or asset not described in VENDORED_ACK: ${h.file} (${h.kind})`);

  return { comps, texts, problems, notes, buildNotes, buildOnlyCount: rust.buildOnly.length, vendored };
}

// ------------------------------------------------------------------------------------------------ render
const groupOf = (id) => id ?? "Other";
function groupSort(a, b) {
  const ia = GROUP_ORDER.indexOf(a), ib = GROUP_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || cmp(a, b);
}
const fence = (s) => { const n = Math.max(3, ...(s.match(/`+/g) ?? []).map((x) => x.length + 1)); return "`".repeat(n); };
const platformNote = (c) => (c.platforms.length === 3 ? "" : ` (${c.platforms.join(", ")} only)`);
const compLabel = (c) => `${c.name} ${c.version}`;

function summaryCounts(comps) {
  const byElected = new Map();
  for (const c of comps) {
    const k = c.elected.length ? c.elected.join(" AND ") : "(unresolved)";
    const row = byElected.get(k) ?? { rust: 0, js: 0, native: 0 };
    row[c.ecosystem]++; byElected.set(k, row);
  }
  const byDeclared = new Map();
  for (const c of comps) byDeclared.set(c.declared ?? "(none)", (byDeclared.get(c.declared ?? "(none)") ?? 0) + 1);
  return { byElected, byDeclared };
}

function renderMarkdown(model) {
  const { comps, texts, vendored } = model;
  const { byElected } = summaryCounts(comps);
  const L = [];
  const n = (e) => comps.filter((c) => c.ecosystem === e).length;
  const fonts = comps.filter((c) => c.source === "font");
  L.push("<!-- Generated by tools/third-party-notices.mjs. Do not edit by hand: run `node tools/third-party-notices.mjs`. -->");
  L.push("# Third-party notices", "");
  L.push("Mini includes software written by other people. This file lists it and reproduces the licences that require it. Mini itself is licensed under the Apache License 2.0 (see the LICENSE and NOTICE files); this file is about everything else.", "");
  L.push(`It covers ${comps.length} components that ship in Mini's downloads: ${n("rust")} Rust crates linked into the \`mini\` program (for Linux x86-64, macOS arm64 and Windows x64), ${n("js")} JavaScript packages (and vendored libraries) built into the interface and the mini apps, and ${n("native") - fonts.length} bundled native libraries that have no package manifest of their own${fonts.length ? `, and ${fonts.length} bundled font${fonts.length === 1 ? "" : "s"}` : ""}.`, "");
  L.push("Where a component offers a choice of licences (for example \"MIT OR Apache-2.0\"), Mini relies on the one named in the \"relied on\" column of the summary and reproduces that text. The machine-readable version of this list is `third-party-licenses.json`.", "");

  L.push("## Summary", "", "| Licence relied on | Rust crates | JavaScript packages | Native and fonts | Total |", "| --- | ---: | ---: | ---: | ---: |");
  const keys = [...byElected.keys()].sort((a, b) => (byElected.get(b).rust + byElected.get(b).js + byElected.get(b).native) - (byElected.get(a).rust + byElected.get(a).js + byElected.get(a).native) || cmp(a, b));
  for (const k of keys) { const r = byElected.get(k); L.push(`| ${k} | ${r.rust} | ${r.js} | ${r.native} | ${r.rust + r.js + r.native} |`); }
  L.push(`| **Total** | ${n("rust")} | ${n("js")} | ${n("native")} | ${comps.length} |`, "");

  // Copyleft section.
  const mpl = comps.filter((c) => c.copyleft);
  if (mpl.length) {
    L.push("## Components under file-level copyleft", "");
    L.push("These are under the Mozilla Public License 2.0. Mini ships them unmodified. Under section 3.2 of that licence, anyone who receives Mini in binary form must be told that the source of these files is available and how to get it. The source is below.", "");
    for (const c of mpl) {
      const src = c.ecosystem === "rust" ? `https://crates.io/crates/${c.name}/${c.version} (source archive: https://static.crates.io/crates/${c.name}/${c.name}-${c.version}.crate)${c.repository ? `, repository ${c.repository}` : ""}` : (c.repository ?? c.homepage ?? "see the package");
      L.push(`* **${compLabel(c)}**: ${src}`);
    }
    L.push("");
  }

  // Licence texts, grouped.
  L.push("## Licence texts", "");
  const byGroup = new Map();
  for (const t of texts.values()) { const g = groupOf(t.license); (byGroup.get(g) ?? byGroup.set(g, []).get(g)).push(t); }
  const textSort = (a, b) => b.users.length - a.users.length || cmp(a.id, b.id);
  for (const g of [...byGroup.keys()].sort(groupSort)) {
    const ts = byGroup.get(g).sort(textSort);
    const users = new Set(ts.flatMap((t) => t.users.map((u) => u.c)));
    L.push(`### ${g === "Other" ? "Other notices and licences" : g === "LicenseRef-PublicDomain-SQLite" ? "Public domain dedication (SQLite)" : g}`, "");
    L.push(`${users.size} component${users.size === 1 ? "" : "s"}${ts.length > 1 ? `, ${ts.length} versions of the text` : ""}.`, "");
    ts.forEach((t, i) => {
      if (ts.length > 1) L.push(`#### ${g === "Other" ? "Notice" : g} text ${i + 1} of ${ts.length}`, "");
      const f = fence(t.body);
      L.push(f + "text", t.body, f, "");
      const seen = new Set();
      const rows = [];
      for (const u of t.users.sort((a, b) => cmp(a.c.name, b.c.name) || vcmp(a.c.version, b.c.version) || cmp(a.rel, b.rel))) {
        const key = `${u.c.ecosystem}:${u.c.name}@${u.c.version}:${u.rel}`;
        if (seen.has(key)) continue; seen.add(key);
        const where = u.rel.includes("/") || u.c.files.length > 1 || g === "Other" ? ` [${u.rel}]` : "";
        const holders = u.holders.length ? ` - ${u.holders.join("; ")}` : "";
        rows.push(`* ${compLabel(u.c)}${platformNote(u.c)}${where}${holders}`);
      }
      L.push(ts.length > 1 || rows.length ? "Applies to:" : "", ...(rows.length ? [""] : []), ...rows, "");
    });
  }

  // Components with no text.
  const noText = comps.filter((c) => c.noText);
  if (noText.length) {
    L.push("## Components whose package carries no licence file", "");
    L.push("Their licence is stated in their package metadata. Their authors are named in the package.", "");
    for (const c of noText) L.push(`* ${compLabel(c)}: ${c.declared}${c.repository ? ` (${c.repository})` : ""}`);
    L.push("");
  }

  // Components with natives / notes
  const nat = comps.filter((c) => c.ecosystem === "native" && c.source !== "font");
  if (nat.length) {
    L.push("## Bundled native code", "");
    for (const c of nat) L.push(`* **${c.name}** ${c.version}${platformNote(c)}, ${c.declared}. Comes with ${c.via}. ${c.note}`);
    L.push("");
  }

  L.push("## Not part of Mini's downloads", "");
  L.push("The following are used by Mini but are not copied into its files. They are listed so that nothing is hidden.", "");
  for (const x of NOT_BUNDLED) L.push(`* **${x.name}** (${x.where}): ${x.how}`);
  L.push("");

  L.push("## Component list", "");
  L.push("Every component, with the licence it declares. Packages are listed by name and version.", "");
  L.push("| Component | Version | Kind | Declared licence | Relied on | Platforms |", "| --- | --- | --- | --- | --- | --- |");
  for (const c of comps) L.push(`| ${c.name} | ${c.version} | ${c.source === "font" ? "Font" : c.ecosystem === "rust" ? "Rust crate" : c.source === "vendored" ? "JavaScript (vendored)" : c.ecosystem === "js" ? "JavaScript" : "Native"} | ${(c.declared ?? "none").replace(/\|/g, "\\|")} | ${c.elected.join(" AND ") || "(unresolved)"} | ${c.platforms.length === 3 ? "all" : c.platforms.join(", ")} |`);
  L.push("");

  L.push("## Fonts, icons and other assets", "");
  if (fonts.length) {
    L.push(`* Mini bundles ${fonts.length} font${fonts.length === 1 ? "" : "s"}. The licence text is under "Licence texts" above.`);
    for (const c of fonts) L.push(`  * **${c.name}** ${c.version}, ${c.declared}${c.holders.length ? ` (${c.holders.join("; ")})` : ""}: ${c.via}. ${c.note}`);
    L.push("* Any other text (characters outside those fonts, or a font that does not load) uses the fonts already on the computer (system UI fonts, then a monospace stack); none of them is copied into Mini.");
  } else L.push("* Mini bundles no font files. The interface asks for the fonts already on the computer (system UI fonts, then a monospace stack); none of them is copied into Mini.");
  L.push("* The Mini icon, tray icons and store images are drawn for Mini (the layers in `assets/brand/mini/`). They are Mini's own work, not third-party material, and are not covered by the licences above. The interface icons in `ui/kit/src/icons.ts` are the exception: they are generated from Lucide (ISC, with some glyphs from Feather, MIT) and listed above with their notices.");
  L.push(`* Vendored third-party source files in the repository: ${vendored.files?.length ? vendored.files.map((h) => h.file).join(", ") : "none found"}.`);
  L.push("");
  return L.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function renderJson(model) {
  const { comps, texts, vendored, buildOnlyCount } = model;
  const { byElected, byDeclared } = summaryCounts(comps);
  const sortedObj = (m) => Object.fromEntries([...m.entries()].sort((a, b) => cmp(a[0], b[0])));
  const out = {
    schema: "mini.third-party-licenses/1",
    generator: "tools/third-party-notices.mjs",
    note: "Generated. Run `node tools/third-party-notices.mjs` to update; `--check` fails when this file is out of date.",
    policy: { allow: POLICY.allow, exceptions: POLICY.exceptions, copyleft: Object.keys(POLICY.copyleft), fonts: POLICY.fonts },
    summary: {
      components: comps.length,
      byEcosystem: { rust: comps.filter((c) => c.ecosystem === "rust").length, js: comps.filter((c) => c.ecosystem === "js").length, native: comps.filter((c) => c.ecosystem === "native").length },
      byLicenceRelied: sortedObj(new Map([...byElected].map(([k, v]) => [k, v.rust + v.js + v.native]))),
      byDeclaredExpression: sortedObj(byDeclared),
      buildTimeOnlyCrates: buildOnlyCount,
    },
    components: comps.map((c) => ({
      kind: c.ecosystem, name: c.name, version: c.version, declaredLicense: c.declared, licenseRelied: c.elected, platforms: c.platforms,
      ...(c.usedBy?.length ? { usedBy: c.usedBy } : {}), ...(c.via ? { via: c.via } : {}),
      source: c.source, ...(c.repository ? { repository: c.repository } : {}), ...(c.homepage ? { homepage: c.homepage } : {}),
      copyright: c.holders, texts: c.textIds, ...(c.noText ? { noLicenseFile: true } : {}), ...(c.copyleft ? { copyleft: c.copyleft } : {}),
    })),
    texts: Object.fromEntries([...texts.values()].sort((a, b) => cmp(a.id, b.id)).map((t) => [t.id, { license: t.license, text: t.body }])),
    notBundled: NOT_BUNDLED.map((x) => ({ name: x.name, where: x.where, license: x.license, how: x.how, ifBundled: x.change })),
    vendoredFiles: (vendored.files ?? []).map((h) => ({ file: h.file, kind: h.kind })),
  };
  return JSON.stringify(out, null, 2) + "\n";
}

// ------------------------------------------------------------------------------------------------ main
function firstDiff(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `line ${i + 1}:\n  committed: ${(x[i] ?? "(end of file)").slice(0, 140)}\n  generated: ${(y[i] ?? "(end of file)").slice(0, 140)}`;
  return "";
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("-h") || args.has("--help")) { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 13).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); return 0; }
  const check = args.has("--check");
  let model;
  try { model = build(); } catch (e) { console.error(`third-party-notices: ${e.message}`); return 2; }

  const { comps, problems, notes, buildNotes } = model;
  const { byElected } = summaryCounts(comps);
  console.log(`Components that ship: ${comps.length} (${comps.filter((c) => c.ecosystem === "rust").length} Rust, ${comps.filter((c) => c.ecosystem === "js").length} JavaScript, ${comps.filter((c) => c.ecosystem === "native").length} native)`);
  for (const [k, v] of [...byElected].sort((a, b) => (b[1].rust + b[1].js + b[1].native) - (a[1].rust + a[1].js + a[1].native) || cmp(a[0], b[0]))) console.log(`  ${String(v.rust + v.js + v.native).padStart(4)}  ${k}  (rust ${v.rust}, js ${v.js}, native ${v.native})`);
  for (const c of comps.filter((x) => x.copyleft)) console.log(`copyleft: ${compLabel(c)} ${c.elected.join(" AND ")}: ${POLICY.copyleft[c.copyleft[0]]}`);
  for (const nt of notes) console.log(`note: ${nt}`);
  if (args.has("--verbose")) for (const nt of buildNotes) console.log(`build-time: ${nt}`);
  for (const p of problems) console.error(`POLICY: ${p}`);

  let drift = false;
  if (!args.has("--policy")) {
    const md = renderMarkdown(model), json = renderJson(model);
    for (const [file, text] of [[OUT_MD, md], [OUT_JSON, json]]) {
      const name = basename(file);
      const current = existsSync(file) ? readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
      if (check) {
        if (current === null) { console.error(`DRIFT: ${name} does not exist. Run: node tools/third-party-notices.mjs`); drift = true; }
        else if (current !== text) { console.error(`DRIFT: ${name} is out of date (${firstDiff(current, text)})\nRun: node tools/third-party-notices.mjs   and commit the result.`); drift = true; }
        else console.log(`ok: ${name} is up to date`);
      } else if (current !== text) { writeFileSync(file, text); console.log(`wrote ${name}`); }
      else console.log(`unchanged: ${name}`);
    }
  }
  if (problems.length) { console.error(`\n${problems.length} licence policy problem(s). See docs/LICENSING.md for what to do.`); return 1; }
  if (drift) return 1;
  console.log("licence policy: ok");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
