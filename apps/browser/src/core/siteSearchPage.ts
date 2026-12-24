// "Add this site's search": what the page in front says about searching its site, read as data and checked. Two things count: an
// OpenSearch description the page links to, and a search form that sends its words in the address (GET). Only addresses on the page's own
// site are taken, whatever the page says, and nothing the page wrote is shown except as text in a form the person checks and saves.
import { registrableDomain } from "./prompts";
import { SITE_LIMITS, isSearchKey, siteName, siteTemplate, templateFromResults } from "./siteSearch";
import { displayHost, parseUrl } from "./url";

const LIMITS = { forms: 20, fields: 30, value: 200, description: 64_000, ms: 4000 } as const;

/** Reads the page and answers plain data: its names, the descriptions it links to, and its forms with one box for words. */
export const siteSearchScript = () => `(function(){
var cut=function(s){return String(s==null?'':s).slice(0,${LIMITS.value});};
var meta=function(q){var m=document.querySelector(q);return m?cut(m.getAttribute('content')):'';};
var full=function(s){try{return new URL(s,document.baseURI).href;}catch(e){return '';}};
var open=[],forms=[],links=document.querySelectorAll('link[rel~="search" i][href]');
for(var i=0;i<links.length&&open.length<3;i++)if(/opensearchdescription/i.test(links[i].getAttribute('type')||''))open.push(full(links[i].getAttribute('href')));
var all=document.forms;
for(var f=0;f<all.length&&forms.length<${LIMITS.forms};f++){
  var form=all[f],method=(form.getAttribute('method')||'get').toLowerCase();
  if(method!=='get')continue;
  var box=null,many=false,extra=[],parts=form.querySelectorAll('input[name],select[name],textarea[name]');
  for(var p=0;p<parts.length&&p<${LIMITS.fields};p++){
    var el=parts[p],tag=el.tagName,type=(el.getAttribute('type')||'text').toLowerCase(),name=el.getAttribute('name');
    if(!name||el.disabled)continue;
    if(tag==='TEXTAREA'||(tag==='INPUT'&&(type==='text'||type==='search'))){if(box&&type!=='search'){many=box.type!=='search';continue;}box={name:cut(name),type:type};continue;}
    if(tag==='SELECT'){extra.push([cut(name),cut(el.value)]);continue;}
    if(type==='hidden'||((type==='checkbox'||type==='radio')&&el.checked))extra.push([cut(name),cut(el.getAttribute('value'))]);
  }
  if(!box||many)continue;
  forms.push({action:full(form.getAttribute('action')||location.href),box:box.name,type:box.type,role:!!form.closest('[role="search"],search'),extra:extra});
}
return {url:location.href,name:meta('meta[property="og:site_name"]')||meta('meta[name="application-name"]'),open:open,forms:forms};
})()`;

/**
 * Fetch one description from the page's own address. An engine answers a script at once, so the text waits in the document under `key`
 * for `takeDescriptionScript`. No cookies are sent, and a redirect to another site is refused by the browser's same-origin rule.
 */
export const fetchDescriptionScript = (key: string, url: string) => `(function(){
var key=${JSON.stringify(key)},stop=new AbortController();window[key]='pending';
setTimeout(function(){stop.abort();},${LIMITS.ms - 500});setTimeout(function(){delete window[key];},${LIMITS.ms * 2});
fetch(${JSON.stringify(url)},{signal:stop.signal,credentials:'omit',mode:'same-origin',referrerPolicy:'no-referrer'}).then(function(r){
  if(!r.ok||Number(r.headers.get('Content-Length'))>${LIMITS.description})throw 0;return r.text();
}).then(function(t){if(window[key]==='pending')window[key]=t.length>${LIMITS.description}?null:t;},function(){if(window[key]==='pending')window[key]=null;});
return true;})()`;
export const takeDescriptionScript = (key: string) => `(function(){var k=${JSON.stringify(key)},v=window[k];if(v==='pending')return {wait:true};delete window[k];return {text:typeof v==='string'?v:null};})()`;
export const DESCRIPTION_WAIT_MS = LIMITS.ms;

export interface PageSearchFacts { url: string; name: string; open: string[]; forms: { action: string; box: string; type: string; role: boolean; extra: [string, string][] }[] }

const str = (v: unknown, max = 2048): string => (typeof v === "string" ? v.slice(0, max) : "");
/** The script's answer, checked: a page can answer anything. */
export function readPageFacts(raw: unknown): PageSearchFacts | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>, url = str(r.url);
  if (!parseUrl(url)) return null;
  const forms = (Array.isArray(r.forms) ? r.forms : []).slice(0, LIMITS.forms).flatMap((x): PageSearchFacts["forms"] => {
    if (!x || typeof x !== "object") return [];
    const f = x as Record<string, unknown>, box = str(f.box, LIMITS.value);
    if (!box) return [];
    const extra = (Array.isArray(f.extra) ? f.extra : []).slice(0, LIMITS.fields).flatMap((e): [string, string][] => (Array.isArray(e) && str(e[0]) ? [[str(e[0], LIMITS.value), str(e[1], LIMITS.value)]] : []));
    return [{ action: str(f.action), box, type: str(f.type, 20), role: f.role === true, extra }];
  });
  // A description is read from the page's own origin only: that is all the page itself could read.
  const origin = originOf(url);
  const open = (Array.isArray(r.open) ? r.open : []).slice(0, 3).map((u) => str(u)).filter((u) => originOf(u) === origin);
  return { url, name: siteName(r.name), open, forms };
}
const originOf = (u: string): string => { const p = parseUrl(u); return p && /^https?:$/.test(p.protocol) ? `${p.protocol}//${p.host}` : ""; };

/** The page's own host, or one directly above or below it ("search.shop.example" for "www.shop.example"). Two neighbours under one name may be two people's. */
const sameSite = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((h) => h.replace(/^www\./, "").replace(/:\d+$/, "")) as [string, string];
  return x === y || (registrableDomain(x) === registrableDomain(y) && (x.endsWith(`.${y}`) || y.endsWith(`.${x}`)));
};
/** A search address that stays on the page's own site, or null. On a secure page the address is made secure too. */
export function sameSiteTemplate(template: string | null, page: string): string | null {
  const from = parseUrl(page);
  if (!template || !from) return null;
  const t = siteTemplate(from.protocol === "https:" ? template.replace(/^http:/i, "https:") : template), to = t ? parseUrl(t) : null;
  return t && to && sameSite(to.host, from.host) ? t : null;
}

/** The search address of a form, or null when it does not look like a search. */
export function templateFromForm(f: PageSearchFacts["forms"][number], page: string): string | null {
  const u = parseUrl(f.action);
  if (!u || !(f.type === "search" || f.role || isSearchKey(f.box, u.pathname))) return null;
  // What the form sends beside the words (a category, a language) stays, unless it is long or is about this visit: templateFromResults
  // decides which, the same as for a results page the person was on.
  const base = `${u.protocol}//${u.host}${u.pathname}`, extra = f.extra.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  const kept = templateFromResults(`${base}?${["q=words", ...extra.filter((e) => !/^q=/i.test(e))].join("&")}`);
  return sameSiteTemplate(kept?.replace("?q=%s", () => `?${encodeURIComponent(f.box)}=%s`) ?? null, page);
}

/** The search address in an OpenSearch description. Its text is parsed as XML and only two of its elements are looked at. */
export function readDescription(xml: string, page: string): { name: string; template: string } | null {
  if (xml.length > LIMITS.description || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  let doc: Document;
  try { doc = new DOMParser().parseFromString(xml, "text/xml"); } catch { return null; }
  const all = Array.from(doc.getElementsByTagName("*")), named = (n: string) => all.filter((e) => (e.localName || e.tagName).toLowerCase().replace(/^.*:/, "") === n);
  for (const e of named("url").slice(0, 10)) {
    const type = (e.getAttribute("type") ?? "").toLowerCase(), method = (e.getAttribute("method") ?? "get").toLowerCase(), rel = (e.getAttribute("rel") ?? "results").toLowerCase();
    if (!/^(?:text\/html|application\/xhtml\+xml)$/.test(type) || method !== "get" || !rel.split(/\s+/).includes("results")) continue;
    const given = (e.getAttribute("template") ?? "").trim();
    if (given.includes("%s")) continue;
    const filled = given.replace("{searchTerms}", "%s").replace(/[^?&]*=\{[^{}]*\?\}&?/g, "").replace(/\{[^{}]*\?\}/g, "").replace(/\{(?:input|output)Encoding\}/g, "UTF-8").replace(/[?&]+$/, "");
    const template = /[{}]/.test(filled) ? null : sameSiteTemplate(filled, page);
    if (template) return { name: siteName(named("shortname")[0]?.textContent ?? ""), template };
  }
  return null;
}

/** What to offer for this page, best first: its description, its search form, then the results page it is itself. */
export function siteFromPage(facts: PageSearchFacts, description: { name: string; template: string } | null): { name: string; template: string } | null {
  const forms = [...facts.forms].sort((a, b) => Number(b.role) - Number(a.role));
  const template = description?.template ?? forms.map((f) => templateFromForm(f, facts.url)).find((t) => !!t) ?? templateFromResults(facts.url);
  return template ? { name: (facts.name || description?.name || siteName(displayHost(facts.url))).slice(0, SITE_LIMITS.name), template } : null;
}
