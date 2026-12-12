// The homepage's "Binary size" figure, checked against the things it claims to come from.
//   - the stated limit is the limit tools/binary-budget.mjs enforces
//   - the stated size is the size written in the dated performance record
//   - a size over the limit is allowed on the page only when the page says so, by exactly how much
//   - when a release binary is given, the stated size is within TOLERANCE of what that binary measures
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULTS } from "../../binary-budget.mjs";

/** How far the page may trail a fresh measurement before it counts as stale. */
export const TOLERANCE = 0.05;

const toNumber = (text) => Number(text.replace(/,/g, ""));

/**
 * Reads the Binary size stat from the homepage: { bytes, limit, over }, or null when it is missing or unreadable.
 * `over` is how many bytes the page says the binary is over its limit, or null when the page says "Limit N bytes".
 */
export function readBinaryClaim(html) {
  const head = '<div class="stat"><p class="stat-v">([\\d,]+)<small>[^<]*<\\/small><\\/p><p class="stat-k">Binary size<\\/p>';
  const within = new RegExp(`${head}<p class="stat-s">Limit ([\\d,]+) bytes<\\/p><\\/div>`).exec(html);
  if (within) return { bytes: toNumber(within[1]), limit: toNumber(within[2]), over: null };
  const exceeds = new RegExp(`${head}<p class="stat-s">Over the ([\\d,]+)-byte limit by ([\\d,]+) bytes<\\/p><\\/div>`).exec(html);
  return exceeds ? { bytes: toNumber(exceeds[1]), limit: toNumber(exceeds[2]), over: toNumber(exceeds[3]) } : null;
}

/** Reads the newest dated record (docs/performance/<date>/size-budget.json) under the repository root `root`. */
export function readSizeRecord(root) {
  const base = join(root, "docs", "performance");
  const dated = readdirSync(base).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && existsSync(join(base, d, "size-budget.json"))).sort();
  if (!dated.length) throw new Error("There is no docs/performance/<date>/size-budget.json record to check the homepage against.");
  return JSON.parse(readFileSync(join(base, dated.at(-1), "size-budget.json"), "utf8"));
}

const fmt = (n) => n.toLocaleString("en-US");

/**
 * Returns the problems with the homepage's binary-size claim.
 * @param {string} html the homepage
 * @param {{ binary: { bytes: number }, budgetBytes?: number }} record the dated performance record the page cites
 * @param {number | null} measured bytes of a freshly built release binary, or null when none was given
 */
export function checkBinaryClaim(html, record, measured = null) {
  const claim = readBinaryClaim(html);
  if (!claim) return ["the Numbers section has no readable Binary size figure with its limit"];
  const problems = [];
  if (claim.limit !== DEFAULTS.budget) problems.push(`the page limits the binary to ${fmt(claim.limit)} bytes but tools/binary-budget.mjs enforces ${fmt(DEFAULTS.budget)}`);
  if (record.budgetBytes !== undefined && record.budgetBytes !== claim.limit) problems.push(`the page limits the binary to ${fmt(claim.limit)} bytes but the performance record it cites says ${fmt(record.budgetBytes)}`);
  if (claim.bytes !== record.binary.bytes) problems.push(`the page says the binary is ${fmt(claim.bytes)} bytes but the performance record it cites says ${fmt(record.binary.bytes)}`);
  if (claim.bytes > claim.limit && claim.over === null) problems.push(`the page's binary size ${fmt(claim.bytes)} is over its own limit of ${fmt(claim.limit)} bytes; say so ("Over the ${fmt(claim.limit)}-byte limit by ${fmt(claim.bytes - claim.limit)} bytes")`);
  if (claim.over !== null && claim.over !== claim.bytes - claim.limit) problems.push(`the page says the binary is over the limit by ${fmt(claim.over)} bytes but ${fmt(claim.bytes)} - ${fmt(claim.limit)} is ${fmt(claim.bytes - claim.limit)}`);
  if (measured !== null) {
    if (measured > claim.limit && claim.over === null) problems.push(`the release binary is ${fmt(measured)} bytes, over the ${fmt(claim.limit)}-byte limit the page promises`);
    if (measured <= claim.limit && claim.over !== null) problems.push(`the page says the binary is over its limit but the release binary is ${fmt(measured)} bytes, within ${fmt(claim.limit)}; update the Numbers section from a fresh measurement`);
    if (Math.abs(measured - claim.bytes) > claim.bytes * TOLERANCE) {
      problems.push(`the page says the binary is ${fmt(claim.bytes)} bytes but the release binary is ${fmt(measured)}; update the Numbers section from a fresh measurement`);
    }
  }
  return problems;
}
