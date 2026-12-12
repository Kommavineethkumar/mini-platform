// Look again (Labs): the composed reading. The Reader's snapshot (core/reader.ts READER_FETCH_SCRIPT) clones the light DOM, so text
// that a web component draws inside its shadow root, or that a same-origin frame holds, never reaches the diff and could never be
// marked. Look again reads the page as it is drawn instead: each open shadow root stands in for its host's children, each <slot>
// for what is assigned to it, and a same-origin frame's body for the frame (a closed shadow root or another site's frame cannot be
// reached and is left out, as before). The marks script (core/lookAgainMarks.ts) walks the page in the same order, so a passage
// read from inside a component is found there again.
//
// For a page with no shadow roots and no frames the result is the Reader's snapshot, node for node; `shadow` says whether
// anything came from inside one, so an older light-DOM reading is only started again when it would have said something else
// (core/lookAgain.ts applyCapture). A page too large to walk in budget falls back to the Reader's snapshot.

/** The reading's format, kept with the snapshot (Snapshot.format). */
export const COMPOSED_FORMAT = 2 as const;

/** Most nodes walked before the reading falls back to the light-DOM snapshot. */
export const COMPOSE_BUDGET = 300_000;

/**
 * Evaluated in the page: answers `{url, html, shadow, doc}` with the composed page as HTML (scripts and media left out). `doc` is
 * the document's own time origin, which a new document never shares, so a reading taken as the person leaves can tell the page
 * they saw from the next one at the same address (src/lookAgain.ts readOnGoing). It is only read, never written to the page.
 */
export const LOOK_FETCH_SCRIPT = `(function(){try{
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,svg:1,SVG:1,IFRAME:1,FRAME:1,CANVAS:1,VIDEO:1,AUDIO:1,OBJECT:1,EMBED:1};
var budget=${COMPOSE_BUDGET},shadow=false;
function kids(from,to,d){for(var c=from.firstChild;c;c=c.nextSibling)node(c,to,d);}
function node(n,to,d){
if(--budget<0||d>400)throw 'budget';
var t=n.nodeType;
if(t===3||t===8){to.appendChild(n.cloneNode(false));return;}
if(t!==1)return;
var tg=n.tagName;
if(tg==='IFRAME'||tg==='FRAME'){var fd=null;try{fd=n.contentDocument;}catch(e){}
if(fd&&fd.body){shadow=true;var box=document.createElement('div');box.setAttribute('data-mini-frame','');kids(fd.body,box,d+1);to.appendChild(box);}return;}
if(SKIP[tg]||(tg==='LINK'&&n.getAttribute('rel')==='stylesheet'))return;
if(tg==='SLOT'&&n.assignedNodes){var a=n.assignedNodes({flatten:true});if(a.length){for(var i=0;i<a.length;i++)node(a[i],to,d+1);return;}}
var c=n.cloneNode(false);to.appendChild(c);
if(n.shadowRoot){shadow=true;kids(n.shadowRoot,c,d+1);}else kids(n,c,d+1);
}
var root=null;
try{var f=document.createDocumentFragment();node(document.documentElement,f,0);root=f.firstChild;}catch(e){root=null;shadow=false;}
if(!root){root=document.documentElement.cloneNode(true);
var kill=root.querySelectorAll('script,style,noscript,template,svg,iframe,canvas,video,audio,object,embed,link[rel=stylesheet]');
for(var i=0;i<kill.length;i++){kill[i].remove();}}
var html='<!doctype html>'+root.outerHTML;
if(html.length>1500000){html=html.slice(0,1500000);}
var doc='';try{doc=String(performance.timeOrigin);}catch(e){}
return {url:location.href,html:html,shadow:shadow,doc:doc};
}catch(e){return {url:location.href,html:'',error:String(e)};}})()`;
