// What Canvas runs in a page that works on a board (useBoardPages.tsx): it reads how the page stands (its title, its address, how far it
// is scrolled) and notes when the person means the board and not the page: Escape, a pinch, or a swipe sideways that the page has no use
// for. It reads no words of the page and nothing typed, and changes nothing. No agent reaches the page and no other app hears of it.
export interface PageState {
  title: string; url: string; y: number;
  /** Something was typed there, so the page is not let go while another can be. */
  typed: boolean;
  /** It asks for a password or a card: no picture of it is kept. */
  secret: boolean;
  /** What the person did that was for the board, once. `x`, `y`: where the pointer was, 0 to 1. */
  leave?: { why: "escape" } | { why: "zoom"; by: number; x: number; y: number } | { why: "pan"; dx: number; dy: number };
}

const KEY = "__miniBoardPage";
export const PAGE_STATE = `(function(){
var w=window,d=document,s=w[${JSON.stringify(KEY)}];
if(!d.documentElement||d.readyState==="loading")return null;
if(!s){
 s={typed:false,leave:null};
 try{Object.defineProperty(w,${JSON.stringify(KEY)},{value:s,enumerable:false})}catch(e){w[${JSON.stringify(KEY)}]=s}
 var edits=function(t){return !!t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))};
 w.addEventListener("input",function(e){if(e.isTrusted)s.typed=true},true);
 w.addEventListener("keydown",function(e){if(e.key!=="Escape"||!e.isTrusted||e.isComposing)return;var t=e.composedPath?e.composedPath()[0]:e.target,full=!!d.fullscreenElement;setTimeout(function(){if(full||e.defaultPrevented)return;if(edits(t)&&d.activeElement&&t.blur&&d.activeElement!==d.body){t.blur();return}s.leave={why:"escape"}},0)},false);
 var across=function(t,dx){for(;t&&t.nodeType===1;t=t.parentElement){if(t.scrollWidth>t.clientWidth+1&&/(auto|scroll)/.test(getComputedStyle(t).overflowX)){if(dx<0?t.scrollLeft>0:t.scrollLeft+t.clientWidth<t.scrollWidth-1)return true}}var r=d.scrollingElement;return !!r&&r.scrollWidth>r.clientWidth+1&&(dx<0?r.scrollLeft>0:r.scrollLeft+r.clientWidth<r.scrollWidth-1)};
 w.addEventListener("wheel",function(e){if(!e.isTrusted||e.defaultPrevented)return;
  if(e.ctrlKey||e.metaKey){e.preventDefault();var z=s.leave&&s.leave.why==="zoom"?s.leave.by:0;s.leave={why:"zoom",by:z+e.deltaY*(e.deltaMode===1?16:1),x:e.clientX/w.innerWidth,y:e.clientY/w.innerHeight};return}
  if(Math.abs(e.deltaX)>Math.abs(e.deltaY)*1.5&&Math.abs(e.deltaX)>=2&&!across(e.target,e.deltaX)){e.preventDefault();var p=s.leave&&s.leave.why==="pan"?s.leave:{dx:0,dy:0};s.leave={why:"pan",dx:p.dx+e.deltaX,dy:p.dy+e.deltaY}}},{passive:false});
}
var l=s.leave;s.leave=null;
var r=d.scrollingElement;
return {title:String(d.title||"").slice(0,200),url:String(w.location.href).slice(0,4000),y:r?Math.round(r.scrollTop):0,typed:!!s.typed,secret:Array.prototype.some.call(d.querySelectorAll('input[type=password],input[autocomplete^="cc-"]'),function(i){return i.getClientRects().length>0}),leave:l||undefined}
})()`;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** The answer, read strictly: a page can put anything in its place. */
export function readState(v: unknown): PageState | null {
  const s = v as Partial<PageState> | null;
  if (!s || typeof s !== "object" || typeof s.title !== "string" || typeof s.url !== "string" || !num(s.y)) return null;
  const l = s.leave as Record<string, unknown> | undefined;
  const leave: PageState["leave"] = l?.why === "escape" ? { why: "escape" }
    : l?.why === "zoom" && num(l.by) && num(l.x) && num(l.y) ? { why: "zoom", by: Math.max(-2000, Math.min(2000, l.by)), x: Math.max(0, Math.min(1, l.x)), y: Math.max(0, Math.min(1, l.y)) }
    : l?.why === "pan" && num(l.dx) && num(l.dy) ? { why: "pan", dx: Math.max(-4000, Math.min(4000, l.dx)), dy: Math.max(-4000, Math.min(4000, l.dy)) } : undefined;
  return { title: s.title.replace(/\s+/g, " ").trim().slice(0, 200), url: s.url, y: Math.max(0, Math.min(1e7, s.y)), typed: s.typed === true, secret: s.secret === true, ...(leave ? { leave } : {}) };
}

/** Back to where it was left. A page still growing is asked twice. */
export const scrollScript = (y: number): string => `(function(){var y=${Math.round(y)},g=function(){window.scrollTo(0,y)};g();setTimeout(g,120);return true})()`;
/** A page put aside makes no sound. */
export const QUIET = `(function(){document.querySelectorAll("video,audio").forEach(function(m){try{m.pause()}catch(e){}});return true})()`;
