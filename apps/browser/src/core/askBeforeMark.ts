// Labs, Ask from where it asked (browse.html#ask-where), round thirty-one: "Your answer is remembered per site and left behind as a
// small mark, on the button and in the address." A yes on the card already leaves a mark on the button (round fourteen), and a
// lasting answer leaves one in the address (round twenty-three). But when a lasting answer (Always allow, Always block, a remembered
// Allow or Block) settled a request without a card, the button that asked showed nothing: "Join with camera" just worked, or just
// did nothing, with no sign on the page of why. This is the pure part of that mark: the script that finds the control just pressed
// and leaves a small chip on it, blue with a tick-like glyph when it was allowed as before, grey and struck through when it was not.
//
// Where the engine draws the page and the page was armed, the engine's page layer names the control actually pressed (its box, from
// trusted presses); the script then marks the control at that spot. Otherwise the script uses the page-script guess the card uses
// (the control with focus or under the pointer, only while the page has a recent gesture). Either way it runs in the page's own
// world, so a page could mislead where the chip sits: it is a label only. It answers nothing, decides nothing and changes no answer;
// the request was already settled by the person's own earlier answer (pages.ts `autoAnswer`).
import { ASK_MARK_ATTR, HOST_CSS, MARK_CSS, MARK_NO_CSS, MARK_STRIKE, markGlyph, normaliseOrigin } from "./askAnchor";

/** The id a settled-as-before mark is kept under on the page (the same attribute as a yes's mark, so a clear of all takes it too). */
export const beforeMarkId = (requestId: string): string => `before:${requestId}`;

/** Round sixty-eight: the most controls the page is searched through for one by name; a page with more is not searched. */
export const BEFORE_NAME_SCAN = 2000;

/** The controls a press can raise a request from, as the card's page-script guess has them. */
const CONTROLS = "button,a[href],input,select,summary,label,[role=button],[role=link],[role=menuitem],[role=switch],[role=checkbox],[role=tab]";

/** How far, in CSS pixels, the control found at the engine's spot may sit from the box the engine named. */
export const BEFORE_BOX_SLACK = 3;

// Drawn inside web pages, so no Mini token exists there: the yes mark's own chip, and for "not allowed as before" the same chip in a
// quiet grey with each glyph struck through (askAnchor.ts MARK_NO_CSS, MARK_STRIKE, shared with round fifty's Don't allow chip).
const NO_CSS = MARK_NO_CSS;
const STRIKE = MARK_STRIKE;

export interface BeforeMarkArgs {
  /** The request the lasting answer settled (beforeMarkId names the mark). */
  requestId: string;
  /** The asking origin: the mark is drawn only when it is the page's own. */
  origin: string;
  /** The permissions to show, at most three glyphs. */
  perms: readonly string[];
  /** "deny": drawn grey and struck through. */
  decision: "allow" | "deny";
  /** The box (viewport CSS px) of the control the engine's page layer says was pressed; absent for the page-script guess. */
  at?: { x: number; y: number; w: number; h: number };
  /**
   * Round sixty-eight: the name that control had when it was found (AskAnchor `name`). With `at`, when nothing at that box matches
   * any more (the page scrolled while the card waited, or laid itself out again before the answer), the control is found again by
   * this name: first under the box's middle, then as the one control on the page with it. Never a second guess past that.
   */
  name?: string;
  /** Round fifty-seven: glyph paths to draw in place of the permissions' (a pop-up's pop-out glyph on the control that opened it). */
  glyphs?: readonly string[];
  /** Round fifty-seven: the quiet grey chip without the strike, for a mark that says what happened rather than an answer. */
  quiet?: boolean;
}

const lit = (v: unknown) => JSON.stringify(v);

/**
 * The script that leaves the settled-as-before mark on the control that asked. With `at`, the control at the middle of that box
 * whose own box matches it (within BEFORE_BOX_SLACK); without, the control with focus or under the pointer, only while the page has
 * a recent gesture (navigator.userActivation, where the engine has it). Never for another origin than the page's, never on a frame.
 * It replaces an earlier mark of the same id, follows the control, ignores the pointer, lives in a closed shadow root, and goes when
 * the page navigates (same-document moves included), the control leaves the page, or the Browser clears it. Answers
 * `{drawn: true}` or `{drawn: false}`.
 */
export function beforeMarkScript(a: BeforeMarkArgs): string {
  const paths = a.glyphs?.length ? a.glyphs.slice(0, 3) : (a.perms.length ? a.perms : ["allowed"]).slice(0, 3).map(markGlyph);
  const no = a.decision === "deny";
  const at = a.at && [a.at.x, a.at.y, a.at.w, a.at.h].every((n) => Number.isFinite(n)) && a.at.w > 0 && a.at.h > 0 ? a.at : null;
  const name = at && typeof a.name === "string" ? a.name.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return `(function(){
var ID=${lit(beforeMarkId(a.requestId))},WANT=${lit(normaliseOrigin(a.origin))},MARK=${lit(ASK_MARK_ATTR)},PATHS=${lit(paths)},NO=${no ? "true" : "false"},GREY=${no || a.quiet ? "true" : "false"},AT=${lit(at)},NAME=${lit(name)},SCAN=${BEFORE_NAME_SCAN},SLACK=${BEFORE_BOX_SLACK},C=${lit(CONTROLS)};
var prev=document.querySelectorAll('['+MARK+']');for(var j=0;j<prev.length;j++)if(prev[j].getAttribute(MARK)===ID)prev[j].remove();
if(!WANT||WANT!==location.origin)return{drawn:false};
var pick=function(n){return n&&n.closest&&n!==document.body&&n!==document.documentElement?n.closest(C):null;};
var box=function(n){var r=n.getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height};};
var el=null;
if(AT){
  var hit=document.elementFromPoint?pick(document.elementFromPoint(AT.x+AT.w/2,AT.y+AT.h/2)):null;
  if(hit){var b=box(hit);if(Math.abs(b.x-AT.x)<=SLACK&&Math.abs(b.y-AT.y)<=SLACK&&Math.abs(b.w-AT.w)<=SLACK&&Math.abs(b.h-AT.h)<=SLACK)el=hit;}
  if(!el&&NAME){
    var fold=function(t){return String(t||'').replace(/\\s+/g,' ').trim().toLowerCase();};
    var nameOf=function(n){var t=(n.getAttribute('type')||'').toLowerCase(),tag=n.tagName;var own=tag==='INPUT'?(t==='button'||t==='submit'||t==='reset'?n.value:''):tag==='SELECT'?'':n.innerText||n.textContent;return String(n.getAttribute('aria-label')||own||n.getAttribute('title')||'').replace(/\\s+/g,' ').trim().slice(0,200);};
    var want=fold(NAME),cut=want.slice(-1)==='\\u2026';
    if(cut)want=want.slice(0,-1).replace(/[\\s,.:;-]+$/,'');
    var same=function(n){var f=fold(nameOf(n));return !!want&&(cut?f.indexOf(want)===0:f===want);};
    var shown=function(n){var r=box(n);return r.w>0&&r.h>0;};
    var stack=[];
    try{stack=document.elementsFromPoint?document.elementsFromPoint(AT.x+AT.w/2,AT.y+AT.h/2):[document.elementFromPoint(AT.x+AT.w/2,AT.y+AT.h/2)];}catch(e){stack=[];}
    for(var s=0;s<stack.length&&!el;s++){var c=pick(stack[s]);if(c&&shown(c)&&same(c))el=c;}
    if(!el){
      var all=document.querySelectorAll(C),one=null,n=0;
      if(all.length<=SCAN)for(var q=0;q<all.length&&n<2;q++){if(shown(all[q])&&same(all[q])){one=all[q];n++;}}
      if(n===1)el=one;
    }
  }
}else{
  var ua=navigator.userActivation;
  if(!ua||ua.isActive){
    el=pick(document.activeElement);
    if(!el){try{var hv=document.querySelectorAll(':hover');el=pick(hv[hv.length-1]);}catch(e){el=null;}}
  }
}
if(!el||el.tagName==='IFRAME'||el.tagName==='FRAME')return{drawn:false};
var r0=box(el);if(!(r0.w>0&&r0.h>0))return{drawn:false};
var NS='http://www.w3.org/2000/svg';
var host=document.createElement('div');host.setAttribute(MARK,ID);host.setAttribute('aria-hidden','true');host.style.cssText=${lit(HOST_CSS)};
var root=host.attachShadow?host.attachShadow({mode:'closed'}):host;
var chip=document.createElement('div');chip.style.cssText=${lit(MARK_CSS)}+(GREY?${lit(NO_CSS)}:'');if(NO)chip.setAttribute('data-no','');
var draw=function(d){var s=document.createElementNS(NS,'svg');s.setAttribute('width','11');s.setAttribute('height','11');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.7');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');for(var i=0;i<d.length;i++){var p=document.createElementNS(NS,'path');p.setAttribute('d',d[i]);s.appendChild(p);}chip.appendChild(s);};
for(var k=0;k<PATHS.length;k++)draw(NO?[PATHS[k],${lit(STRIKE)}]:[PATHS[k]]);
root.appendChild(chip);document.documentElement.appendChild(host);
var href=location.href,gone=function(){host.remove();};
window.addEventListener('pagehide',gone,{once:true});window.addEventListener('popstate',gone,{once:true});window.addEventListener('hashchange',gone,{once:true});
var place=function(){
  if(!host.isConnected)return;
  if(!el.isConnected||location.href!==href){host.remove();return;}
  var r=el.getBoundingClientRect(),w=chip.offsetWidth||16,h=chip.offsetHeight||15;
  chip.style.transform='translate('+(r.left+r.width-w+4)+'px,'+(r.top-h+5)+'px)';
  if(window.requestAnimationFrame)window.requestAnimationFrame(place);else setTimeout(place,100);
};
place();
return{drawn:true};
})()`;
}

/** What the script answered: whether it drew. Anything malformed is "not drawn". */
export const beforeMarkDrawn = (raw: unknown): boolean => !!raw && typeof raw === "object" && (raw as Record<string, unknown>).drawn === true;

/**
 * Which of a request's permissions the mark shows: all of them when the lasting answers allowed it (each was allowed), only the
 * ones blocked when they did not (one block is enough to refuse the request). `answers` are the site's remembered answers.
 */
export function beforeMarkPerms(perms: readonly string[], decision: "allow" | "deny", answers: Readonly<Record<string, "allow" | "deny">> | undefined): string[] {
  const all = [...new Set(perms.filter(Boolean))];
  return decision === "allow" ? all : all.filter((p) => answers?.[p] === "deny");
}

/**
 * Whether a mark still says something true: every permission it shows still has the same lasting answer for its site. Ask again,
 * Forget this site, or the other answer given since takes it away.
 */
export function beforeMarkHolds(m: { perms: readonly string[]; decision: "allow" | "deny" }, answers: Readonly<Record<string, "allow" | "deny">> | undefined): boolean {
  return m.perms.length > 0 && m.perms.every((p) => answers?.[p] === m.decision);
}
