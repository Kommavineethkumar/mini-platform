#!/usr/bin/env node
// Binary and package size budget (docs/PARITY_PLAN.md F3: "Binary size, 25 MB own gate").
//
//   node tools/binary-budget.mjs                      report; exit 1 only when the binary is over its budget
//   node tools/binary-budget.mjs --strict             CI gate: warnings (within 10% of a limit, an oversized
//                                                     package, a missing binary or packages folder) also exit 1
//   node tools/binary-budget.mjs --json               machine-readable report on stdout (nothing else)
//   node tools/binary-budget.mjs --binary <path>      measure another binary (a cross-compiled or stripped one)
//
// Options
//   --budget <size>          binary limit, default 25MiB = 26,214,400 bytes (sizes: 26214400, 25MiB, 25MB, 512KiB, 1.5GiB)
//   --packages <dir>         folder with *.minipkg files, default packages/.local/
//   --package-max <size>     limit for one package, default 2MiB (the 11 bundled apps total ~868 KB today)
//   --packages-total <size>  limit for all packages together, default 8MiB
//   --warn-at <percent>      "close to the limit" threshold, default 90
//   --top <n>                how many sections / symbols to list, default 8
//   --no-tools               do not run size / otool / nm
//
// What it measures
//   * the release binary (default target/release/mini, .exe on Windows) against the budget;
//   * every packages/.local/*.minipkg, each and in total;
//   * how much of the binary is the packages themselves: their pieces are found by content (what several packages
//     share is embedded once, crates/mini-assets), so "embedded share" is a measurement, not a guess;
//   * a section breakdown from `size` (macOS: `size -m` with __TEXT, __DATA, ...; Linux: `size -A`) with
//     `otool -l` as the fallback on macOS, and a symbol summary from `nm` when present. These tools are optional:
//     a machine without them still gets the budget verdict.
//
// No dependencies; Node 18+. Exit codes: 0 pass, 1 budget failed (or --strict warning), 2 bad usage.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULTS = {
  budget: 25 * 1024 * 1024, // 26,214,400
  packageMax: 2 * 1024 * 1024,
  packagesTotal: 8 * 1024 * 1024,
  warnAt: 90,
  top: 8,
};

// ------------------------------------------------------------------------------------------------ helpers

const UNITS = { "": 1, b: 1, k: 1000, kb: 1000, kib: 1024, m: 1e6, mb: 1e6, mib: 1024 ** 2, g: 1e9, gb: 1e9, gib: 1024 ** 3 };

/** "26214400", "25MiB", "25 MB", "1.5GiB" -> bytes. Throws on anything else. */
export function parseSize(text) {
  const m = /^\s*([0-9][0-9_,]*(?:\.[0-9]+)?)\s*([a-z]*)\s*$/i.exec(String(text));
  const key = m?.[2].toLowerCase();
  const unit = m && Object.hasOwn(UNITS, key) && UNITS[key];
  if (!m || !unit) throw new Error(`cannot read "${text}" as a size (try 26214400, 25MiB or 512KiB)`);
  return Math.round(Number(m[1].replace(/[_,]/g, "")) * unit);
}

export const fmtBytes = (n) => `${n.toLocaleString("en-US")} B`;
export const fmtMiB = (n) => `${(n / 1024 ** 2).toFixed(2)} MiB`;
const pct = (n, of) => (of > 0 ? (n / of) * 100 : 0);
/** Path relative to the repo when it is inside it, absolute otherwise. */
const shown = (abs) => {
  const rel = relative(ROOT, abs);
  return rel && !rel.startsWith("..") ? rel : abs;
};
const fmtPct = (n, of) => `${pct(n, of).toFixed(1)}%`;

/** ok | warn | fail for `size` against `limit`. */
export function verdict(size, limit, warnAt = DEFAULTS.warnAt) {
  if (size > limit) return "fail";
  if (pct(size, limit) >= warnAt) return "warn";
  return "ok";
}

function run(cmd, args, timeout = 30_000) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout, maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ section breakdown

/**
 * Parses `size -m` (Mach-O):
 *   Segment __TEXT: 13500416
 *       Section __text: 9000000
 *       ...
 *   total 22043776
 */
export function parseSizeMachO(out) {
  const segments = [];
  let cur = null;
  for (const line of out.split("\n")) {
    let m = /^Segment\s+(\S+):\s+(\d+)/.exec(line);
    if (m) {
      cur = { name: m[1], bytes: Number(m[2]), sections: [] };
      segments.push(cur);
      continue;
    }
    // "\tSection __text: 123" (Apple size -m); "Section (__TEXT, __text): 123" in older releases
    m = /^\s+Section\s+(?:\(([^,]+),\s*([^)]+)\)|(\S+)):\s+(\d+)/.exec(line);
    if (m && cur) cur.sections.push({ name: m[3] ?? `${m[1].trim()},${m[2].trim()}`, bytes: Number(m[4]) });
  }
  return segments.filter((s) => s.name !== "__PAGEZERO");
}

/** Parses `size -A` (SysV, ELF): "name size addr" rows. */
export function parseSizeSysV(out) {
  const sections = [];
  for (const line of out.split("\n")) {
    const m = /^(\.\S+|__\S+)\s+(\d+)\s+\d+\s*$/.exec(line.trim());
    if (m && Number(m[2]) > 0) sections.push({ name: m[1], bytes: Number(m[2]) });
  }
  return sections;
}

/** `otool -l` fallback: segment names and file sizes. */
export function parseOtool(out) {
  const segments = [];
  let cur = null;
  for (const line of out.split("\n")) {
    const t = line.trim();
    let m = /^segname\s+(\S+)/.exec(t);
    if (m) {
      // `segname` repeats inside each section; only the first one after a `cmd LC_SEGMENT*` opens a segment
      if (!cur || cur.closed) {
        cur = { name: m[1], bytes: 0, sections: [], closed: false };
        segments.push(cur);
      }
      continue;
    }
    m = /^filesize\s+(\d+)/.exec(t);
    if (m && cur && !cur.closed) {
      cur.bytes = Number(m[1]);
      cur.closed = true;
      continue;
    }
    if (/^cmd\s+LC_SEGMENT/.test(t)) cur = null;
  }
  return segments.map(({ name, bytes, sections }) => ({ name, bytes, sections })).filter((s) => s.name !== "__PAGEZERO" && s.bytes > 0);
}

function sectionBreakdown(binary) {
  const platform = process.platform;
  if (platform === "darwin") {
    const out = run("size", ["-m", binary]);
    const segments = out ? parseSizeMachO(out) : [];
    if (segments.length) return { tool: "size -m", segments };
    const o = run("otool", ["-l", binary]);
    const fromOtool = o ? parseOtool(o) : [];
    if (fromOtool.length) return { tool: "otool -l", segments: fromOtool };
    return null;
  }
  const out = run("size", ["-A", binary]);
  const sections = out ? parseSizeSysV(out) : [];
  if (sections.length) return { tool: "size -A", segments: [{ name: "sections", bytes: sections.reduce((a, s) => a + s.bytes, 0), sections }] };
  return null;
}

/** Symbol count from `nm`; the largest symbols when it can print sizes (GNU nm). */
function symbolSummary(binary, top) {
  const sized = process.platform === "darwin" ? null : run("nm", ["-S", "--size-sort", "-C", binary], 60_000);
  if (sized) {
    const rows = sized.split("\n").map((l) => /^[0-9a-f]+\s+([0-9a-f]+)\s+\S\s+(.*)$/i.exec(l)).filter(Boolean);
    const largest = rows.map((m) => ({ bytes: parseInt(m[1], 16), name: m[2].trim() })).sort((a, b) => b.bytes - a.bytes).slice(0, top);
    return { tool: "nm -S --size-sort", symbols: rows.length, largest };
  }
  const plain = run("nm", ["-U", binary], 60_000) ?? run("nm", [binary], 60_000);
  if (plain === null) return null;
  const symbols = plain.split("\n").filter((l) => l.trim()).length;
  return { tool: "nm", symbols, largest: [] };
}

// ------------------------------------------------------------------------------------------------ measuring

export function measureBinary(path, opts) {
  const abs = resolve(path);
  if (!existsSync(abs) || !statSync(abs).isFile()) return { path: shown(abs), present: false };
  const bytes = statSync(abs).size;
  return { path: shown(abs), present: true, bytes, budget: opts.budget, headroom: opts.budget - bytes, percent: pct(bytes, opts.budget), status: verdict(bytes, opts.budget, opts.warnAt) };
}

export function measurePackages(dir, opts) {
  const abs = resolve(dir);
  if (!existsSync(abs)) return { dir: shown(abs), present: false, files: [], total: 0 };
  const files = readdirSync(abs)
    .filter((f) => f.endsWith(".minipkg"))
    .sort()
    .map((f) => {
      const bytes = statSync(join(abs, f)).size;
      return { name: f, bytes, limit: opts.packageMax, status: verdict(bytes, opts.packageMax, opts.warnAt) };
    });
  const total = files.reduce((a, f) => a + f.bytes, 0);
  return {
    dir: shown(abs),
    present: true,
    files,
    total,
    totalLimit: opts.packagesTotal,
    totalStatus: files.length ? verdict(total, opts.packagesTotal, opts.warnAt) : "ok",
  };
}

/** A package cut where its files' compressed data begins and ends, as crates/mini-assets/src/pieces.rs embeds it; whole when it is not a plain zip. */
export function cutPackage(zip) {
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) return [zip];
  const ranges = [];
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014b50) return [zip];
    const local = zip.readUInt32LE(at + 42), start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    ranges.push([start, start + zip.readUInt32LE(at + 20)]);
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  const pieces = [];
  let done = 0;
  for (const [from, to] of ranges.sort((x, y) => x[0] - y[0])) {
    if (to - from < 64) continue;
    pieces.push(zip.subarray(done, from), zip.subarray(from, to));
    done = to;
  }
  return [...pieces, zip.subarray(done)].filter((p) => p.length);
}

/** Which packages are inside the binary, piece by piece, and how many bytes of it they are: what several packages share is there once. */
export function embeddedShare(binaryPath, packagesDir, packages) {
  if (!packages.present || !packages.files.length) return { found: 0, bytes: 0, names: [] };
  const bin = readFileSync(binaryPath);
  const seen = new Set();
  const names = [];
  let bytes = 0;
  let last = 0; // new pieces lie one after the other, so the next is looked for from here first
  for (const f of packages.files) {
    const fresh = new Map(cutPackage(readFileSync(join(resolve(packagesDir), f.name))).map((p) => [p.toString("latin1"), p]).filter(([key]) => !seen.has(key)));
    const found = [...fresh.values()].every((piece) => {
      let at = bin.indexOf(piece, last);
      if (at === -1) at = bin.indexOf(piece);
      if (at !== -1) last = at;
      return at !== -1;
    });
    if (!found || f.bytes === 0) continue;
    for (const [key, piece] of fresh) { seen.add(key); bytes += piece.length; }
    names.push(f.name);
  }
  return { found: names.length, bytes, names };
}

export function buildReport(opts) {
  const binary = measureBinary(opts.binary, opts);
  const packages = measurePackages(opts.packages, opts);
  const report = { budgetBytes: opts.budget, binary, packages, embedded: null, sections: null, symbols: null, warnings: [], failures: [], ok: true };

  if (binary.present) {
    report.embedded = embeddedShare(resolve(opts.binary), opts.packages, packages);
    report.embedded.percentOfBinary = pct(report.embedded.bytes, binary.bytes);
    if (opts.tools) {
      report.sections = sectionBreakdown(resolve(opts.binary));
      report.symbols = symbolSummary(resolve(opts.binary), opts.top);
    }
  }

  // verdicts
  const note = (list, msg) => list.push(msg);
  if (!binary.present) note(report.warnings, `no binary at ${binary.path}: build it with \`cargo build --release -p mini\` or pass --binary`);
  else if (binary.status === "fail") note(report.failures, `binary is ${fmtBytes(binary.bytes)}, ${fmtBytes(-binary.headroom)} over the ${fmtBytes(opts.budget)} budget`);
  else if (binary.status === "warn") note(report.warnings, `binary uses ${binary.percent.toFixed(1)}% of its budget (${fmtMiB(binary.headroom)} headroom)`);
  if (!packages.present) note(report.warnings, `no packages folder at ${packages.dir}: run \`node tools/pack-apps.mjs\``);
  else if (!packages.files.length) note(report.warnings, `no .minipkg files in ${packages.dir}`);
  for (const f of packages.files) {
    if (f.status === "fail") note(report.warnings, `${f.name} is ${fmtBytes(f.bytes)}, over the ${fmtBytes(f.limit)} per-package limit`);
    else if (f.status === "warn") note(report.warnings, `${f.name} uses ${fmtPct(f.bytes, f.limit)} of the per-package limit`);
  }
  if (packages.totalStatus === "fail") note(report.warnings, `packages total ${fmtBytes(packages.total)}, over the ${fmtBytes(packages.totalLimit)} limit`);
  else if (packages.totalStatus === "warn") note(report.warnings, `packages total uses ${fmtPct(packages.total, packages.totalLimit)} of the limit`);

  // The binary budget is always a hard gate; everything else only gates under --strict.
  if (opts.strict) report.failures.push(...report.warnings.map((w) => `(strict) ${w}`));
  report.ok = report.failures.length === 0;
  return report;
}

// ------------------------------------------------------------------------------------------------ output

const ICON = { ok: "ok  ", warn: "WARN", fail: "FAIL" };

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => (i === 0 ? String(c).padEnd(widths[i]) : String(c).padStart(widths[i]))).join("  ")).join("\n");
}

export function renderText(r, opts) {
  const out = [];
  const b = r.binary;
  out.push("Binary");
  if (b.present) {
    out.push(`  ${ICON[b.status]} ${b.path}: ${fmtBytes(b.bytes)} (${fmtMiB(b.bytes)}) = ${b.percent.toFixed(1)}% of ${fmtBytes(r.budgetBytes)} (${fmtMiB(r.budgetBytes)})`);
    out.push(`       headroom ${fmtBytes(b.headroom)} (${fmtMiB(b.headroom)})`);
  } else {
    out.push(`  skip ${b.path}: not built`);
  }
  out.push("", "Packages");
  if (!r.packages.present) out.push(`  skip ${r.packages.dir}: no such folder`);
  else if (!r.packages.files.length) out.push(`  skip ${r.packages.dir}: no .minipkg files`);
  else {
    const rows = r.packages.files.map((f) => [`${ICON[f.status]} ${f.name}`, fmtBytes(f.bytes), fmtPct(f.bytes, f.limit)]);
    rows.push([`${ICON[r.packages.totalStatus]} total (${r.packages.files.length})`, fmtBytes(r.packages.total), fmtPct(r.packages.total, r.packages.totalLimit)]);
    out.push(table(rows).replace(/^/gm, "  "));
    out.push(`  limits: ${fmtMiB(opts.packageMax)} each, ${fmtMiB(opts.packagesTotal)} together`);
  }
  if (r.embedded) {
    out.push("", "Embedded packages");
    out.push(r.embedded.found ? `  ${r.embedded.found} of ${r.packages.files.length} packages are in the binary, with what they share once: ${fmtBytes(r.embedded.bytes)} = ${r.embedded.percentOfBinary.toFixed(1)}% of it` : "  none of the packages were found in the binary (not embedded, or compressed)");
  }
  if (r.sections) {
    out.push("", `Sections (${r.sections.tool})`);
    const rows = [];
    for (const seg of [...r.sections.segments].sort((a, c) => c.bytes - a.bytes)) {
      rows.push([seg.name, fmtBytes(seg.bytes), b.present ? fmtPct(seg.bytes, b.bytes) : ""]);
      for (const s of [...seg.sections].sort((a, c) => c.bytes - a.bytes).slice(0, opts.top)) rows.push([`  ${s.name}`, fmtBytes(s.bytes), b.present ? fmtPct(s.bytes, b.bytes) : ""]);
    }
    out.push(table(rows).replace(/^/gm, "  "));
  } else if (b.present && opts.tools) {
    out.push("", "Sections: `size`/`otool` not available on this machine");
  }
  if (r.symbols) {
    out.push("", `Symbols (${r.symbols.tool}): ${r.symbols.symbols.toLocaleString("en-US")}`);
    for (const s of r.symbols.largest) out.push(`  ${fmtBytes(s.bytes).padStart(12)}  ${s.name.slice(0, 110)}`);
  }
  if (r.warnings.length) out.push("", ...r.warnings.map((w) => `warning: ${w}`));
  if (r.failures.length) out.push("", ...r.failures.map((f) => `FAILED: ${f}`));
  out.push("", r.ok ? "budget: pass" : "budget: FAIL");
  return out.join("\n");
}

function renderMarkdown(r) {
  const b = r.binary;
  const lines = ["### Binary size budget", ""];
  lines.push(b.present ? `| | bytes | share of budget |\n|---|---:|---:|\n| \`${b.path}\` | ${b.bytes.toLocaleString("en-US")} | ${b.percent.toFixed(1)}% of ${fmtMiB(r.budgetBytes)} |` : `Binary \`${b.path}\` was not built.`);
  if (r.packages.files.length) lines.push("", `Packages: ${r.packages.files.length} files, ${r.packages.total.toLocaleString("en-US")} B in total`);
  if (r.embedded?.found) lines.push("", `Embedded in the binary: ${r.embedded.found} packages, ${r.embedded.percentOfBinary.toFixed(1)}%`);
  for (const w of r.warnings) lines.push("", `> warning: ${w}`);
  for (const f of r.failures) lines.push("", `> **FAILED:** ${f}`);
  return lines.join("\n") + "\n";
}

// ------------------------------------------------------------------------------------------------ cli

export function parseArgs(argv) {
  const opts = {
    binary: join(ROOT, "target", "release", process.platform === "win32" ? "mini.exe" : "mini"),
    packages: join(ROOT, "packages", ".local"),
    ...DEFAULTS,
    json: false,
    strict: false,
    tools: true,
  };
  const need = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    const value = () => (inline !== undefined ? inline : (i++, need(i - 1, flag)));
    switch (flag) {
      case "--json": opts.json = true; break;
      case "--strict": opts.strict = true; break;
      case "--no-tools": opts.tools = false; break;
      case "--binary": opts.binary = resolve(value()); break;
      case "--packages": opts.packages = resolve(value()); break;
      case "--budget": opts.budget = parseSize(value()); break;
      case "--package-max": opts.packageMax = parseSize(value()); break;
      case "--packages-total": opts.packagesTotal = parseSize(value()); break;
      case "--warn-at": opts.warnAt = Number(value()); if (!(opts.warnAt > 0 && opts.warnAt <= 100)) throw new Error("--warn-at is a percentage between 1 and 100"); break;
      case "--top": opts.top = Math.max(1, Math.trunc(Number(value())) || DEFAULTS.top); break;
      case "-h": case "--help": opts.help = true; break;
      default: throw new Error(`unknown option ${a} (see --help)`);
    }
  }
  return opts;
}

const HELP = (() => {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1);
  const end = lines.findIndex((l) => !l.startsWith("//"));
  return lines.slice(0, end).map((l) => l.replace(/^\/\/ ?/, "")).join("\n");
})();

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`binary-budget: ${e.message}`);
    return 2;
  }
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  const report = buildReport(opts);
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else console.log(renderText(report, opts));
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderMarkdown(report));
    } catch { /* a summary is a courtesy */ }
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
