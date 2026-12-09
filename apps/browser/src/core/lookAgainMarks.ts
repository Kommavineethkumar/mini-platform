// Look again (Labs), marks in the page: the pure part. With the diff open, or from the chip, the changed passages are marked in the
// page itself so the person sees where a change is, and can step through them (src/lookAgainMarks.ts holds the state, the UI is in
// ui/LookAgain.tsx).
//
// Only text that is on the page now goes into it: added paragraphs and the new text of paragraphs whose figure changed. Removed
// text is never sent to the page (it is no longer there to mark, and it is what Mini kept, not what the page shows). The script is
// evaluated in the page through the Browser's usual page-script path (pages.ts `evalIn`, the same one find-in-page counting and the
// Reader use), so nothing leaves the device. It draws with the CSS Custom Highlight API where the engine has it (no change to the
// page's DOM, nothing a click can land on), else with boxes that ignore the pointer. A navigation drops the document and every mark
// with it; the Browser also clears them on Escape, on "Clear marks" and when the tab's address changes without a load.

import type { DiffEntry } from "./lookAgain";

/** Most passages marked at once (the panel lists the same number). */
export const MAX_MARKS = 40;
/** Longest passage sent to the page; a longer one is found by its start and end. */
export const MAX_PASSAGE_CHARS = 4000;

/** A passage to mark: which diff entry it is and the text that should be on the page now. */
export interface MarkPassage { entry: number; kind: "added" | "changed"; text: string }

/** The passages of a diff that can be marked, in reading order: added and changed paragraphs, never removed ones. */
export function markablePassages(entries: readonly DiffEntry[], max = MAX_MARKS): MarkPassage[] {
  const out: MarkPassage[] = [];
  entries.forEach((e, entry) => {
    if (out.length >= max || e.kind === "removed") return;
    const text = e.text.replace(/\s+/g, " ").trim();
    if (text) out.push({ entry, kind: e.kind, text: text.length > MAX_PASSAGE_CHARS ? text.slice(0, MAX_PASSAGE_CHARS) : text });
  });
  return out;
}

/** One step from `i` among `n` marks, wrapping round at either end. */
export function stepIndex(i: number, d: number, n: number): number {
  if (n <= 0) return 0;
  return (((i + d) % n) + n) % n;
}

/** A short form of a passage for the screen reader line: whitespace folded, cut on a word. */
export function passageGist(text: string, max = 120): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.:;-]+$/, "")}…`;
}

/** What a screen reader hears on each step: "Change 2 of 4, added: …". */
export function stepLine(p: MarkPassage, i: number, n: number): string {
  return `Change ${i + 1} of ${n}, ${p.kind === "added" ? "added" : "changed"}: ${passageGist(p.text)}`;
}

/** What the page script answered. */
export interface MarksResult {
  /** For each passage sent, whether it was found on the page. */
  found: boolean[];
  /** How many marks were drawn (the found passages). */
  count: number;
  /** The mark that is current, among the drawn ones. */
  index: number;
  /** How they were drawn. */
  how: "highlight" | "boxes" | "none";
}

/** Read the page script's answer; anything else (an engine that cannot run scripts, a page that threw) is null. */
export function readMarksResult(raw: unknown, sent: number): MarksResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.ok !== true || !Array.isArray(r.found) || r.found.length !== sent) return null;
  const found = r.found.map((f) => f === true);
  const count = found.filter(Boolean).length;
  const index = typeof r.index === "number" && Number.isInteger(r.index) && r.index >= 0 && r.index < count ? r.index : 0;
  const how = r.how === "highlight" || r.how === "boxes" ? r.how : "none";
  return { found, count, index, how };
}

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029").replace(/</g, "\\u003c");

/** The highlight names and the attribute on anything the fallback adds; the page's own CSS cannot reach them by accident. */
export const MARK_NAME = "mini-look-again";
export const MARK_ATTR = "data-mini-look-again";

// Drawn inside web pages, so no Mini token exists there: a find-in-page yellow, stronger with an underline for the current mark.
// style-ok: colours drawn inside third-party pages, where Mini's tokens do not exist
const PAGE_CSS = `::highlight(${MARK_NAME}){background-color:rgba(255,212,0,.38);color:inherit}::highlight(${MARK_NAME}-current){background-color:rgba(255,166,0,.72);color:inherit;text-decoration:underline 2px rgba(150,80,0,.9)}`;
// style-ok: colours drawn inside third-party pages, where Mini's tokens do not exist
const BOX_ALL = "rgba(255,212,0,.38)", BOX_CUR = "rgba(255,166,0,.72)";

/**
 * The script that marks `passages` on the page and makes the `index`-th found one current (scrolled into view), or, with
 * `passages` null, removes every mark. Every run starts by removing what an earlier run drew, so it is safe to run again on each
 * step, also after the page changed under it. Passages are matched with whitespace, soft hyphens and case set aside, searching
 * on from the previous match so a repeated sentence is marked where it comes next; a long passage that is not found whole is found
 * by its first and last 40 characters. Answers `{ok, found, count, index, how}`.
 */
export function marksScript(passages: readonly string[] | null, index = 0): string {
  return `(function(){
var NAME=${lit(MARK_NAME)},CUR=NAME+'-current',ATTR=${lit(MARK_ATTR)},K='__miniLookAgainSheet';
var P=${lit(passages)},I=${Math.max(0, Math.floor(index)) || 0};
function clear(){
try{if(window.CSS&&CSS.highlights){CSS.highlights.delete(NAME);CSS.highlights.delete(CUR);}}catch(e){}
var o=document.querySelectorAll('['+ATTR+']');for(var i=0;i<o.length;i++){if(o[i].getAttribute(ATTR)!=='style'||!P)o[i].remove();}
if(!P){var s=document[K];if(s){try{if(s.nodeType){s.remove();}else{document.adoptedStyleSheets=document.adoptedStyleSheets.filter(function(x){return x!==s;});}}catch(e){}try{delete document[K];}catch(e){document[K]=null;}}}
if(window[K+'Resize']){window.removeEventListener('resize',window[K+'Resize']);window[K+'Resize']=null;}
}
clear();
if(!P)return {ok:true,found:[],count:0,index:0,how:'none'};
var root=document.body;if(!root)return {ok:true,found:P.map(function(){return false;}),count:0,index:0,how:'none'};
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,TEXTAREA:1,SELECT:1,OPTION:1,IFRAME:1,svg:1,SVG:1};
var IGN=/[\\s\\u00ad\\u200b-\\u200d\\u2060\\ufeff]/;
var nodes=[],fn=[],fo=[],flat=[],LIMIT=2000000;
var w=document.createTreeWalker(root,4,null);var n;
while((n=w.nextNode())&&flat.length<LIMIT){
var p=n.parentElement,skip=false;while(p&&p!==root){if(SKIP[p.tagName]||p.hasAttribute(ATTR)){skip=true;break;}p=p.parentElement;}
if(skip)continue;var t=n.nodeValue||'';if(!t)continue;var ni=nodes.length;nodes.push(n);
for(var j=0;j<t.length;j++){var c=t.charAt(j);if(IGN.test(c))continue;var l=c.toLowerCase();for(var k=0;k<l.length;k++){flat.push(l.charAt(k));fn.push(ni);fo.push(j);}}
}
var hay=flat.join('');
function norm(s){var o='';for(var j=0;j<s.length;j++){var c=s.charAt(j);if(!IGN.test(c))o+=c.toLowerCase();}return o;}
function find(q,from){
if(!q)return null;var s=hay.indexOf(q,from);if(s>=0)return [s,s+q.length];
if(q.length>100){var a=q.slice(0,40),b=q.slice(-40);s=hay.indexOf(a,from);if(s<0)return null;
var e=hay.indexOf(b,s+a.length);if(e>=0&&e+b.length-s<=q.length*2)return [s,e+b.length];return [s,s+a.length];}
return null;}
var found=[],ranges=[],from=0;
for(var i=0;i<P.length;i++){var q=norm(P[i]);var m=find(q,from)||find(q,0);
if(!m){found.push(false);continue;}
try{var r=document.createRange();r.setStart(nodes[fn[m[0]]],fo[m[0]]);var en=nodes[fn[m[1]-1]],eo=fo[m[1]-1]+1;r.setEnd(en,Math.min(eo,(en.nodeValue||'').length));ranges.push(r);found.push(true);from=m[1];}
catch(e){found.push(false);}
}
if(!ranges.length)return {ok:true,found:found,count:0,index:0,how:'none'};
if(I>=ranges.length)I=0;
var how='boxes';
if(window.CSS&&CSS.highlights&&typeof Highlight==='function'){
try{
if(!document[K]){var sh=null;try{sh=new CSSStyleSheet();sh.replaceSync(${lit(PAGE_CSS)});document.adoptedStyleSheets=document.adoptedStyleSheets.concat([sh]);}
catch(e){sh=document.createElement('style');sh.setAttribute(ATTR,'style');sh.textContent=${lit(PAGE_CSS)};(document.head||document.documentElement).appendChild(sh);}
document[K]=sh;}
var all=new Highlight();for(var i=0;i<ranges.length;i++){if(i!==I)all.add(ranges[i]);}
var cur=new Highlight();cur.add(ranges[I]);
CSS.highlights.set(NAME,all);CSS.highlights.set(CUR,cur);how='highlight';
}catch(e){how='boxes';}
}
if(how==='boxes'){
var draw=function(){
var o=document.querySelectorAll('['+ATTR+'="layer"]');for(var i=0;i<o.length;i++)o[i].remove();
var layer=document.createElement('div');layer.setAttribute(ATTR,'layer');layer.setAttribute('aria-hidden','true');
layer.style.cssText='position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483646';
var sx=window.scrollX||0,sy=window.scrollY||0,made=0;
for(var i=0;i<ranges.length&&made<400;i++){var rs=[];try{rs=ranges[i].getClientRects();}catch(e){}
for(var j=0;j<rs.length&&made<400;j++){var b=rs[j];if(!b.width&&!b.height)continue;var d=document.createElement('div');
d.style.cssText='position:absolute;pointer-events:none;left:'+(b.left+sx)+'px;top:'+(b.top+sy)+'px;width:'+b.width+'px;height:'+b.height+'px;background:'+(i===I?${lit(BOX_CUR)}:${lit(BOX_ALL)});
layer.appendChild(d);made++;}}
(document.body||document.documentElement).appendChild(layer);};
draw();window[K+'Resize']=draw;window.addEventListener('resize',draw);
}
try{var rr=ranges[I].getBoundingClientRect();var vh=window.innerHeight||0;
if(rr.top<0||rr.bottom>vh){var el=ranges[I].startContainer.parentElement;
var still=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if(el&&el.scrollIntoView)el.scrollIntoView({block:rr.height>vh*0.6?'start':'center',inline:'nearest',behavior:still?'auto':'smooth'});}}catch(e){}
return {ok:true,found:found,count:ranges.length,index:I,how:how};
})()`;
}

/** The script that removes every mark (and the style it added) from the page. */
export const clearMarksScript = marksScript(null);
