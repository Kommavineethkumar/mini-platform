// Layout editor, phase 3 (docs/design/layout-editor/PHASE3.md): a person's layout edits on websites, per site, like Arc "Boosts".
// Pure: no DOM of our own, no host calls. The page side is reached only through `host.webview` `eval` (the Browser's existing
// page-script path, see ./webview.ts and ./core/scripts.ts); the scripts built here are expressions whose every value from
// outside is embedded as a JSON literal.
//
// Trust: everything a page answers is data from an untrusted document. It is validated here exactly like an app's message in the
// shell (ui/shell/src/state/bridgeMsg.ts `parseLayoutEditMessage`), stricter in two ways: a page may only name `auto:` regions, and
// it may never forward `Mod+Shift+E` (that would let any website start Mini's edit mode).
import {
  LAYOUT_EDIT_KEYS, LIMITS, appliesTo, isAutoRegion, overridesCss, parseStore, sanitizeOverride, sanitizeOverrides,
  type LayoutEditFromApp, type Overrides, type RegionInfo, type Sides,
} from "@mini/types/layoutEdit";

/** The `<style>` the page gets (the same id the in-app runtime uses, so an edit session takes the sheet over and gives it back). */
export const SITE_STYLE_ID = "mini-layout-edit";
/** The key rule of `parseStore`'s `sites` (sdk/types/layoutEdit.ts). Kept in step by a test. */
export const SITE_KEY_RE = /^[a-z0-9.-]+(:\d+)?$/i;
const SITE_KEY_MAX = 120;

/**
 * The `sites` key of a page: lower-case host name (a trailing dot dropped) plus a non-default port. http and https only.
 * No scheme: the frozen key rule has no room for one, so `http://x` and `https://x` share their edits (see PHASE3.md, Security).
 * IPv6 literals and anything else the rule cannot hold have no key (such pages are simply never edited). The shell must make
 * keys the same way; this is the one definition.
 */
export function siteKey(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host.startsWith("[")) return null;
  // `URL` already drops the scheme's default port (80, 443).
  const key = u.port ? `${host}:${u.port}` : host;
  return key.length <= SITE_KEY_MAX && SITE_KEY_RE.test(key) ? key : null;
}

/** The same rule inside a page, on `location` (keep in step with `siteKey`; a test runs both on the same URLs). */
const PAGE_KEY_JS = `(function(l){if(l.protocol!=='http:'&&l.protocol!=='https:')return null;var h=String(l.hostname||'').toLowerCase().replace(/\\.$/,'');if(!h||h.charAt(0)==='[')return null;return l.port?h+':'+l.port:h;})(location)`;

/** Only `auto:` regions belong to a site (a page's own `data-mini-region` names are not trusted to mean anything). */
export function siteOverrides(o: unknown): Overrides {
  const clean = sanitizeOverrides(o);
  for (const id of Object.keys(clean)) {
    if (!isAutoRegion(id)) delete clean[id];
    else if (clean[id]!.hidden && isPageRoot(id)) { const { hidden: _h, ...rest } = clean[id]!; if (Object.keys(rest).length) clean[id] = rest; else delete clean[id]; }
  }
  return clean;
}
/** `auto:html` / `auto:body`: a convenience against blanking a whole site by mistake, not a security property (`auto:html>body` is another id for the same element). */
export const isPageRoot = (id: string) => /^auto:\s*(html|body)\s*$/i.test(id);

/** Validated per-site overrides, honouring Original (`enabled`) and the workspace rule. */
export type SiteMap = Record<string, Overrides>;

/**
 * What the shell tells the Browser (`layoutEdit.sites`, proposed in PHASE3.md): `{sites}`, optionally with the store's `enabled`
 * and `workspaces` so the Browser applies the workspace rule itself. Every value goes through `parseStore`; anything unusable is
 * no edits at all.
 */
export function parseSitesMessage(d: unknown, workspaceId: string | null | undefined): SiteMap {
  if (!d || typeof d !== "object") return {};
  const m = d as Record<string, unknown>;
  const store = parseStore({ v: 1, enabled: m.enabled, workspaces: m.workspaces ?? "all", shell: {}, apps: {}, sites: m.sites });
  if (!appliesTo(store, workspaceId)) return {};
  const out: SiteMap = {};
  for (const [k, o] of Object.entries(store.sites)) {
    if (siteKey(`https://${k}/`) !== k) continue; // keys the Browser would never make (upper case, trailing dot)
    const clean = siteOverrides(o);
    if (Object.keys(clean).length) out[k] = clean;
  }
  return out;
}

/** The overrides a page at `url` gets. */
export function overridesForUrl(sites: SiteMap, url: string | null | undefined): Overrides {
  const k = siteKey(url);
  return k ? sites[k] ?? {} : {};
}

/** The stylesheet a page at `url` gets ("" = none). Built only from validated model values (`overridesCss`). */
export function cssForUrl(sites: SiteMap, url: string | null | undefined): string {
  const o = overridesForUrl(sites, url);
  return Object.keys(o).length ? overridesCss(o, "html") : "";
}

/** Which tabs carry a person's layout: ordinary ones. Private tabs carry no personalisation; agent tabs see the page as it is. */
export const tabGetsLayout = (t: { private: boolean; agent: boolean } | undefined): boolean => !!t && !t.private && !t.agent;

// ---------------------------------------------------------------------------------------------------- page scripts

/** A value as a JavaScript literal (JSON, with the two line separators JSON allows and JavaScript once did not escaped). */
export const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export interface ApplyReply { key: string | null; applied: boolean; via?: "style" | "adopted" }

/**
 * Put `css` in the page as `<style id="mini-layout-edit">` (or remove it when `css` is ""), only when the document that runs the
 * script is still at `key`: a navigation that raced the call leaves the new page untouched. Answers which key it found.
 */
export function applyScript(key: string, css: string): string {
  // A page whose CSP refuses inline styles (`style-src` without 'unsafe-inline') leaves a `<style>` without rules; such a page
  // gets a constructed sheet in `adoptedStyleSheets` instead, which CSP does not govern. Either way there is one sheet of ours.
  return `(function(){var K=${lit(key)},C=${lit(css)},k=${PAGE_KEY_JS},M='__miniLayoutEdit';
if(k!==K)return {key:k,applied:false};
var d=document,el=d.getElementById(${lit(SITE_STYLE_ID)});if(el&&el.localName!=='style')el=null;
var A=d.adoptedStyleSheets,mine=null,i;if(A)for(i=0;i<A.length;i++)if(A[i][M])mine=A[i];
function unadopt(){if(mine){d.adoptedStyleSheets=Array.prototype.filter.call(d.adoptedStyleSheets,function(s){return s!==mine;});}}
if(!C){if(el)el.remove();unadopt();return {key:k,applied:false};}
if(mine){if(el)el.remove();try{mine.replaceSync(C);}catch(e){return {key:k,applied:false};}return {key:k,applied:true,via:'adopted'};}
if(!el){el=d.createElement('style');el.id=${lit(SITE_STYLE_ID)};(d.head||d.documentElement).appendChild(el);}
if(el.textContent!==C)el.textContent=C;
var ok=false;try{ok=!!(el.sheet&&el.sheet.cssRules.length);}catch(e){}
if(ok){unadopt();return {key:k,applied:true,via:'style'};}
if(!A||typeof CSSStyleSheet!=='function')return {key:k,applied:false};
el.remove();try{if(!mine){mine=new CSSStyleSheet();mine[M]=true;d.adoptedStyleSheets=Array.prototype.concat.call([],Array.prototype.slice.call(A),[mine]);}mine.replaceSync(C);}catch(e){return {key:k,applied:false};}
return {key:k,applied:true,via:'adopted'};})()`;
}

export function parseApplyReply(v: unknown): ApplyReply | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!(o.key === null || typeof o.key === "string") || typeof o.applied !== "boolean") return null;
  return { key: o.key as string | null, applied: o.applied, ...(o.via === "style" || o.via === "adopted" ? { via: o.via } : {}) };
}

// ---- edit relay (the page runs the SDK's edit runtime, sdk/js/src/layoutEditIife.ts)

/** The slot name of one relay session in the page's window. The nonce is not a secret from the page (see PHASE3.md, Security). */
export const slotName = (nonce: string) => `__miniLayoutEdit_${nonce}`;
export const isNonce = (n: string) => /^[A-Za-z0-9]{16,64}$/.test(n);
/** Most messages one drain brings back; more wait for the next. */
export const DRAIN_MAX = 64;
const QUEUE_MAX = 256;

/**
 * Start the edit runtime in the page: run the runtime's IIFE (which sets `globalThis.miniLayoutEdit`), make one runtime whose
 * `send` fills a queue, and park `{h: handle, d: drain, x: destroy}` under the session's slot. Idempotent per document.
 */
export function bootScript(nonce: string, key: string, runtimeSource: string): string {
  if (!isNonce(nonce)) throw new Error("bad nonce");
  return `(function(){var K=${lit(key)},S=${lit(slotName(nonce))},k=${PAGE_KEY_JS};
if(k!==K)return {key:k,ok:false};
if(window[S])return {key:k,ok:true,again:true};
${runtimeSource}
;var api=globalThis.miniLayoutEdit;try{delete globalThis.miniLayoutEdit;}catch(e){}if(!api||typeof api.createLayoutEditRuntime!=='function')return {key:k,ok:false};
var q=[];var rt=api.createLayoutEditRuntime({doc:document,owner:K,send:function(m){if(q.length<${QUEUE_MAX})q.push(JSON.parse(JSON.stringify(m)));}});
Object.defineProperty(window,S,{configurable:true,enumerable:false,value:{
h:function(m){rt.handle(m);},
d:function(){var o=q.splice(0,${DRAIN_MAX});return o;},
x:function(){try{rt.destroy();}finally{delete window[S];}}}});
return {key:k,ok:true};})()`;
}

/** Hand the page runtime one message and bring back what it queued. */
export function handleScript(nonce: string, msg: unknown): string {
  if (!isNonce(nonce)) throw new Error("bad nonce");
  return `(function(){var S=window[${lit(slotName(nonce))}],k=${PAGE_KEY_JS};if(!S)return {key:k,gone:true,msgs:[]};S.h(${lit(msg)});return {key:k,msgs:S.d()};})()`;
}
export function drainScript(nonce: string): string {
  if (!isNonce(nonce)) throw new Error("bad nonce");
  return `(function(){var S=window[${lit(slotName(nonce))}],k=${PAGE_KEY_JS};if(!S)return {key:k,gone:true,msgs:[]};return {key:k,msgs:S.d()};})()`;
}
export function stopScript(nonce: string): string {
  if (!isNonce(nonce)) throw new Error("bad nonce");
  return `(function(){var S=window[${lit(slotName(nonce))}];if(S)S.x();return true;})()`;
}

export interface PageReply { key: string | null; gone: boolean; msgs: unknown[] }
export function parsePageReply(v: unknown): PageReply | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!(o.key === null || typeof o.key === "string")) return null;
  const msgs = Array.isArray(o.msgs) ? o.msgs.slice(0, DRAIN_MAX) : [];
  return { key: o.key as string | null, gone: o.gone === true, msgs };
}

// ---- what a page may say (mirrors the shell's parseLayoutEditMessage; a page gets no more than an app)

const PATCH_KEYS = ["padding", "margin", "gap", "border", "radius", "width", "height", "bold", "order", "hidden"] as const;
const LABEL_MAX = 120;
const PATH_MAX = 24;
const BOX_MAX = 100_000;
export const CHANGES_MAX = 64;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const clampNum = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
const shortStr = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);

export function parsePatch(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (!keys.length || keys.length > PATCH_KEYS.length) return null;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (!(PATCH_KEYS as readonly string[]).includes(k)) return null;
    const raw = v[k];
    if (raw === null || raw === undefined || (k === "hidden" && raw === false)) { out[k] = null; continue; }
    if ((k === "padding" || k === "margin") && (!isObj(raw) || Object.keys(raw).some((s) => !["t", "r", "b", "l"].includes(s)))) return null;
    const clean = sanitizeOverride({ [k]: raw }) as Record<string, unknown> | null;
    if (!clean || !(k in clean)) return null;
    out[k] = clean[k];
  }
  return out;
}
const sidesOf = (v: unknown, min: number, max: number): Sides | null => {
  if (!isObj(v)) return null;
  const o: Partial<Sides> = {};
  for (const k of ["t", "r", "b", "l"] as const) { const n = clampNum(v[k], min, max); if (n === undefined) return null; o[k] = n; }
  return o as Sides;
};
export function parseRegion(v: unknown): RegionInfo | null {
  if (!isObj(v) || typeof v.id !== "string" || !isAutoRegion(v.id)) return null;
  const label = shortStr(v.label, LABEL_MAX);
  if (label === undefined) return null;
  if (!Array.isArray(v.path) || v.path.length > PATH_MAX || v.path.some((p) => typeof p !== "string" || p.length > LABEL_MAX)) return null;
  const b = v.box;
  if (!isObj(b)) return null;
  const x = clampNum(b.x, -BOX_MAX, BOX_MAX), y = clampNum(b.y, -BOX_MAX, BOX_MAX), w = clampNum(b.w, 0, BOX_MAX), h = clampNum(b.h, 0, BOX_MAX);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return null;
  const padding = sidesOf(v.padding, LIMITS.space.min, LIMITS.space.max * 10), margin = sidesOf(v.margin, LIMITS.margin.min * 10, LIMITS.margin.max * 10);
  const gap = clampNum(v.gap, 0, LIMITS.gap.max * 10), border = clampNum(v.border, 0, LIMITS.border.max * 10), radius = clampNum(v.radius, 0, LIMITS.radius.max * 10);
  if (!padding || !margin || gap === undefined || border === undefined || radius === undefined) return null;
  if (typeof v.bold !== "boolean" || typeof v.reorderable !== "boolean" || typeof v.auto !== "boolean") return null;
  if ((v.gapable !== undefined && typeof v.gapable !== "boolean") || (v.hideable !== undefined && typeof v.hideable !== "boolean")) return null;
  return {
    // `owner` is never the page's word: the relay names the site.
    id: v.id, label, owner: "", path: v.path as string[], box: { x, y, w, h }, padding, margin, gap, border, radius, bold: v.bold, reorderable: v.reorderable, auto: true,
    ...(typeof v.gapable === "boolean" ? { gapable: v.gapable } : {}), ...(typeof v.hideable === "boolean" ? { hideable: v.hideable } : {}),
  };
}

/**
 * Keys a page may forward while editing: Escape only. The shell's other keys act on state the page does not own (undo/redo the
 * whole draft, Delete hides whatever is selected, even a shell region; Enter confirms a scope; Mod+Shift+E starts edit mode; Mod+Shift+L
 * toggles the Look panel, which a page may not do either), and a page can forge any key (PHASE3.md, Security). The toolbar's buttons still do all of them.
 */
export const PAGE_KEYS: readonly string[] = LAYOUT_EDIT_KEYS.filter((k) => k === "Escape");

/** One message from the page runtime, validated hard: any doubt drops it. `site` becomes the region's `owner`. */
export function parsePageMessage(d: unknown, site: string): LayoutEditFromApp | null {
  if (!isObj(d) || typeof d.type !== "string") return null;
  switch (d.type) {
    case "layoutEdit.selected": {
      if (d.region === null) return { type: "layoutEdit.selected", region: null };
      const region = parseRegion(d.region);
      return region ? { type: "layoutEdit.selected", region: { ...region, owner: site } } : null;
    }
    case "layoutEdit.change": {
      if (typeof d.id !== "string" || !isAutoRegion(d.id)) return null;
      const patch = parsePatch(d.patch);
      if (patch?.hidden === true && isPageRoot(d.id)) return null;
      return patch ? { type: "layoutEdit.change", id: d.id, patch } : null;
    }
    case "layoutEdit.changes": {
      if (!Array.isArray(d.changes) || !d.changes.length || d.changes.length > CHANGES_MAX) return null;
      const changes: { id: string; patch: Record<string, unknown> }[] = [];
      for (const c of d.changes) {
        if (!isObj(c) || typeof c.id !== "string" || !isAutoRegion(c.id)) return null;
        const patch = parsePatch(c.patch);
        if (!patch || (patch.hidden === true && isPageRoot(c.id))) return null;
        changes.push({ id: c.id, patch });
      }
      return { type: "layoutEdit.changes", changes };
    }
    case "layoutEdit.regions": {
      const n = clampNum(d.count, 0, 1_000_000);
      return n === undefined ? null : { type: "layoutEdit.regions", count: Math.round(n) };
    }
    case "layoutEdit.key":
      return typeof d.combo === "string" && PAGE_KEYS.includes(d.combo) ? { type: "layoutEdit.key", combo: d.combo as (typeof LAYOUT_EDIT_KEYS)[number] } : null;
    default:
      // `layoutEdit.ready` included: the relay says ready itself, once the runtime is up.
      return null;
  }
}
