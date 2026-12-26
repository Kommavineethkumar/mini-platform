// `mini.condense`: shorten text the app shows, for semantic zoom (`condense/text`, HOST_API "condense"; levels and helpers in
// @mini/types condense.ts), or put it into another language (`condense/translate`, @mini/types translate.ts). The app needs the
// `condense` capability, which lets it do these two things with the person's model and nothing else. Answers are kept in memory by text and level, and one call is shared by everyone who asks for the same
// text at once, so a pinch over a long thread asks the host once per item. Nothing is stored and the source never changes.
import { CONDENSE_LIMITS, keepPassages, wordCount, type CondenseKind, type CondenseLevel, type CondenseRequest, type CondenseResult, type TranslateRequest, type TranslateResult } from "@mini/types";
import type { CapCaller } from "./caps";

export interface MiniCondense {
  /** Shorten `text` to `level`. Text already that short comes back as it is without a call (`unchanged: true`). */
  text(req: CondenseRequest): Promise<CondenseResult>;
  /** A kept answer for this text and level, if there is one: lets a view draw it at once without waiting. */
  peek(text: string, level: CondenseLevel, kind?: CondenseKind, keep?: readonly string[]): CondenseResult | undefined;
  /**
   * Put passages into another language, for display. The answer has one entry per passage, `null` where the model lost it. Not
   * kept in memory here: the caller knows how long a page's words may stay.
   */
  translate(req: TranslateRequest): Promise<TranslateResult>;
  /** Drop every kept answer (for example when the person changes their default model). */
  forget(): void;
}

/** How many answers are kept in memory, the oldest dropped first. */
export const CONDENSE_CACHE = 300;

/** FNV-1a over UTF-16 units, 32 bits twice with different seeds: a cheap key for a long text. */
function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${s.length}`;
}

const floor = (level: CondenseLevel) => (level === "line" ? CONDENSE_LIMITS.lineMinWords : CONDENSE_LIMITS.shortMinWords);

export function makeCondense(c: Pick<CapCaller, "cap">, max = CONDENSE_CACHE): MiniCondense {
  const kept = new Map<string, CondenseResult>();
  const flying = new Map<string, Promise<CondenseResult>>();
  const keyOf = (r: { text: string; level: CondenseLevel; kind?: CondenseKind; provider?: string; model?: string; keep?: readonly string[] }) =>
    `${r.level}|${r.kind ?? "text"}|${r.provider ?? ""}|${r.model ?? ""}|${hash(r.text)}|${r.level === "short" && r.keep?.length ? hash(keepPassages(r.text, r.keep).join("\u0000")) : ""}`;
  const remember = (k: string, v: CondenseResult) => {
    kept.delete(k);
    kept.set(k, v);
    while (kept.size > max) kept.delete(kept.keys().next().value as string);
  };
  return {
    text(req) {
      const words = wordCount(req.text);
      if (words <= floor(req.level)) {
        const text = req.level === "line" ? req.text.trim().split(/\s+/).join(" ") : req.text;
        return Promise.resolve({ text, level: req.level, words: wordCount(text), sourceWords: words, unchanged: true });
      }
      const k = keyOf(req);
      const hit = kept.get(k);
      if (hit) { remember(k, hit); return Promise.resolve(hit); }
      const on = flying.get(k);
      if (on) return on;
      const args: Record<string, unknown> = { text: req.text, level: req.level };
      if (req.kind) args.kind = req.kind;
      const keep = req.level === "short" && req.keep ? keepPassages(req.text, req.keep) : [];
      if (keep.length) args.keep = keep;
      if (req.provider) args.provider = req.provider;
      if (req.model) args.model = req.model;
      const p = c.cap<CondenseResult>("condense", "text", args).then(
        (r) => { flying.delete(k); remember(k, r); return r; },
        (e) => { flying.delete(k); throw e; },
      );
      flying.set(k, p);
      return p;
    },
    peek(text, level, kind, keep) {
      return kept.get(keyOf({ text, level, kind, keep }));
    },
    translate(req) {
      const args: Record<string, unknown> = { texts: req.texts, to: req.to };
      if (req.from) args.from = req.from;
      if (req.provider) args.provider = req.provider;
      if (req.model) args.model = req.model;
      return c.cap<TranslateResult>("condense", "translate", args);
    },
    forget() { kept.clear(); },
  };
}
