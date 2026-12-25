// The pages of a site, for laying them out (rows.ts `siteRows`). The site is opened once, beside the window, in a private page signed in to
// nothing that can reach nothing on the person's own network, and read there: the links on its first page, and its own list of pages
// (sitemap.xml) when it has one. Only on the person's press, and only addresses and link names come back. No agent sees them.
import type { Link } from "../linkCards";
import { goneWords } from "./live";
import type { PageOps } from "./ops";

const OPEN_MS = 20_000, READ_MS = 12_000, EACH_MS = 150;
const MOST = 1500;

/** Reads the page it runs in. It asks that same site for its list of pages, and follows a list of lists three deep in all. */
export const SITE_SCRIPT = `(function(){
var w=window,d=document,K="__miniSiteMap";
if(w[K])return w[K].done?{done:true,title:w[K].title,links:w[K].links,map:w[K].map}:{done:false};
if(!d.body||d.readyState==="loading")return null;
var s={done:false,title:String(d.title||"").slice(0,200),links:[],map:[]};
try{Object.defineProperty(w,K,{value:s,enumerable:false})}catch(e){w[K]=s}
var host=location.host.replace(/^www\\./,""),seen={};
var add=function(to,href,text){try{var u=new URL(href,location.href);if(!/^https?:$/.test(u.protocol)||u.host.replace(/^www\\./,"")!==host)return;u.hash="";u.search="";if(/\\.(png|jpe?g|gif|svg|webp|pdf|zip|xml|css|js|ico|mp4|dmg|exe)$/i.test(u.pathname)||seen[u.href]||to.length>=${MOST})return;seen[u.href]=1;to.push([u.href.slice(0,2048),String(text||"").replace(/\\s+/g," ").trim().slice(0,120)])}catch(e){}};
Array.prototype.forEach.call(d.querySelectorAll("a[href]"),function(a){add(s.links,a.getAttribute("href"),a.innerText||a.getAttribute("aria-label"))});
var left=4,read=function(url){if(left--<=0)return Promise.resolve();return fetch(url,{credentials:"omit"}).then(function(r){return r.ok?r.text():""}).then(function(t){if(!t||t.length>8000000)return;var x=new DOMParser().parseFromString(t,"text/xml"),more=[];Array.prototype.forEach.call(x.querySelectorAll("sitemap > loc"),function(l){more.push(l.textContent.trim())});Array.prototype.forEach.call(x.querySelectorAll("url > loc"),function(l){add(s.map,l.textContent.trim(),"")});return more.slice(0,3).reduce(function(p,m){return p.then(function(){try{return new URL(m).host.replace(/^www\\./,"")===host?read(m):0}catch(e){}})},Promise.resolve())}).catch(function(){})};
read("/sitemap.xml").then(function(){s.done=true},function(){s.done=true});
return {done:false}})()`;

const pairs = (v: unknown): Link[] => (Array.isArray(v) ? v.slice(0, MOST).flatMap((p) => (Array.isArray(p) && typeof p[0] === "string" && /^https?:\/\//.test(p[0]) ? [{ url: p[0], ...(typeof p[1] === "string" && p[1] ? { title: p[1] } : {}) }] : [])) : []);
/** What the page answered, read strictly. */
export function readSite(v: unknown): { title: string; pages: Link[] } | null {
  const o = v as { done?: unknown; title?: unknown; links?: unknown; map?: unknown } | null;
  return o && typeof o === "object" && o.done === true ? { title: typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim().slice(0, 120) : "", pages: [...pairs(o.links), ...pairs(o.map)] } : null;
}

/** An address as a person writes it: "docs.example.com", with or without its scheme. Null for anything that is not a site. */
export function siteUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.length > 2048) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]+:\d+(\/|$)/.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || !(u.hostname.includes(".") || u.hostname === "localhost") || u.username || u.password) return null;
    u.hash = "";
    return u.href;
  } catch { return null; }
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Opens the site and reads it. Rejects with words for the person. */
export async function readSiteAt(ops: PageOps, url: string, gone: () => boolean = () => false): Promise<{ title: string; pages: Link[] }> {
  let failed = "", id = "";
  const off = ops.on((e) => { if (e.id === id && e.event === "loadError") failed = goneWords(e.error); });
  try {
    ({ id } = await ops.create({ url, bounds: { x: -3400, y: 0, w: 1280, h: 800 }, visible: true, private: true, stayOut: { ownNetwork: true } }));
    const began = Date.now();
    let started = 0;
    for (;;) {
      await wait(EACH_MS);
      if (gone()) throw new Error("");
      if (failed) throw new Error(failed);
      const v = await ops.eval(id, SITE_SCRIPT).catch(() => null), got = readSite(v);
      if (got) return got;
      if (v && !started) started = Date.now();
      if (started ? Date.now() - started > READ_MS : Date.now() - began > OPEN_MS) throw new Error("This site is taking too long to answer.");
    }
  } finally { off(); if (id) void ops.call("close", { id }).catch(() => {}); }
}
