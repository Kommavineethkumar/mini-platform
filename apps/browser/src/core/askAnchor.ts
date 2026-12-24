// Labs, Ask from where it asked (browse.html#ask-where), second step: the pure part of finding what on the page asked, outlining it
// while the card is up, pointing the card at it, and the small mark the task's answers leave in the address.
//
// Where the engine draws the page in place and the page was armed (askArm.ts), its page layer answers (CONTRACT § 3.1.1 `anchor`):
// the control the person actually pressed, read from trusted presses in the page's isolated world, or the one frame from the
// asking origin, outlined in its own closed layer. Otherwise (an engine without the op, a page armed after it loaded) the Browser
// asks the page itself, through its page-script path (pages.ts `evalIn`, the same path Look again's marks use), and only where
// the answer is not a guess:
//   an embedded frame   the asking origin is not the page's own, and exactly one visible frame on the page loads from it;
//   a control           the page asked itself, within ASK_ANCHOR_FRESH_MS of the request, while the page still has a recent user
//                       gesture (navigator.userActivation, where the engine has it), and a control has focus or sits under the
//                       pointer: the button just pressed.
// Anything else (a script asking on load, an old request shown later, two frames from the same origin) falls back to the address,
// as the design says. The script runs in the page's own world, so a page could mislead it: the outline and the pointer are only
// where the card points. What is asked, and by which site, still comes from the engine's event, and no answer ever covers more than
// the press says. The outline ignores the pointer, lives in a closed shadow root, follows the element while it moves, and goes
// when the request is answered or dropped (or after ASK_RING_TTL_MS, or when the page navigates, same-document moves included). It
// stays while the card waits in a background tab, so the card can point at it again when the tab comes back (measureScript).
// Nothing read here leaves the Browser.

/** How old a request may be for a control to be named as the asker; older ones only anchor at an embedded frame. */
export const ASK_ANCHOR_FRESH_MS = 1500;
/**
 * The outline removes itself after this long unless renewed: a backstop for a Browser that went away without clearing it. While the
 * request still waits, the Browser renews it every ASK_RENEW_MS (askPageMarks.ts), so a request held past 65 s keeps its outline.
 */
export const ASK_RING_TTL_MS = 65_000;
/** How often a waiting request's outline is renewed (well inside ASK_RING_TTL_MS, so a late timer never lets it lapse). */
export const ASK_RENEW_MS = 20_000;
/** The attribute on the host of the mark a yes leaves on the button (round fourteen). */
export const ASK_MARK_ATTR = "data-mini-ask-mark";
export const ASK_ATTR = "data-mini-ask";
/** The longest control name shown on the card, in characters. */
export const ASK_NAME_MAX = 60;

const lit = (v: unknown) => JSON.stringify(v);

/** The asking origin in the form `location.origin` has (`https://a.example`), or "" when it is not a web origin. */
export function normaliseOrigin(origin: string): string {
  try {
    const u = new URL(origin);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : "";
  } catch { return ""; }
}

/**
 * Round twenty-six, "the page behind it pauses" (browse.html#ask-where): while a request waits, the rest of the page sits behind a
 * soft veil and only what asked (the control or the embedded frame) stays clear. It is one more spread of the outline's own shadow,
 * so it is drawn, follows the control, is renewed and goes exactly with the outline: answered, given up, tab closed or navigated,
 * switch off, or the 65 s backstop. It never outlives the request and is never left by a yes (the mark has none). A veil only: it
 * ignores the pointer, so the page still scrolls and takes clicks; what is held is the asking call, which the engine holds anyway.
 * (Round twenty-nine adds the hold below on the person's own tab: the clicks wait too.)
 * A request that anchors nowhere (the address) has no outline and so no veil. The engine's page layer draws the same shadow
 * (assets/automation/page-agent.js `askDraw`).
 */
// style-ok: drawn inside third-party pages, where Mini's tokens do not exist
export const ASK_VEIL_SHADOW = "0 0 0 20000px rgba(12,14,20,.22)";
/**
 * Round twenty-nine, "the page behind it pauses" (browse.html#ask-where), the next step past the veil: on the person's own tab the
 * veil also holds the page's pointer input while the request waits. Four clear panes in the outline's closed layer cover the page
 * around what asked, so a click, a press or a right-click on the rest of the page lands on Mini's layer and goes no further, and
 * the outline pulses once to say where the answer is wanted; what asked (the control or the embedded frame) stays clear and takes
 * clicks as before. The wheel is let through, so the page still scrolls. It lives in the outline's own layer, so it goes exactly
 * with it (answered, given up, tab closed or navigated, switch off, or the 65 s backstop). Never on a tab an agent run drives
 * (its clicks would vanish without a word), and never with no outline (a request anchored at the address holds nothing).
 * Round thirty-seven holds the keys too (ASK_HELD_KEYS below). It is best effort: the page's own listeners at the window still
 * see a press arrive, at Mini's layer rather than at any of its elements. It decides nothing and answers nothing.
 * The engine's page layer holds the same way for an outline whose key starts with ASK_HOLD_KEY (askDraw), no new op or argument.
 */
export const ASK_HOLD_KEY = "hold:";
/** The engine's key for a request's outline: the request id, after ASK_HOLD_KEY when the page is to be held while it waits. */
export const ringKeyOf = (requestId: string, hold: boolean): string => (hold ? `${ASK_HOLD_KEY}${requestId}` : requestId);
/** True when a request's outline holds the page: only on a tab no agent run drives (prompts.ts `agent`). */
export const holdsPage = (p: { agent?: boolean }): boolean => !p.agent;
/** The card's line while the page is held. */
export const ASK_HELD_LINE = "The rest of the page waits for your answer, typing included. It still scrolls.";
/** The pointer events the hold keeps from the page. The wheel is not one of them: the page still scrolls. */
export const ASK_HELD_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "touchstart"] as const;
/**
 * Round thirty-seven, holding keys behind the card (LABS-BUILT's "Not built: holding keys behind the card"). The card takes focus
 * only while the Browser's window has it and nothing else in the pane does (round twenty-six), so a person who had been typing in
 * the page, or who clicked what asked, still types into the page while the request waits. While the page is held, the person's
 * own keys (trusted events only) that land anywhere but on what asked are held too, at the window in the capture phase: the
 * default is prevented and the page's later listeners never see them, and a key press pulses the outline once like a held click.
 * What asked still takes Enter and Space, so it can be used from the keyboard. Let through: Tab and Shift+Tab (to move to what
 * asked, or out of the page), a modifier alone, and Ctrl or Cmd shortcuts other than Enter (Mini's own and the system's: copy,
 * new tab, close tab), so the hold never traps the person. Paste, cut and text insertion outside what asked are held with the
 * keys, since they put text into the page the same way. Events the page makes itself are never held. It goes exactly with the
 * outline (answered, given up, tab closed or navigated, switch off, 65 s backstop); its listeners take themselves off on the next
 * key after that. Never on a tab an agent run drives, like the pointer hold. Best effort: a listener the page added at the window
 * before the request still sees the key first, and an input method's composition can't always be held. It answers nothing.
 */
export const ASK_HELD_KEYS = ["keydown", "keypress", "keyup", "beforeinput", "paste", "cut"] as const;
/** Keys the hold always lets through: moving focus, and a modifier on its own. */
export const ASK_PASSED_KEYS = ["Tab", "Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "OS"] as const;
// style-ok: the pulse a held press gives the outline, drawn inside third-party pages, where Mini's tokens do not exist
const PULSE_SHADOW = `0 0 0 10px rgba(10,132,255,.42),${ASK_VEIL_SHADOW}`;
// style-ok: drawn inside third-party pages, where Mini's tokens do not exist
const HALO_SHADOW = `0 0 0 4px rgba(10,132,255,.28),${ASK_VEIL_SHADOW}`;
// A clear pane that takes the pointer, positioned by the script around what asked.
const PANE_CSS = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:auto;background:transparent;cursor:default";

// Drawn inside web pages, so no Mini token exists there: a focus-blue outline with a soft halo, like a focus ring, and the veil.
// style-ok: colours and sizes drawn inside third-party pages, where Mini's tokens do not exist
const RING_CSS = `position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid rgba(10,132,255,.95);border-radius:8px;box-shadow:0 0 0 4px rgba(10,132,255,.28),${ASK_VEIL_SHADOW};pointer-events:none`;
// style-ok: the outline's host must sit above the page's own layers
export const HOST_CSS = "position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;z-index:2147483647";

/**
 * The script that finds what asked for `origin`'s request and, with `draw`, outlines it on the page. `gesture` is false for a
 * request that is not fresh any more: then only an embedded frame is looked for. With `draw`, removes any outline an earlier
 * request left (looking without drawing, as askEarly.ts does when a request arrives, leaves every outline as it is).
 * Round thirty-four, `at`: the control that was found when the request arrived (askEarly.ts), for a card drawn later. The control
 * is found again at that box, or else as the one control on screen with that name, and only when its name still matches, so a
 * page that moved or changed since outlines nothing rather than the wrong thing. It needs no gesture: the gesture was checked
 * when the request arrived.
 * Answers `{kind: "element" | "frame" | "none", box?, name?, vw, vh}` with `box` in the page's viewport CSS pixels.
 */
export function locateScript(origin: string, requestId: string, opts: { gesture: boolean; draw: boolean; hold?: boolean; at?: Pick<AskAnchor, "box" | "name"> }): string {
  const at = opts.at ? { x: opts.at.box.x, y: opts.at.box.y, w: opts.at.box.w, h: opts.at.box.h, name: opts.at.name } : null;
  return `(function(){
var WANT=${lit(normaliseOrigin(origin))},ID=${lit(requestId)},GESTURE=${opts.gesture ? "true" : "false"},DRAW=${opts.draw ? "true" : "false"},HOLD=${opts.draw && opts.hold ? "true" : "false"},AT=${lit(at)},ATTR=${lit(ASK_ATTR)},TTL=${ASK_RING_TTL_MS};
var vw=window.innerWidth||0,vh=window.innerHeight||0;
if(DRAW){var old=document.querySelectorAll('['+ATTR+']');for(var i=0;i<old.length;i++)old[i].remove();}
function box(el){var r=el.getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height};}
function seen(b){return b.w>0&&b.h>0&&b.x<vw&&b.y<vh&&b.x+b.w>0&&b.y+b.h>0;}
function originOf(s){try{return new URL(s,location.href).origin;}catch(e){return '';}}
function nameOf(el){
  var t=(el.getAttribute('type')||'').toLowerCase(),tag=el.tagName;
  var own=tag==='INPUT'?(t==='button'||t==='submit'||t==='reset'?el.value:''):tag==='SELECT'?'':el.innerText||el.textContent;
  return String(el.getAttribute('aria-label')||own||el.getAttribute('title')||'').replace(/\\s+/g,' ').trim().slice(0,200);
}
var C='button,a[href],input,select,summary,label,[role=button],[role=link],[role=menuitem],[role=switch],[role=checkbox],[role=tab]';
var pick=function(n){return n&&n.closest&&n!==document.body&&n!==document.documentElement?n.closest(C):null;};
var el=null,kind='none';
if(!WANT)return{kind:kind,vw:vw,vh:vh};
if(WANT!==location.origin){
  var fs=document.querySelectorAll('iframe,frame'),hit=[];
  for(var j=0;j<fs.length;j++){if(originOf(fs[j].getAttribute('src')||'')===WANT&&seen(box(fs[j])))hit.push(fs[j]);}
  if(hit.length===1){el=hit[0];kind='frame';}
}else if(AT){
  var fold=function(s){return String(s||'').replace(/\\s+/g,' ').trim().toLowerCase();};
  var want=fold(AT.name),cut=want.slice(-1)==='\\u2026';
  if(cut)want=want.slice(0,-1).replace(/[\\s,.:;-]+$/,'');
  var same=function(n){var a=fold(n);return cut?a.indexOf(want)===0:a===want;};
  var stack=[];
  try{stack=document.elementsFromPoint?document.elementsFromPoint(AT.x+AT.w/2,AT.y+AT.h/2):[document.elementFromPoint(AT.x+AT.w/2,AT.y+AT.h/2)];}catch(e){stack=[];}
  for(var s=0;s<stack.length&&!el;s++){var c=pick(stack[s]);if(c&&seen(box(c))&&same(nameOf(c))){el=c;kind='element';}}
  if(!el&&want){
    var all=document.querySelectorAll(C),one=null,n=0;
    for(var k=0;k<all.length&&k<2000&&n<2;k++){if(seen(box(all[k]))&&same(nameOf(all[k]))){one=all[k];n++;}}
    if(n===1){el=one;kind='element';}
  }
}else if(GESTURE){
  var ua=navigator.userActivation;
  if(!ua||ua.isActive){
    var a=pick(document.activeElement);
    if(!a){try{var hv=document.querySelectorAll(':hover');a=pick(hv[hv.length-1]);}catch(e){a=null;}}
    if(a&&seen(box(a))){el=a;kind='element';}
  }
}
if(!el)return{kind:'none',vw:vw,vh:vh};
var name=kind==='element'?nameOf(el):'';
if(DRAW){
  var host=document.createElement('div');host.setAttribute(ATTR,ID);host.setAttribute('aria-hidden','true');
  host.style.cssText=${lit(HOST_CSS)};
  var root=host.attachShadow?host.attachShadow({mode:'closed'}):host;
  var ring=document.createElement('div');ring.style.cssText=${lit(RING_CSS)};root.appendChild(ring);
  var panes=[];
  if(HOLD){
    var pulse=function(){try{if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;if(ring.animate)ring.animate([{boxShadow:${lit(HALO_SHADOW)}},{boxShadow:${lit(PULSE_SHADOW)}},{boxShadow:${lit(HALO_SHADOW)}}],{duration:700});}catch(e){}};
    var held=function(e){if(e.type!=='touchstart'&&e.cancelable)e.preventDefault();e.stopPropagation();if(e.type===(window.PointerEvent?'pointerdown':'mousedown'))pulse();};
    var EV=${lit(ASK_HELD_EVENTS)};
    for(var q=0;q<4;q++){var pane=document.createElement('div');pane.style.cssText=${lit(PANE_CSS)};pane.setAttribute('data-hold','');for(var v=0;v<EV.length;v++)pane.addEventListener(EV[v],held,{passive:false});root.appendChild(pane);panes.push(pane);}
    var KEYS=${lit(ASK_HELD_KEYS)},PASS=${lit(ASK_PASSED_KEYS)};
    var within=function(e){var p=[];try{p=e.composedPath();}catch(x){}if(!p.length)p=[e.target];for(var i=0;i<p.length;i++)if(p[i]===el)return true;return false;};
    var unkey=function(){for(var u=0;u<KEYS.length;u++)window.removeEventListener(KEYS[u],keyHeld,true);};
    var keyHeld=function(e){
      if(!host.isConnected||!alive()){unkey();return;}
      if(!e.isTrusted||within(e))return;
      if(typeof e.key==='string'){if(PASS.indexOf(e.key)>=0)return;if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key!=='Enter')return;}
      if(e.cancelable)e.preventDefault();e.stopImmediatePropagation();
      if(e.type==='keydown'&&!e.repeat)pulse();
    };
    for(var kq=0;kq<KEYS.length;kq++)window.addEventListener(KEYS[kq],keyHeld,true);
  }
  var hold=function(b){
    if(!panes.length)return;
    var W=window.innerWidth||0,H=window.innerHeight||0,x=Math.max(0,Math.min(W,b.x-4)),y=Math.max(0,Math.min(H,b.y-4)),r=Math.max(x,Math.min(W,b.x+b.w+4)),d=Math.max(y,Math.min(H,b.y+b.h+4));
    var set=function(p,l,t,w,h){p.style.left=l+'px';p.style.top=t+'px';p.style.width=w+'px';p.style.height=h+'px';};
    set(panes[0],0,0,W,y);set(panes[1],0,d,W,H-d);set(panes[2],0,y,x,d-y);set(panes[3],r,y,W-r,d-y);
  };
  document.documentElement.appendChild(host);
  var end=Date.now()+TTL,href=location.href;
  var gone=function(){host.remove();};
  var alive=function(){return host.isConnected&&el.isConnected&&location.href===href&&Date.now()<=end;};
  try{
    Object.defineProperty(host,'__miniAsk',{value:function(){return alive()?box(el):null;}});
    Object.defineProperty(host,'__miniAskRenew',{value:function(){if(!alive())return false;end=Date.now()+TTL;return true;}});
    Object.defineProperty(host,'__miniAskEl',{value:function(){return alive()?el:null;}});
  }catch(e){}
  window.addEventListener('pagehide',gone,{once:true});window.addEventListener('popstate',gone,{once:true});window.addEventListener('hashchange',gone,{once:true});
  var place=function(){
    if(!host.isConnected)return;
    if(Date.now()>end||!el.isConnected||location.href!==href){host.remove();return;}
    var b=box(el);ring.style.transform='translate('+(b.x-4)+'px,'+(b.y-4)+'px)';ring.style.width=(b.w+8)+'px';ring.style.height=(b.h+8)+'px';hold(b);
    if(window.requestAnimationFrame)window.requestAnimationFrame(place);else setTimeout(place,100);
  };
  place();
}
return{kind:kind,box:box(el),name:name,vw:vw,vh:vh,held:HOLD};
})()`;
}

/**
 * The script that measures what an earlier `locateScript` outlined for `requestId`, when the card comes back (its tab was in the
 * background while the card waited). Answers `{kind: "kept", box, vw, vh}`, or `{kind: "none"}` when the outline is gone (answered,
 * timed out, the element left the page, or the page moved to another address). Never looks for a new element: the person's gesture
 * that named it is long past.
 */
export function measureScript(requestId: string): string {
  return `(function(){var ID=${lit(requestId)},o=document.querySelectorAll('[${ASK_ATTR}]'),vw=window.innerWidth||0,vh=window.innerHeight||0;for(var i=0;i<o.length;i++){if(o[i].getAttribute('${ASK_ATTR}')===ID&&typeof o[i].__miniAsk==='function'){var b=o[i].__miniAsk();return b?{kind:'kept',box:b,vw:vw,vh:vh}:{kind:'none'};}}return{kind:'none'};})()`;
}

/** What `measureScript` answered, as the anchor found earlier (same kind and name) at its box now; null when it is gone or off screen. */
export function readMeasured(raw: unknown, found: AskAnchor): AskAnchor | null {
  if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).kind !== "kept") return null;
  return readAnchor({ ...(raw as Record<string, unknown>), kind: found.kind, name: found.name });
}

/** The script that removes the outline of one request (or every outline, with no id). Safe to run when there is none. */
export function clearScript(requestId?: string): string {
  return `(function(){var ID=${lit(requestId ?? null)},o=document.querySelectorAll('[${ASK_ATTR}]'),n=0;for(var i=0;i<o.length;i++){if(ID===null||o[i].getAttribute('${ASK_ATTR}')===ID){o[i].remove();n++;}}return n;})()`;
}

/**
 * The script that renews the outline of `requestId` while its request still waits, so it outlives ASK_RING_TTL_MS. Answers true
 * when it was renewed, false when it is gone (answered, timed out, the element left, or the page moved).
 */
export function renewScript(requestId: string): string {
  return `(function(){var ID=${lit(requestId)},o=document.querySelectorAll('[${ASK_ATTR}]');for(var i=0;i<o.length;i++){if(o[i].getAttribute('${ASK_ATTR}')===ID&&typeof o[i].__miniAskRenew==='function')return o[i].__miniAskRenew();}return false;})()`;
}

// ---------------------------------------------------------------- the mark a yes leaves on the button (round fourteen)

// The glyphs the mark draws, one per permission (at most three), in a 16 px box with round strokes like Mini's own icons. The
// engine's page layer (assets/automation/page-agent.js) carries the same set, so both paths draw the same mark.
const ALLOWED_GLYPH = "M3.4 8.4l3 3 6.2-6.8";
const GLYPHS: Record<string, string> = {
  camera: "M2 5.2h7.6v5.6H2zM9.6 7.2l4-2.2v6l-4-2.2",
  microphone: "M6 3.8a2 2 0 0 1 4 0v3.6a2 2 0 0 1-4 0zM3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2",
  geolocation: "M8 14s4.4-4 4.4-7.4a4.4 4.4 0 0 0-8.8 0C3.6 10 8 14 8 14zM6.6 6.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0",
  notifications: "M4 11V7.4a4 4 0 0 1 8 0V11l1.2 1.4H2.8zM6.6 13.6a1.5 1.5 0 0 0 2.8 0",
  "display-capture": "M2 3h12v8H2zM6 14h4M8 11v3",
  allowed: ALLOWED_GLYPH,
};
const GLYPH_ALIAS: Record<string, string> = { location: "geolocation", "audio-capture": "microphone", "video-capture": "camera", screen: "display-capture" };

/** The permissions a mark shows, cleaned for the engine's key: lower case, letters and hyphens, each once, at most three. */
export function markPerms(key: string): string[] {
  const out: string[] = [];
  for (const p of permissionsOfKey(key)) {
    const c = p.toLowerCase().replace(/[^a-z-]/g, "");
    if (c && !out.includes(c)) out.push(c);
  }
  return out.slice(0, 3);
}

/** The glyph path for one permission; a plain tick for one with no glyph of its own. */
export const markGlyph = (p: string): string => GLYPHS[GLYPH_ALIAS[p] ?? p] ?? ALLOWED_GLYPH;

/**
 * The engine's anchor key that turns the outline drawn under `ringKey` into the mark (CONTRACT § 3.1.1 `anchor`): `mark:` the
 * permissions joined with `+`, `:` the outline's key. Null when it would not fit the engine's 80 characters.
 */
export function markKey(ringKey: string, perms: readonly string[]): string | null {
  const k = `mark:${perms.join("+") || "allowed"}:${ringKey}`;
  return k.length <= 80 ? k : null;
}
/** The engine's key that clears the mark left from the outline `ringKey`. */
export const markClearKey = (ringKey: string): string => `mark:${ringKey}`;

// Drawn inside web pages, so no Mini token exists there: a small quiet chip in the focus blue, on the button's top right corner.
// style-ok: colours and sizes drawn inside third-party pages, where Mini's tokens do not exist
export const MARK_CSS = "position:absolute;left:0;top:0;display:flex;gap:1px;align-items:center;padding:2px 3px;border-radius:999px;background:rgba(255,255,255,.94);color:rgba(10,132,255,.95);box-shadow:0 0 0 1px rgba(10,132,255,.45),0 1px 3px rgba(0,0,0,.18);pointer-events:none;line-height:0";

// The same chip for a no: a quiet grey, each glyph struck through (round thirty-one's "not allowed as before", and round fifty's
// Don't allow). The strike is one more stroke in each glyph's own path, so it draws in the same svg.
// style-ok: colours drawn inside third-party pages, where Mini's tokens do not exist
export const MARK_NO_CSS = ";color:rgba(92,96,108,.95);box-shadow:0 0 0 1px rgba(92,96,108,.45),0 1px 3px rgba(0,0,0,.18)";
export const MARK_STRIKE = "M2.6 13.4L13.4 2.6";

/**
 * The script that leaves the mark on the button the outline of `requestId` is on, after a yes (or, with `no`, after Don't allow): a small chip with one glyph per
 * permission (`perms`), in a closed shadow root that ignores the pointer and follows the button. It takes the outline down. With
 * `once` (Allow once) it goes when the page navigates, same-document moves included; for a task's yes it stays until the Browser
 * clears it (clearMarkScript) when the task ends, or the page goes. Either way it goes when the button leaves the page. Draws
 * nothing for a frame or when the outline is gone. Answers true when it drew. It answers nothing on the page's behalf.
 */
export function markScript(requestId: string, perms: readonly string[], opts: { once: boolean; no?: boolean }): string {
  const glyphs = (perms.length ? perms : ["allowed"]).slice(0, 3).map(markGlyph);
  // Round fifty: the person's own Don't allow draws the same chip grey, each glyph struck through (MARK_NO_CSS, MARK_STRIKE).
  const paths = opts.no ? glyphs.map((g) => `${g}${MARK_STRIKE}`) : glyphs;
  const css = opts.no ? MARK_CSS + MARK_NO_CSS : MARK_CSS;
  return `(function(){
var ID=${lit(requestId)},ATTR=${lit(ASK_ATTR)},MARK=${lit(ASK_MARK_ATTR)},ONCE=${opts.once ? "true" : "false"},PATHS=${lit(paths)}${opts.no ? ",NO=true" : ""};
var o=document.querySelectorAll('['+ATTR+']'),el=null;
for(var i=0;i<o.length;i++){if(o[i].getAttribute(ATTR)===ID){if(typeof o[i].__miniAskEl==='function')el=o[i].__miniAskEl();o[i].remove();}}
var prev=document.querySelectorAll('['+MARK+']');for(var j=0;j<prev.length;j++)if(prev[j].getAttribute(MARK)===ID)prev[j].remove();
if(!el||el.tagName==='IFRAME'||el.tagName==='FRAME')return false;
var NS='http://www.w3.org/2000/svg';
var host=document.createElement('div');host.setAttribute(MARK,ID);host.setAttribute('aria-hidden','true');host.style.cssText=${lit(HOST_CSS)};
var root=host.attachShadow?host.attachShadow({mode:'closed'}):host;
var chip=document.createElement('div');chip.style.cssText=${lit(css)};${opts.no ? "chip.setAttribute('data-no','');" : ""}
for(var k=0;k<PATHS.length;k++){var s=document.createElementNS(NS,'svg');s.setAttribute('width','11');s.setAttribute('height','11');s.setAttribute('viewBox','0 0 16 16');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-width','1.7');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');var p=document.createElementNS(NS,'path');p.setAttribute('d',PATHS[k]);s.appendChild(p);chip.appendChild(s);}
root.appendChild(chip);document.documentElement.appendChild(host);
var href=location.href,gone=function(){host.remove();};
window.addEventListener('pagehide',gone,{once:true});
if(ONCE){window.addEventListener('popstate',gone,{once:true});window.addEventListener('hashchange',gone,{once:true});}
var place=function(){
  if(!host.isConnected)return;
  if(!el.isConnected||(ONCE&&location.href!==href)){host.remove();return;}
  var r=el.getBoundingClientRect(),w=chip.offsetWidth||16,h=chip.offsetHeight||15;
  chip.style.transform='translate('+(r.left+r.width-w+4)+'px,'+(r.top-h+5)+'px)';
  if(window.requestAnimationFrame)window.requestAnimationFrame(place);else setTimeout(place,100);
};
place();
return true;
})()`;
}

/** The script that removes the mark one yes left (or every mark, with no id). Safe to run when there is none. */
export function clearMarkScript(requestId?: string): string {
  return `(function(){var ID=${lit(requestId ?? null)},o=document.querySelectorAll('[${ASK_MARK_ATTR}]'),n=0;for(var i=0;i<o.length;i++){if(ID===null||o[i].getAttribute('${ASK_MARK_ATTR}')===ID){o[i].remove();n++;}}return n;})()`;
}

/** What the engine answered to a renewal (`anchor` with the outline's own key), as the anchor found earlier at its box now. */
export function readRenewed(raw: unknown, found: AskAnchor): AskAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== "element" && r.kind !== "frame") return null;
  return readAnchor({ ...r, kind: found.kind, name: found.name });
}

export interface AskAnchor { kind: "element" | "frame"; box: { x: number; y: number; w: number; h: number }; name: string; vw: number; vh: number }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A short, single-line control name: control characters and runs of space folded, cut on a word with an ellipsis. */
export function tidyName(s: string, max = ASK_NAME_MAX): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.:;-]+$/, "")}…`;
}

/**
 * Whether the engine's own page layer gave an answer to go by (`anchor`, CONTRACT § 3.1.1): something found, or nothing found on a
 * page that was remembering presses. On a page that was not (armed before the switch went on, or an engine without the op), the
 * Browser falls back to its page-script guess.
 */
export function engineAnswered(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return r.kind === "element" || r.kind === "frame" || (r.kind === "none" && r.armed === true);
}

/** What the page answered, checked: null for "none", anything malformed, or a box that is not on screen. */
export function readAnchor(raw: unknown): AskAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== "element" && r.kind !== "frame") return null;
  const b = r.box as Record<string, unknown> | undefined;
  const x = num(b?.x), y = num(b?.y), w = num(b?.w), h = num(b?.h), vw = num(r.vw), vh = num(r.vh);
  if (x === null || y === null || w === null || h === null || vw === null || vh === null || w <= 0 || h <= 0 || vw <= 0 || vh <= 0) return null;
  if (x >= vw || y >= vh || x + w <= 0 || y + h <= 0) return null;
  return { kind: r.kind, box: { x, y, w, h }, name: r.kind === "element" && typeof r.name === "string" ? tidyName(r.name) : "", vw, vh };
}

/**
 * Where the card's pointer goes, in the Browser frame's pixels: above the middle of what asked. `page` is the page area's left edge
 * and width in the frame; the page's CSS pixels are scaled to it (zoom included). Kept inside the page area.
 */
export function anchorTip(a: AskAnchor, page: { left: number; width: number }): number | null {
  if (!(page.width > 0)) return null;
  const scale = page.width / a.vw;
  const mid = Math.max(0, Math.min(a.vw, a.box.x + a.box.w / 2));
  const inset = Math.min(16, page.width / 2);
  return Math.round(Math.max(page.left + inset, Math.min(page.left + page.width - inset, page.left + mid * scale)));
}

/**
 * Where the card starts so its pointer can sit at `tip`: the pointer is `lead` pixels in from the card's left edge where there is
 * room, and the card stays `margin` inside the frame. Answers the card's left edge and the pointer's offset inside it.
 */
export function cardAt(tip: number, frameWidth: number, cardWidth: number, lead = 28, margin = 12): { left: number; tip: number } {
  const most = Math.max(margin, frameWidth - cardWidth - margin);
  const left = Math.round(Math.max(margin, Math.min(most, tip - lead)));
  return { left, tip: Math.max(lead / 2, Math.round(tip - left)) };
}

/**
 * The card's line about what asked. `who` is "you" on the person's own tab, "the agent" on a tab a run drives. Round thirty-four:
 * `outlined` is false when the control was found as the request arrived but can't be found on the page any more (askEarly.ts):
 * the card still says what was used, and makes no claim about an outline.
 */
export function anchorLine(a: AskAnchor, who: "you" | "the agent", outlined = true): string {
  if (a.kind === "frame") return "The frame is outlined on the page.";
  if (!outlined) return a.name ? `Asked right after ${who} used “${a.name}”. It has moved or left the page since.` : `Asked right after ${who} used a control that has moved or left the page since.`;
  return a.name ? `Asked right after ${who} used “${a.name}”, outlined on the page.` : `Asked right after ${who} used the control outlined on the page.`;
}

// ---------------------------------------------------------------- the mark in the address

const ICONS: Record<string, string> = {
  geolocation: "map", location: "map", camera: "eye", microphone: "mic", notifications: "bell",
  "clipboard-read": "copy", clipboard: "copy", "clipboard-write": "copy", midi: "speaker", screen: "window", "display-capture": "window",
};
/** A kit icon for a permission (shield for one with no icon of its own). */
export const permissionIcon = (p: string): string => ICONS[p.toLowerCase()] ?? "shield";

const NAMES: Record<string, string> = {
  geolocation: "location", location: "location", camera: "camera", microphone: "microphone", notifications: "notifications",
  "clipboard-read": "clipboard", clipboard: "clipboard", "clipboard-write": "clipboard", midi: "MIDI devices", screen: "screen sharing", "display-capture": "screen sharing",
};
const nameOf = (p: string) => NAMES[p.toLowerCase()] ?? p.replace(/[-_]/g, " ");
/** A permission's short name for the marks in the address ("location" for geolocation). */
export const markNoun = nameOf;
/** The same name at the start of a line, for the lists in site information: "Location", never "Geolocation". */
export const permissionName = (p: string): string => nameOf(p).replace(/^./, (c) => c.toUpperCase());
const listed = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The permissions a tab's task allows, one entry each, for the mark in the address: from task answers' permission keys
 * (`camera+microphone` counts as camera and microphone). At most `max`, in the order they were given.
 */
export function markPermissions(keys: readonly string[], max = 3): string[] {
  const out: string[] = [];
  for (const k of keys) for (const p of k.split("+")) if (p && !out.includes(p)) out.push(p);
  return out.slice(0, max);
}

/** The mark's words, for screen readers and its tooltip: "Camera and microphone allowed for this task. Site information". */
export function markLabel(perms: readonly string[]): string {
  const s = listed([...new Set(perms.map(nameOf))]);
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} allowed for this task. Site information`;
}

/**
 * Round fifty: the words of the mark the person's own Don't allow leaves in the address, for screen readers and its tooltip:
 * "You didn't allow camera and microphone on this site this time. Site information".
 */
export function noMarkLabel(perms: readonly string[]): string {
  const s = listed([...new Set(perms.map(nameOf))]);
  return `You didn't allow ${s || "a permission"} on this site this time. Site information`;
}

/** Every permission a request or a task answer's key covers (`camera+microphone` → camera, microphone). */
export const permissionsOfKey = (key: string): string[] => key.split("+").filter(Boolean);

// ---------------------------------------------------------------- where it asked from, kept with the answer (round eighteen)
//
// Site information lists what a site was allowed, and now also where on the page it asked from: the control the person (or the
// agent) had just used, or the embedded frame that asked. It is only a label for the answer, taken from what the card already said
// when the person pressed: the frame's site comes from the engine's asking origin, the control's name from the anchor (the engine's
// page layer, or the page-script guess, which a page could mislead, exactly as on the card). It never decides or widens an answer.

/** Where a request asked from: a control on the page (by its accessible name, "" when it had none) or an embedded frame's site. */
export type AskFrom = { kind: "control"; name: string; agent?: boolean } | { kind: "frame"; site: string };

/**
 * What the card knew about where the request came from, as kept with the answer: the embedded frame of another site when the engine
 * said one asked (`frameSite`), else what the anchor found. Undefined when nothing was found (the card stayed under the address).
 */
export function askFromOf(anchor: Pick<AskAnchor, "kind" | "name"> | null | undefined, frameSite: string | null | undefined, agent = false): AskFrom | undefined {
  if (frameSite) return { kind: "frame", site: frameSite };
  if (!anchor) return undefined;
  if (anchor.kind === "frame") return undefined;
  return { kind: "control", name: tidyName(anchor.name), ...(agent ? { agent: true } : {}) };
}

/** Site information's line: "Asked when you used “Join with camera”", "Asked by an embedded frame from ads.example". */
export function askedFromLine(f: AskFrom): string {
  if (f.kind === "frame") return `Asked by an embedded frame from ${f.site}`;
  const who = f.agent ? "the agent" : "you";
  return f.name ? `Asked when ${who} used “${f.name}”` : `Asked when ${who} used a control on the page`;
}

/** A kept AskFrom read back from storage, checked: null for anything malformed. */
export function readAskFrom(v: unknown): AskFrom | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  if (r.kind === "frame") return typeof r.site === "string" && r.site && r.site.length <= 253 && !/[\s/]/.test(r.site) ? { kind: "frame", site: r.site } : null;
  if (r.kind === "control" && typeof r.name === "string") return { kind: "control", name: tidyName(r.name), ...(r.agent === true ? { agent: true } : {}) };
  return null;
}
