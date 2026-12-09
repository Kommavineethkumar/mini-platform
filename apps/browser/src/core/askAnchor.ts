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
/** The outline removes itself after this long even if nobody clears it (the engine's own backstop is 60 s). */
export const ASK_RING_TTL_MS = 65_000;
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

// Drawn inside web pages, so no Mini token exists there: a focus-blue outline with a soft halo, like a focus ring.
// style-ok: colours and sizes drawn inside third-party pages, where Mini's tokens do not exist
const RING_CSS = "position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid rgba(10,132,255,.95);border-radius:8px;box-shadow:0 0 0 4px rgba(10,132,255,.28);pointer-events:none";
// style-ok: the outline's host must sit above the page's own layers
const HOST_CSS = "position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;z-index:2147483647";

/**
 * The script that finds what asked for `origin`'s request and, with `draw`, outlines it on the page. `gesture` is false for a
 * request that is not fresh any more: then only an embedded frame is looked for. Removes any outline an earlier request left.
 * Answers `{kind: "element" | "frame" | "none", box?, name?, vw, vh}` with `box` in the page's viewport CSS pixels.
 */
export function locateScript(origin: string, requestId: string, opts: { gesture: boolean; draw: boolean }): string {
  return `(function(){
var WANT=${lit(normaliseOrigin(origin))},ID=${lit(requestId)},GESTURE=${opts.gesture ? "true" : "false"},DRAW=${opts.draw ? "true" : "false"},ATTR=${lit(ASK_ATTR)},TTL=${ASK_RING_TTL_MS};
var vw=window.innerWidth||0,vh=window.innerHeight||0;
var old=document.querySelectorAll('['+ATTR+']');for(var i=0;i<old.length;i++)old[i].remove();
function box(el){var r=el.getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height};}
function seen(b){return b.w>0&&b.h>0&&b.x<vw&&b.y<vh&&b.x+b.w>0&&b.y+b.h>0;}
function originOf(s){try{return new URL(s,location.href).origin;}catch(e){return '';}}
var el=null,kind='none';
if(!WANT)return{kind:kind,vw:vw,vh:vh};
if(WANT!==location.origin){
  var fs=document.querySelectorAll('iframe,frame'),hit=[];
  for(var j=0;j<fs.length;j++){if(originOf(fs[j].getAttribute('src')||'')===WANT&&seen(box(fs[j])))hit.push(fs[j]);}
  if(hit.length===1){el=hit[0];kind='frame';}
}else if(GESTURE){
  var ua=navigator.userActivation;
  if(!ua||ua.isActive){
    var C='button,a[href],input,select,summary,label,[role=button],[role=link],[role=menuitem],[role=switch],[role=checkbox],[role=tab]';
    var pick=function(n){return n&&n.closest&&n!==document.body&&n!==document.documentElement?n.closest(C):null;};
    var a=pick(document.activeElement);
    if(!a){try{var hv=document.querySelectorAll(':hover');a=pick(hv[hv.length-1]);}catch(e){a=null;}}
    if(a&&seen(box(a))){el=a;kind='element';}
  }
}
if(!el)return{kind:'none',vw:vw,vh:vh};
var name='';
if(kind==='element'){
  var t=(el.getAttribute('type')||'').toLowerCase(),tag=el.tagName;
  var own=tag==='INPUT'?(t==='button'||t==='submit'||t==='reset'?el.value:''):tag==='SELECT'?'':el.innerText||el.textContent;
  name=String(el.getAttribute('aria-label')||own||el.getAttribute('title')||'').replace(/\\s+/g,' ').trim().slice(0,200);
}
if(DRAW){
  var host=document.createElement('div');host.setAttribute(ATTR,ID);host.setAttribute('aria-hidden','true');
  host.style.cssText=${lit(HOST_CSS)};
  var root=host.attachShadow?host.attachShadow({mode:'closed'}):host;
  var ring=document.createElement('div');ring.style.cssText=${lit(RING_CSS)};root.appendChild(ring);
  document.documentElement.appendChild(host);
  var end=Date.now()+TTL,href=location.href;
  var gone=function(){host.remove();};
  try{Object.defineProperty(host,'__miniAsk',{value:function(){return host.isConnected&&el.isConnected&&location.href===href?box(el):null;}});}catch(e){}
  window.addEventListener('pagehide',gone,{once:true});window.addEventListener('popstate',gone,{once:true});window.addEventListener('hashchange',gone,{once:true});
  var place=function(){
    if(!host.isConnected)return;
    if(Date.now()>end||!el.isConnected||location.href!==href){host.remove();return;}
    var b=box(el);ring.style.transform='translate('+(b.x-4)+'px,'+(b.y-4)+'px)';ring.style.width=(b.w+8)+'px';ring.style.height=(b.h+8)+'px';
    if(window.requestAnimationFrame)window.requestAnimationFrame(place);else setTimeout(place,100);
  };
  place();
}
return{kind:kind,box:box(el),name:name,vw:vw,vh:vh};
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

/** The card's line about what asked. `who` is "you" on the person's own tab, "the agent" on a tab a run drives. */
export function anchorLine(a: AskAnchor, who: "you" | "the agent"): string {
  if (a.kind === "frame") return "The frame is outlined on the page.";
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

/** Every permission a request or a task answer's key covers (`camera+microphone` → camera, microphone). */
export const permissionsOfKey = (key: string): string[] => key.split("+").filter(Boolean);
