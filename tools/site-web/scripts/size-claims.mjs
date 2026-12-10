// The homepage's "Binary size" figure, checked against the things it claims to come from.
//   - the stated limit is the limit tools/binary-budget.mjs enforces
//   - the stated size is the size written in the dated performance record, and is within the limit
//   - when a release binary is given, the stated size is within TOLERANCE of what that binary measures
import { DEFAULTS } from "../../binary-budget.mjs";

/** How far the page may trail a fresh measurement before it counts as stale. */
export const TOLERANCE = 0.05;

const toNumber = (text) => Number(text.replace(/,/g, ""));

/** Reads the Binary size stat from the homepage: { bytes, limit }, or null when it is missing or unreadable. */
export function readBinaryClaim(html) {
  const stat = /<div class="stat"><p class="stat-v">([\d,]+)<small>[^<]*<\/small><\/p><p class="stat-k">Binary size<\/p><p class="stat-s">Limit ([\d,]+) bytes<\/p><\/div>/.exec(html);
  return stat ? { bytes: toNumber(stat[1]), limit: toNumber(stat[2]) } : null;
}

const fmt = (n) => n.toLocaleString("en-US");

/**
 * Returns the problems with the homepage's binary-size claim.
 * @param {string} html the homepage
 * @param {{ binary: { bytes: number }, budgetBytes: number }} record the dated performance record the page cites
 * @param {number | null} measured bytes of a freshly built release binary, or null when none was given
 */
export function checkBinaryClaim(html, record, measured = null) {
  const claim = readBinaryClaim(html);
  if (!claim) return ["the Numbers section has no readable Binary size figure with its limit"];
  const problems = [];
  if (claim.limit !== DEFAULTS.budget) problems.push(`the page limits the binary to ${fmt(claim.limit)} bytes but tools/binary-budget.mjs enforces ${fmt(DEFAULTS.budget)}`);
  if (claim.bytes !== record.binary.bytes) problems.push(`the page says the binary is ${fmt(claim.bytes)} bytes but the performance record it cites says ${fmt(record.binary.bytes)}`);
  if (claim.bytes > claim.limit) problems.push(`the page's binary size ${fmt(claim.bytes)} is over its own limit of ${fmt(claim.limit)} bytes`);
  if (measured !== null) {
    if (measured > claim.limit) problems.push(`the release binary is ${fmt(measured)} bytes, over the ${fmt(claim.limit)}-byte limit the page promises`);
    if (Math.abs(measured - claim.bytes) > claim.bytes * TOLERANCE) {
      problems.push(`the page says the binary is ${fmt(claim.bytes)} bytes but the release binary is ${fmt(measured)}; update the Numbers section from a fresh measurement`);
    }
  }
  return problems;
}
