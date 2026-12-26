// Rows from a website in a generated html app (docs/design/builder-app-website-data.md). The person saves "website data" in Mini's
// Browser; the app names it with `mini.web("<id>", input, fn)`, which stays up to date (watch.ts), or reads it once with
// `await mini.webRead("<id>", input)`, also in a job or a tool. Mini fetches, checks and keeps the rows (capability `web.data`,
// crates/mini-host/src/webdata.rs) and asks the person about each app and each source. This module is Builder's side:
//   - what the person has saved, cleaned (`readWebSources`). What the models are told of it, and refused, is in webCatalog.ts;
//   - what an app reads, from the plain ids in its script (`usedWeb`), and the manifest's entry;
//   - the block in the app's own page that says what each source is and how it is read (`webInto`, `webIn`), so that undo, a copy and
//     another person's Mini all have it. Code writes it, a model never sees it, and it is read strictly;
//   - the reader in the page and in worker.js, and the made-up rows of the preview.
// Names and fields are a website's own words: they are cut, kept on one line and quoted, and never believed.
// Pure: no DOM, no Preact. `webReader` is serialised with `toString()`, so it references nothing outside its body.
import { namedCalls, type UsedActions } from "./crossApp";
import { MAX_SOURCE_BYTES } from "./history";
import { attrsOf } from "./look";
import type { AppSample } from "./samples";

export interface WebField { id: string; name: string; kind: string; unit?: string }
export interface WebInput { id: string; name: string; example: string; choices?: string[] }
/** One thing the person saved, as `web.data/list` tells it and Builder keeps it. */
export interface WebSource {
  id: string;
  name: string;
  site: string;
  fields: WebField[];
  inputs: WebInput[];
  /** One thing, not a list: its answer has one row. */
  one?: true;
}
/** The same in an app's page, with the source's own description (`web.data/describe`), which works on another person's Mini. */
export interface KeptWeb extends WebSource { recipe?: Record<string, unknown> }

/** The most sources one app may name, and keep up to date at a time (`WATCH_LIMITS.max`). */
export const MAX_WEB = 6;

const WEB_ID = /^d_[a-z0-9]{6,40}$/;
const PART_ID = /^[a-z][a-z0-9_]{0,39}$/;
const KINDS = new Set(["text", "number", "money", "percent", "date", "link", "flag"]);
export const webIdOk = (id: string): boolean => WEB_ID.test(id);

/** `mini.web` or `mini.webRead` as a call or a test, never `mini.webData` or `x.mini.web`. */
export const WEB_USE = /(?<![\w$.])mini\s*\.\s*web(?:Read)?(?![\w$])/;
const WEB_CALLS = new RegExp(WEB_USE.source, "g");

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A website's words on one short line that cannot end its quotes, open a tag or look like the marks of a reply (`@@APP`, `=======`). */
export function plain(v: unknown, max: number): string {
  const flat = typeof v === "string" ? v.replace(/[\p{C}\p{Zl}\p{Zp}"“”`<>{}\\]+|@{2,}|={3,}/gu, " ").replace(/\s+/g, " ").trim() : "";
  const chars = Array.from(flat);
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/** The sources in what Mini lists, or in an app's page. What is not one is left out. */
export function readWebSources(listed: unknown): WebSource[] {
  const out: WebSource[] = [];
  for (const s of list(listed)) {
    if (!isObject(s) || typeof s.id !== "string" || !WEB_ID.test(s.id) || out.some((o) => o.id === s.id)) continue;
    const part = (p: unknown) => (isObject(p) && typeof p.id === "string" && PART_ID.test(p.id) ? { id: p.id, name: plain(p.name, 40) || p.id } : null);
    const fields = list(s.fields).slice(0, 24).flatMap((f): WebField[] => {
      const p = part(f), { kind, unit } = f as { kind?: unknown; unit?: unknown };
      return p ? [{ ...p, kind: typeof kind === "string" && KINDS.has(kind) ? kind : "text", ...(plain(unit, 12) ? { unit: plain(unit, 12) } : {}) }] : [];
    });
    const inputs = list(s.inputs).slice(0, 4).flatMap((i): WebInput[] => {
      const p = part(i), { example, choices } = i as { example?: unknown; choices?: unknown };
      const some = list(choices).slice(0, 12).map((c) => plain(c, 30)).filter(Boolean);
      return p ? [{ ...p, example: plain(example, 40), ...(some.length ? { choices: some } : {}) }] : [];
    });
    if (fields.length > 0) out.push({ id: s.id, name: plain(s.name, 60) || "Website data", site: plain(s.site, 80), fields, inputs, ...(s.one === true ? { one: true as const } : {}) });
  }
  return out;
}

// ---- what an app reads --------------------------------------------------------------------------------------------------

/** The sources `html` names in `mini.web("…")` and `mini.webRead("…")`, from its scripts, jobs and tools. */
export const usedWeb = (html: string): UsedActions => namedCalls(html, WEB_CALLS);
const webIds = (html: string): string[] => usedWeb(html).ids.filter(webIdOk).slice(0, MAX_WEB);

export const WEB_REASON = "Show data from websites that you saved in Mini. You are asked about each one.";
/** The manifest's entry, only for an app that reads any. Which ones is between the person and Mini, source by source. */
export const webCapability = (html: string): Record<string, unknown>[] => (webIds(html).length ? [{ id: "web.data", reason: WEB_REASON }] : []);

// ---- in the page ----------------------------------------------------------------------------------------------------------

export const WEB_ATTR = "data-mini-web";
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>\n?/gi;

/** The page without its block: what a model is shown and what its edits are applied to. */
export const withoutWeb = (html: string): string => (html.includes(WEB_ATTR) ? html.replace(SCRIPT_RE, (whole, attrs: string) => (attrsOf(attrs).has(WEB_ATTR) ? "" : whole)) : html);

/** What the page says of the sources it reads. The page may come from anyone, so it is read as strictly as Mini's list. */
export function webIn(html: string): KeptWeb[] {
  if (!html.includes(WEB_ATTR)) return [];
  for (const [, attrs = "", body = ""] of html.matchAll(SCRIPT_RE)) {
    if (!attrsOf(attrs).has(WEB_ATTR)) continue;
    try {
      const said = list(JSON.parse(body));
      return readWebSources(said).slice(0, MAX_WEB).map((s) => {
        const recipe = said.find((x) => isObject(x) && x.id === s.id) as { recipe?: unknown };
        return { ...s, ...(isObject(recipe.recipe) ? { recipe: recipe.recipe } : {}) };
      });
    } catch {
      return [];
    }
  }
  return [];
}

/** The page with its block, for the sources its script names: the first of `known` with that id. Doing it twice changes nothing. */
export function webInto(html: string, known: readonly KeptWeb[]): string {
  const page = withoutWeb(html);
  const kept = webIds(page).flatMap((id) => known.find((s) => s.id === id) ?? []);
  if (kept.length === 0) return page;
  // Escaped so that no reader of the page's markup finds a tag, an attribute or an address to load in a website's words.
  const block = (all: readonly KeptWeb[]) => `<script type="application/json" ${WEB_ATTR}>${JSON.stringify(all).replace(/[<>=(@]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}</script>\n`;
  const at = Math.max(page.toLowerCase().lastIndexOf("</body>"), 0) || page.length;
  const put = (text: string) => page.slice(0, at) + text + page.slice(at);
  const whole = put(block(kept));
  // Too large to keep: the app then works in this Mini alone.
  return bytes(whole) <= MAX_SOURCE_BYTES ? whole : put(block(kept.map(({ recipe: _, ...s }) => s)));
}

// ---- the runtime -------------------------------------------------------------------------------------------------------------

interface WebHost { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> }

/**
 * Reads the sources in `known` and no other: by the person's own id first, and where this Mini has none by that id, by the
 * description the app carries. The same for the page and for worker.js, where `host` is `ctx`.
 */
export function webReader(known: Record<string, Record<string, unknown> | null>) {
  const elsewhere = new Set<string>();
  const missing = (e: unknown) => (e as { status?: unknown } | null)?.status === 404 || (e as { code?: unknown } | null)?.code === "not_found";
  const words = (e: unknown) =>
    new Error(/capability/i.test(String((e as { message?: unknown } | null)?.message)) ? "This Mini cannot read website data yet. Update Mini, then open this app again." : "This website data is no longer saved in Mini's Browser.");
  return async (host: WebHost, id: unknown, input: unknown, kept?: boolean): Promise<unknown> => {
    const name = String(id);
    if (!Object.hasOwn(known, name)) throw new Error("This app may not use that.");
    const recipe = known[name];
    const ask = (source: unknown) => host.cap("web.data", "read", { source, input: input && typeof input === "object" ? input : {}, ...(kept ? { kept: "first" } : {}) });
    if (!elsewhere.has(name)) {
      try {
        return await ask(name);
      } catch (e) {
        if (!missing(e)) throw e;
        if (!recipe) throw words(e);
      }
    }
    try {
      const answer = await ask(recipe);
      elsewhere.add(name);
      return answer;
    } catch (e) {
      throw missing(e) ? words(e) : e;
    }
  };
}
export type WebReader = ReturnType<typeof webReader>;

/** An expression that makes the reader of the sources `html` names. */
export function webReaderSource(html: string): string {
  const said = webIn(html);
  const known = Object.fromEntries(webIds(html).map((id) => [id, said.find((s) => s.id === id)?.recipe ?? null]));
  return `(${webReader.toString()})(${JSON.stringify(known).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")})`;
}

/** `made` (an expression for `pagelessMini`, jobs.ts) with `mini.webRead`, for the worker of an app that names website data. */
export function pagelessWeb(html: string, made: string): string {
  if (webIds(html).length === 0) return made;
  return `((read,made)=>(cfg,ctx,own,later)=>Object.freeze({...made(cfg,ctx,own,later),webRead:(id,input)=>read(ctx,id,input)}))(${webReaderSource(html)},${made})`;
}

// ---- the preview ---------------------------------------------------------------------------------------------------------------

const NUMBERS: Readonly<Record<string, readonly number[]>> = { number: [84, 31.5, 120, 7, 56], money: [1240, 389.5, 75, 2100, 640], percent: [2.4, -1.1, 0.6, 12.5, -3.2] };
/** Made-up rows with the source's own fields. Days are around `now`, so an app about what is next has something to show. */
function madeUp(s: WebSource, now: Date): Record<string, unknown>[] {
  const value = (f: WebField, i: number): unknown => {
    if (NUMBERS[f.kind]) return NUMBERS[f.kind]?.[i];
    if (f.kind === "date") return new Date(now.getTime() + (i - 1) * 86_400_000).toISOString().slice(0, 10);
    if (f.kind === "flag") return i % 2 === 0;
    return f.kind === "link" ? `https://${s.site}/${i + 1}` : `${f.name} ${i + 1}`;
  };
  return Array.from({ length: s.one ? 1 : 5 }, (_, i) => Object.fromEntries(s.fields.map((f) => [f.id, value(f, i)])));
}

/** What the preview answers for each source the page names: the rows the page brings (samples.ts), kept to its real fields, else made-up ones. */
export function webSamples(html: string, brought: readonly AppSample[], now: Date): AppSample[] {
  return webIn(html).filter((s) => webIds(html).includes(s.id)).map((s) => {
    const said: unknown = JSON.parse(brought.find((b) => b.of === s.id)?.body ?? "null");
    const rows = list(isObject(said) ? said.rows : said).filter(isObject)
      .map((r) => Object.fromEntries(s.fields.flatMap((f) => (["string", "number", "boolean"].includes(typeof r[f.id]) ? [[f.id, r[f.id]]] : []))))
      .filter((r) => Object.keys(r).length > 0);
    const { id, name, site, fields, one } = s;
    return { of: id, body: JSON.stringify({ id, name, site, page: `https://${site}/`, fields, rows: rows.length ? rows.slice(0, one ? 1 : 50) : madeUp(s, now), ...(one ? { one } : {}), input: {}, every: 60, least: 5 }) };
  });
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;
