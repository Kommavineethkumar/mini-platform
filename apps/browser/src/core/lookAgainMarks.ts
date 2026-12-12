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

/**
 * Where stepping starts from marks kept quietly (none current): the first (`d` 1) or last (`d` -1) passage whose change is not
 * seen yet (`unseen(entry)`), else the first or last passage.
 */
export function unseenMarkIndex(passages: readonly MarkPassage[], unseen: (entry: number) => boolean, d: 1 | -1): number {
  const n = passages.length;
  if (!n) return 0;
  for (let k = 0; k < n; k++) { const i = d === 1 ? k : n - 1 - k; const p = passages[i]; if (p && unseen(p.entry)) return i; }
  return d === 1 ? 0 : n - 1;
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
 *
 * The page is walked as it is drawn, as the composed reading reads it (core/lookAgainCompose.ts): open shadow roots in place of
 * their hosts' children, slots by what is assigned to them, same-origin frames by their body. A passage that runs across a
 * shadow boundary is marked as one range per tree. Each document gets its own highlights (a frame has its own registry) and the
 * highlight style goes into every shadow root that holds a mark, since the page's own styles do not reach inside one; all of it
 * is listed so the next run, or clearing, takes it away again.
 *
 * `quiet` (marks kept from an earlier look, src/lookAgainMarks.ts): every passage is marked alike, none is current and the page is
 * not scrolled, so a page the person comes back to stays where it opens.
 *
 * `place` (a step to a removed paragraph, core/lookAgainGaps.ts): with `quiet`, the page is scrolled to where the removed text stood,
 * found by a paragraph that is on the page now (`text`; its end when `end`, else its start). Nothing is drawn for it, and the
 * removed text is never in the script. Answers `placed` too: whether that paragraph was found. This works with no passages at all
 * too (a page whose only changes are removals): nothing is drawn and the page is only scrolled.
 */
export function marksScript(passages: readonly string[] | null, index = 0, quiet = false, place: { text: string; end: boolean } | null = null): string {
  return `(function(){
var NAME=${lit(MARK_NAME)},CUR=NAME+'-current',ATTR=${lit(MARK_ATTR)},K='__miniLookAgainSheet';
var P=${lit(passages)},I=${Math.max(0, Math.floor(index)) || 0};
var Q=${quiet ? 1 : 0};
var G=${lit(place?.text ? { t: place.text, e: !!place.end } : null)};
function unsheet(t){var s=t[K];if(!s)return;try{if(s.nodeType){s.remove();}else{t.adoptedStyleSheets=t.adoptedStyleSheets.filter(function(x){return x!==s;});}}catch(e){}try{delete t[K];}catch(e){t[K]=null;}}
function winOf(d){return d===document?window:d.defaultView;}
function clearDoc(d){var w=winOf(d);
try{if(w&&w.CSS&&w.CSS.highlights){w.CSS.highlights.delete(NAME);w.CSS.highlights.delete(CUR);}}catch(e){}
try{var o=d.querySelectorAll('['+ATTR+']');for(var i=0;i<o.length;i++)o[i].remove();}catch(e){}
unsheet(d);var rs=d[K+'Roots']||[];for(var i=0;i<rs.length;i++)unsheet(rs[i]);try{delete d[K+'Roots'];}catch(e){d[K+'Roots']=null;}
if(w&&w[K+'Resize']){w.removeEventListener('resize',w[K+'Resize']);w[K+'Resize']=null;}
}
function clear(){var ds=[document].concat(window[K+'Docs']||[]);for(var i=0;i<ds.length;i++){try{clearDoc(ds[i]);}catch(e){}}try{delete window[K+'Docs'];}catch(e){window[K+'Docs']=null;}}
clear();
if(!P)return {ok:true,found:[],count:0,index:0,how:'none'};
var root=document.body;if(!root)return {ok:true,found:P.map(function(){return false;}),count:0,index:0,how:'none'};
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,TEXTAREA:1,SELECT:1,OPTION:1,svg:1,SVG:1};
var IGN=/[\\s\\u00ad\\u200b-\\u200d\\u2060\\ufeff]/;
var nodes=[],fn=[],fo=[],flat=[],LIMIT=2000000;
function add(n){var t=n.nodeValue||'';if(!t)return;var ni=nodes.length;nodes.push(n);
for(var j=0;j<t.length;j++){var c=t.charAt(j);if(IGN.test(c))continue;var l=c.toLowerCase();for(var k=0;k<l.length;k++){flat.push(l.charAt(k));fn.push(ni);fo.push(j);}}}
function kids(n,d){for(var c=n.firstChild;c;c=c.nextSibling)walk(c,d);}
function walk(n,d){
if(flat.length>=LIMIT||d>400)return;
var t=n.nodeType;
if(t===3){add(n);return;}
if(t!==1){if(t===11)kids(n,d+1);return;}
var tg=n.tagName;if(SKIP[tg]||n.hasAttribute(ATTR))return;
if(tg==='IFRAME'||tg==='FRAME'){var fd=null;try{fd=n.contentDocument;}catch(e){}if(fd&&fd.body)kids(fd.body,d+1);return;}
if(tg==='SLOT'&&n.assignedNodes){var a=n.assignedNodes({flatten:true});if(a.length){for(var i=0;i<a.length;i++)walk(a[i],d+1);return;}}
if(n.shadowRoot){kids(n.shadowRoot,d+1);return;}
kids(n,d+1);
}
kids(root,0);
var hay=flat.join('');
function norm(s){var o='';for(var j=0;j<s.length;j++){var c=s.charAt(j);if(!IGN.test(c))o+=c.toLowerCase();}return o;}
function find(q,from){
if(!q)return null;var s=hay.indexOf(q,from);if(s>=0)return [s,s+q.length];
if(q.length>100){var a=q.slice(0,40),b=q.slice(-40);s=hay.indexOf(a,from);if(s<0)return null;
var e=hay.indexOf(b,s+a.length);if(e>=0&&e+b.length-s<=q.length*2)return [s,e+b.length];return [s,s+a.length];}
return null;}
var tree=[];function treeOf(ni){if(tree[ni]===undefined){var n=nodes[ni];tree[ni]=n.getRootNode?n.getRootNode():n.ownerDocument;}return tree[ni];}
function seg(a,b){var sn=nodes[fn[a]],en=nodes[fn[b-1]];var r=sn.ownerDocument.createRange();r.setStart(sn,fo[a]);r.setEnd(en,Math.min(fo[b-1]+1,(en.nodeValue||'').length));return {r:r,t:treeOf(fn[a])};}
function rangesOf(m){var out=[],a=m[0];for(var k=m[0]+1;k<m[1];k++){if(treeOf(fn[k])!==treeOf(fn[a])){out.push(seg(a,k));a=k;}}out.push(seg(a,m[1]));return out;}
var found=[],marks=[],from=0;
for(var i=0;i<P.length;i++){var q=norm(P[i]);var m=find(q,from)||find(q,0);
if(!m){found.push(false);continue;}
try{marks.push(rangesOf(m));found.push(true);from=m[1];}
catch(e){found.push(false);}
}
if(!marks.length&&!G)return {ok:true,found:found,count:0,index:0,how:'none'};
if(I>=marks.length)I=0;
var docs=[],per=[];
for(var i=0;i<marks.length;i++){for(var j=0;j<marks[i].length;j++){var r=marks[i][j].r,rt=marks[i][j].t,d=r.startContainer.ownerDocument,x=docs.indexOf(d);
if(x<0){x=docs.length;docs.push(d);per.push({all:[],cur:[],roots:[]});}
(i===I&&!Q?per[x].cur:per[x].all).push(r);
if(rt&&rt.nodeType===11&&rt.host&&per[x].roots.indexOf(rt)<0)per[x].roots.push(rt);}}
var others=docs.filter(function(d){return d!==document;});if(others.length)window[K+'Docs']=others;
function sheet(t,d){if(t[K])return;var w=winOf(d),sh=null;
try{sh=new w.CSSStyleSheet();sh.replaceSync(${lit(PAGE_CSS)});t.adoptedStyleSheets=t.adoptedStyleSheets.concat([sh]);}
catch(e){sh=d.createElement('style');sh.setAttribute(ATTR,'style');sh.textContent=${lit(PAGE_CSS)};(t===d?(d.head||d.documentElement):t).appendChild(sh);}
t[K]=sh;}
function highlight(d,g){var w=winOf(d);if(!w||!w.CSS||!w.CSS.highlights||typeof w.Highlight!=='function')return false;
try{sheet(d,d);for(var i=0;i<g.roots.length;i++)sheet(g.roots[i],d);if(g.roots.length)d[K+'Roots']=g.roots.slice();
var all=new w.Highlight();for(var i=0;i<g.all.length;i++)all.add(g.all[i]);
var cur=new w.Highlight();for(var i=0;i<g.cur.length;i++)cur.add(g.cur[i]);
w.CSS.highlights.set(NAME,all);w.CSS.highlights.set(CUR,cur);return true;}catch(e){return false;}}
function boxes(d,g){var w=winOf(d)||window;
var draw=function(){
var o=d.querySelectorAll('['+ATTR+'="layer"]');for(var i=0;i<o.length;i++)o[i].remove();
var layer=d.createElement('div');layer.setAttribute(ATTR,'layer');layer.setAttribute('aria-hidden','true');
layer.style.cssText='position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483646';
var sx=w.scrollX||0,sy=w.scrollY||0,made=0,list=g.all.map(function(r){return [r,0];}).concat(g.cur.map(function(r){return [r,1];}));
for(var i=0;i<list.length&&made<400;i++){var rs=[];try{rs=list[i][0].getClientRects();}catch(e){}
for(var j=0;j<rs.length&&made<400;j++){var b=rs[j];if(!b.width&&!b.height)continue;var e=d.createElement('div');
e.style.cssText='position:absolute;pointer-events:none;left:'+(b.left+sx)+'px;top:'+(b.top+sy)+'px;width:'+b.width+'px;height:'+b.height+'px;background:'+(list[i][1]?${lit(BOX_CUR)}:${lit(BOX_ALL)});
layer.appendChild(e);made++;}}
(d.body||d.documentElement).appendChild(layer);};
draw();w[K+'Resize']=draw;w.addEventListener('resize',draw);}
var how=marks.length?'highlight':'none';
for(var i=0;i<docs.length;i++){if(!highlight(docs[i],per[i])){boxes(docs[i],per[i]);how='boxes';}}
if(!Q&&marks.length)try{var first=marks[I][0].r,sc=first.startContainer,el=sc.nodeType===3?(sc.parentElement||(sc.parentNode&&sc.parentNode.host)):sc;
var own=sc.ownerDocument!==document,rr=first.getBoundingClientRect(),vh=window.innerHeight||0;
if(own||rr.top<0||rr.bottom>vh){var still=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if(el&&el.scrollIntoView)el.scrollIntoView({block:rr.height>vh*0.6?'start':'center',inline:'nearest',behavior:still?'auto':'smooth'});}}catch(e){}
var placed=false;
if(G)try{var gm=find(norm(G.t),0);if(gm){var gs=gm[G.e?1:0]-(G.e?1:0),gn=nodes[fn[gs]],gel=gn&&(gn.parentElement||(gn.parentNode&&gn.parentNode.host));
if(gel&&gel.scrollIntoView){var gstill=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
gel.scrollIntoView({block:'center',inline:'nearest',behavior:gstill?'auto':'smooth'});placed=true;}}}catch(e){}
return {ok:true,found:found,count:marks.length,index:I,how:how,placed:placed};
})()`;
}

/** The script that removes every mark (and the style it added) from the page. */
export const clearMarksScript = marksScript(null);
