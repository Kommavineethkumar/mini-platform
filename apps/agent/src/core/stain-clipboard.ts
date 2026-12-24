// Stain (Labs, off by default; round seventy-seven): the mark travels through the clipboard.
//
// A page's address the person copied out of the Agent (a reply, a step's output, a value on the card) and pasted back into
// the Agent's own composer came back clean: the person's message is not page text, so the run that sent to it had nothing to
// mark. Now a copy out of the Agent that holds values the chat's stain marks also puts a private clipboard flavour beside the
// plain text, carrying only those values and their sites (never the text around them). A paste into the Agent's composer
// that carries the flavour keeps the values the pasted text holds as gone into the Clipboard (./stain-carry.ts), and a run
// marks them again where the person's own messages hold them: "From harbourferries.example, by way of the clipboard."
//
// It only marks more: plain text on the clipboard is exactly what was copied, a paste without the flavour is unchanged, a
// flavour that names a value the pasted text does not hold adds nothing, and nothing here unmarks, washes or changes a call.
// Pure, no I/O.
import { StainTable, isLowerHost, normalizeStain, recordFound, recordHistory } from "./stain";
import { amountOf } from "./stain-amount";
import { CLIPBOARD_VIA, carriedIn, carryable, holdsValue, personTexts, recentToolTexts, type CarriedStain } from "./stain-carry";
import type { ModelMessage } from "./types";

/** The private flavour as a paste event's DataTransfer reads it (written through the copy event). */
export const STAIN_CLIP_TYPE = "application/x-mini-stain+json";
/** The same flavour as the async Clipboard API writes a web custom format. */
export const STAIN_CLIP_WEB_TYPE = `web ${STAIN_CLIP_TYPE}`;
/** The most values one flavour carries. */
export const MAX_CLIP_VALUES = 20;
/** The longest flavour read (a forged or broken one is ignored). */
export const MAX_CLIP_CHARS = 16_000;

/** One marked value and its page's site. */
export interface ClipStain {
  value: string;
  origin: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A value the flavour may carry: a carried value with no white space in it, or an amount (never a sentence of the page). */
function clipValue(raw: unknown): string | undefined {
  const v = carryable(raw);
  return v && (!/\s/.test(v) || !!amountOf(v)?.cur) ? v : undefined;
}

/**
 * The table a new run in this chat would start with: the page text still in its history with its sites, the values its tool
 * results read back from Mini's own apps (`markHistory`), and the values the person pasted with the flavour that their own
 * messages hold (`markPrompt`). `runs`: the chat's runs, for what they found for one question only.
 */
export function chatStainTable(history: readonly ModelMessage[], carried: readonly CarriedStain[], workspace: string, runs: Parameters<typeof recordFound>[1] = []): StainTable {
  const table = new StainTable();
  recordHistory(table, history);
  recordFound(table, runs);
  const tools = recentToolTexts(history);
  if (tools.length) for (const e of carriedIn(carried.filter((c) => c.via !== CLIPBOARD_VIA), workspace, tools)) table.recordCarried(e.origin, e.value, e.via);
  const own = personTexts(history).filter((t) => t.trim());
  if (own.length) for (const e of carriedIn(carried.filter((c) => c.via === CLIPBOARD_VIA), workspace, own)) table.recordCarried(e.origin, e.value, e.via);
  return table;
}

/** The marked values a copied text holds, once each, with their sites (at most MAX_CLIP_VALUES). */
export function clipValues(table: StainTable, text: string): ClipStain[] {
  const out = new Map<string, ClipStain>();
  for (const m of table.find(String(text ?? ""))) {
    const value = clipValue(m.value);
    if (!value || !isLowerHost(m.origin)) continue;
    out.set(`${value}\n${m.origin}`, { value, origin: m.origin });
    if (out.size >= MAX_CLIP_VALUES) break;
  }
  return [...out.values()];
}

/** The flavour's text: `{"v":1,"values":[{"value","origin"}]}`; undefined when there is nothing to carry. */
export function clipFlavour(items: readonly ClipStain[]): string | undefined {
  const values = items.slice(0, MAX_CLIP_VALUES).map((i) => ({ value: i.value, origin: i.origin }));
  return values.length ? JSON.stringify({ v: 1, values }) : undefined;
}

/**
 * The values a pasted flavour carries that the pasted text holds as whole words, each checked as a kept value is; none for a
 * flavour that is not ours, too long, or broken. Anything could have put the flavour there, so it can only add marks to
 * values the paste itself holds.
 */
export function readClipFlavour(raw: unknown, pasted: string): ClipStain[] {
  if (typeof raw !== "string" || !raw || raw.length > MAX_CLIP_CHARS) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || parsed.v !== 1 || !Array.isArray(parsed.values)) return [];
  const text = normalizeStain(pasted);
  if (!text) return [];
  const out = new Map<string, ClipStain>();
  for (const e of parsed.values.slice(0, MAX_CLIP_VALUES)) {
    if (!isRecord(e) || typeof e.origin !== "string") continue;
    const value = clipValue(e.value);
    if (!value || !isLowerHost(e.origin) || !holdsValue(text, value)) continue;
    out.set(`${value}\n${e.origin}`, { value, origin: e.origin });
  }
  return [...out.values()];
}
