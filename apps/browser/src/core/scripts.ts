// Scripts evaluated inside pages (host.webview eval). Each is an expression that returns JSON-serialisable data.
// User-provided values are embedded as JSON literals only.
import { MAX_ICON } from "./icon";
import { MAX_MOVING_ICON } from "./movingIcon";

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/**
 * Text and links of the page, bounded. `body.innerText` comes first, exactly as the engine lays it out. It never looks inside a web
 * component's open shadow root or another document, so those follow it: each open shadow root's own text, and each same-origin frame's
 * text under a `Frame: <host>` line (a frame of another origin, a sandboxed one, a hidden or invisible one and a closed shadow root cannot or should
 * not be read and are left out). Links are taken from the same places. All of it shares the one `maxText` cap, and the walk stops
 * after a fixed number of elements, roots and nested frames, so a huge page cannot hold the tab.
 */
export const readScript = (maxText = 60000) => `(function(){
var max=${maxText},LIMIT=200000,ROOTS=2000;
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,svg:1,SVG:1};
var t=(document.body?document.body.innerText:'')||'';
var out=[],size=t.length,seen=0,roots=0;
function links(root){var as=root.querySelectorAll('a[href]');
for(var i=0;i<as.length&&out.length<100;i++){var a=as[i];var h=a.href;if(!/^https?:/i.test(h))continue;
var s=(a.innerText||a.getAttribute('aria-label')||a.title||'').replace(/\\s+/g,' ').trim();if(!s)continue;out.push({text:s.slice(0,200),href:h});}}
function put(into,s){s=(s||'').trim();if(s){into.push(s);size+=s.length+2;}}
function hidden(n){for(var g=0;n&&g<300;g++){if(n.nodeType===1){try{if(getComputedStyle(n).display==='none')return true;}catch(e){}}n=n.parentNode||n.host||null;}return false;}
function veiled(n){try{return getComputedStyle(n).visibility==='hidden';}catch(e){return false;}}
function shadowText(sr){var parts=[];for(var c=sr.firstChild;c;c=c.nextSibling){
if(c.nodeType===3){parts.push(c.textContent);continue;}
if(c.nodeType!==1||SKIP[c.tagName])continue;
if(c.tagName==='SLOT'&&c.assignedNodes&&c.assignedNodes().length)continue;
try{if(getComputedStyle(c).display==='none')continue;}catch(e){}
parts.push(c.innerText!==undefined?c.innerText:c.textContent);}
return parts.filter(function(p){return p&&p.trim();}).join('\\n');}
function frame(el,into,fd){var d=null;try{d=el.contentDocument;}catch(e){}
if(!d||!d.body||hidden(el)||veiled(el))return;
var sub=[];put(sub,d.body.innerText);links(d);walk(d,sub,0,fd+1);
if(!sub.length)return;
var h='';try{h=new URL(d.location.href).hostname;}catch(e){}
if(!h){try{h=new URL(el.src).hostname;}catch(e){}}
var head='Frame: '+(h||'this page')+'\\n';sub[0]=head+sub[0];size+=head.length;for(var i=0;i<sub.length;i++)into.push(sub[i]);}
function walk(root,into,sd,fd){var els=root.querySelectorAll('*');
for(var i=0;i<els.length&&seen<LIMIT&&(size<max||out.length<100);i++){seen++;var el=els[i];var sr=el.shadowRoot;
if(sr){if(roots<ROOTS&&sd<8&&!hidden(el)){roots++;links(sr);put(into,shadowText(sr));walk(sr,into,sd+1,fd);}continue;}
if((el.tagName==='IFRAME'||el.tagName==='FRAME')&&fd<3)frame(el,into,fd);}}
links(document);
var more=[];try{walk(document,more,0,0);}catch(e){}
var text=more.length?(t?t+'\\n\\n':'')+more.join('\\n\\n'):t;
return {url:location.href,title:document.title||'',text:text.length>max?text.slice(0,max):text,links:out};
})()`;

/** Highlight overlay in the agent's colour, used by click/type so the person sees where it acts. */
const MARK = `function mark(el,label){try{var r=el.getBoundingClientRect();var d=document.createElement('div');
d.setAttribute('data-mini-agent','1');
d.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #db660f;border-radius:6px;box-shadow:0 0 0 3px rgba(219,102,15,.18);left:'+(r.left-3)+'px;top:'+(r.top-3)+'px;width:'+(r.width+6)+'px;height:'+(r.height+6)+'px;transition:opacity .3s';
var l=document.createElement('div');l.textContent=label;l.style.cssText='position:absolute;left:-2px;top:-20px;background:#db660f;color:#fff;font:600 10.5px -webkit-system-font,-apple-system,system-ui,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap';
d.appendChild(l);document.documentElement.appendChild(d);setTimeout(function(){d.style.opacity='0';setTimeout(function(){d.remove();},350);},1400);}catch(e){}}`;

/** Find an element by CSS selector or by visible text (smallest interactive match first). */
const LOCATE = `function locate(sel,text){
if(sel){try{return document.querySelector(sel);}catch(e){return null;}}
if(!text)return null;var want=text.replace(/\\s+/g,' ').trim().toLowerCase();
var skip={SCRIPT:1,STYLE:1,NOSCRIPT:1,META:1,LINK:1,HEAD:1,TITLE:1,TEMPLATE:1,DEFS:1,PATH:1};
function label(e){return ((e.innerText||e.value||e.getAttribute('aria-label')||e.title||'')+'').replace(/\\s+/g,' ').trim().toLowerCase();}
var groups=['a,button,[role=button],[role=link],[role=tab],[role=menuitem],input[type=submit],input[type=button],summary,label','*'];
for(var g=0;g<groups.length;g++){var els=document.querySelectorAll(groups[g]);var exact=null,part=null,partLen=1e9;
for(var i=0;i<els.length;i++){var e=els[i];if(skip[e.tagName])continue;var r=e.getBoundingClientRect();if(!r.width||!r.height)continue;var l=label(e);if(!l)continue;
if(l===want){exact=e;break;}
if(l.indexOf(want)>=0&&l.length<partLen){part=e;partLen=l.length;}}
if(exact)return exact;if(part)return part;}
return null;}`;

export const clickScript = (a: { selector?: string; text?: string }) => `(function(){${MARK}${LOCATE}
var el=locate(${lit(a.selector ?? null)},${lit(a.text ?? null)});
if(!el)return {ok:false,reason:'not_found'};
var type=(el.getAttribute&&el.getAttribute('type')||'').toLowerCase();
if(type==='password')return {ok:false,reason:'guard',detail:'password field'};
try{el.scrollIntoView({block:'center',inline:'center'});}catch(e){}
mark(el,'Agent');
if(el.focus)try{el.focus({preventScroll:true});}catch(e){}
el.click();
return {ok:true,tag:el.tagName.toLowerCase(),text:((el.innerText||el.value||'')+'').replace(/\\s+/g,' ').trim().slice(0,120)};
})()`;

export const typeScript = (a: { selector: string; text: string; submit?: boolean }) => `(function(){${MARK}
var el;try{el=document.querySelector(${lit(a.selector)});}catch(e){el=null;}
if(!el)return {ok:false,reason:'not_found'};
var type=(el.getAttribute('type')||'').toLowerCase();var ac=(el.getAttribute('autocomplete')||'').toLowerCase();
var nm=((el.getAttribute('name')||'')+' '+(el.id||'')).toLowerCase();
if(type==='password'||/^cc-|one-time-code/.test(ac)||/card.?(number|num)|cvv|cvc|iban/.test(nm))return {ok:false,reason:'guard',detail:'password or payment field'};
var editable=el.isContentEditable;var tag=el.tagName;
if(!(tag==='INPUT'||tag==='TEXTAREA'||editable))return {ok:false,reason:'not_editable'};
try{el.scrollIntoView({block:'center'});}catch(e){}
el.focus();mark(el,'Agent is typing');
var text=${lit(a.text)};
if(editable){el.textContent=text;}else{
var proto=tag==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
var set=Object.getOwnPropertyDescriptor(proto,'value');if(set&&set.set)set.set.call(el,text);else el.value=text;}
el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
var submitted=false;
if(${a.submit ? "true" : "false"}){
var ev=function(t){el.dispatchEvent(new KeyboardEvent(t,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));};
ev('keydown');ev('keypress');ev('keyup');
var f=el.form;if(f){try{if(f.requestSubmit)f.requestSubmit();else f.submit();}catch(e){}}
submitted=true;}
return {ok:true,submitted:submitted};
})()`;

/** Count matches of `text` in the visible text (case-insensitive) so the find bar can show "3 of 12". */
export const findCountScript = (text: string) => `(function(){
var t=${lit(text)}.toLowerCase();if(!t)return {count:0};
var h=((document.body&&document.body.innerText)||'').toLowerCase();
var n=0,i=0;while((i=h.indexOf(t,i))>=0){n++;i+=t.length;}return {count:n};
})()`;

/** Take the match off. The caret of a box that is being typed in stays where it was: without one, what is typed next goes nowhere. */
export const clearFindScript = `(function(){try{var s=window.getSelection(),a=document.activeElement;if(!s||s.isCollapsed)return true;
if(a&&a.isContentEditable&&a.contains(s.anchorNode)){s.collapseToEnd();return true;}
s.removeAllRanges();if(a&&/^(INPUT|TEXTAREA)$/.test(a.tagName)&&a.selectionStart!=null)a.setSelectionRange(a.selectionStart,a.selectionEnd);}catch(e){}return true;})()`;

/** Reads title and href for sync after navigation events that lack them. */
export const pageInfoScript = `({url:location.href,title:document.title||''})`;

/** An address a script made in the page: how a count is usually drawn onto an icon. */
const DRAWN_ICON = String.raw`/^(blob:|data:image\/png)/i`;
/** A title that counts something new, as "Inbox (3)" and "• Chat" do: the icon beside it may carry the count too. */
const COUNTING_TITLE = String.raw`/\(\d{1,3}\+?\)|^\s*[•●*!]/`;
/** Where a document keeps what {@link iconNowScript} knows about its icon. */
const ICON_NOW = "__miniIconNow";

/**
 * Whether the page shows another icon now than the one it opened with, and which, for a tab whose icon the sidebar follows (tabIcons.ts).
 * Nothing runs in the page between two asks. `doc` names the document and `n` the icon: 0 is the page's first icon, any other number
 * changes with it. A page that opens with a count on its icon has no first icon, so what it shows is always read.
 */
export const iconNowScript = (origin: string) => String.raw`(function(){
if(location.origin!==${lit(origin)}||!document.head)return null;
const drawn=${DRAWN_ICON}, sel='link[rel~="icon" i][href]';
let all=document.head.querySelectorAll(sel);
if(!all.length)all=document.querySelectorAll(sel);
const links=Array.from(all).slice(0,40).filter(l=>!l.media||matchMedia(l.media).matches).map(l=>l.href);
let w=window[${lit(ICON_NOW)}];
if(!w||w.of!==document){
  const counts=drawn.test(links[0]||'')||${COUNTING_TITLE}.test(document.title);
  w={of:document,doc:Math.random(),n:0,href:'',counts,first:new Set(counts?[]:links)};
  Object.defineProperty(window,${lit(ICON_NOW)},{value:w,configurable:true});
}
const others=links.filter(h=>!w.first.has(h)), last=others.length-1;
const href=others.filter(h=>drawn.test(h)).pop()||others[w.counts?0:last]||'';
if(href!==w.href){w.href=href;if(href)w.n++;}
return {doc:w.doc,n:href?w.n:0};
})()`;

/**
 * Native eval serializes immediately. Keep the asynchronous decode in this document until the app reads it: `icon`, the picture as it
 * stands (a PNG), and for a file that may move also `motion`, the file itself (core/movingIcon.ts decides whether it does).
 * It reads the site's own icon, the one to keep; with `now`, the one the page shows at this moment ({@link iconNowScript}).
 */
export const faviconScript = (key: string, origin: string, now = false) => String.raw`(function(){
if(location.origin!==${lit(origin)})return false;
const key=${lit(key)}, limit=256*1024, most=${MAX_MOVING_ICON};
const usable=u=>typeof u==='string'&&/^(https?:|data:image\/|blob:)/i.test(u)&&u.length<=limit;
const sources=new Set();
if(${now}){
  const w=window[${lit(ICON_NOW)}];
  if(!w||w.of!==document||!usable(w.href))return false;
  sources.add(w.href);
}else{
  for(const link of document.querySelectorAll('link[rel~="icon" i][href],link[rel="apple-touch-icon" i][href]')){
    if(usable(link.href))sources.add(link.href);
    if(sources.size===2)break;
  }
  // A count is not the site's icon: the file every site can have speaks for it first, or alone when the title counts too.
  const links=[...sources], file=location.origin+'/favicon.ico';
  if(${COUNTING_TITLE}.test(document.title)||${DRAWN_ICON}.test(links[0]||'')){
    sources.clear();sources.add(file);
    if(!${COUNTING_TITLE}.test(document.title))for(const u of links)sources.add(u);
  }
  sources.add(file);
}
const controller=new AbortController();
window[key]='pending';
const deadline=setTimeout(()=>controller.abort(),3000);
setTimeout(()=>delete window[key],5000);
// The file as a data: URL when its bytes look like a moving picture's. Most icons are not, and cost no more than this look.
async function moving(blob){
  if(blob.size>most*3/4)return null;
  const bytes=new Uint8Array(await blob.arrayBuffer()), text=new TextDecoder('latin1').decode(bytes);
  const type=/^GIF8/.test(text)?'gif':/^RIFF[^]{4}WEBPVP8X/.test(text)?'webp':/^.PNG/.test(text)?(text.includes('acTL')?'png':'')
    :/<svg[\s>]/i.test(text)&&/<animate|<set[\s>]|keyframes/i.test(text)?'svg+xml':'';
  return type?'data:image/'+type+';base64,'+btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')):null;
}
/** The bytes of a data: address, read here: a page's own rules may bar a fetch of one, though its icon shows. */
function bytesOf(url){
  const comma=url.indexOf(','), text=unescape(url.slice(comma+1));
  const raw=/;base64$/i.test(url.slice(0,comma))?atob(text):text;
  return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))]);
}
async function fetched(url){
  const response=await fetch(url,{signal:controller.signal,credentials:'same-origin',referrerPolicy:'no-referrer'});
  if(!response.body)return null;
  if(!response.ok||Number(response.headers.get('Content-Length'))>limit){
    await response.body.cancel();return null;
  }
  const reader=response.body.getReader(), parts=[];
  let bytes=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;
    if(bytes>limit){await reader.cancel();return null;}
    parts.push(value);
  }
  return new Blob(parts,{type:response.headers.get('Content-Type')||'image/x-icon'});
}
async function load(url){
  const inPage=/^(data|blob):/i.test(url);
  const blob=/^data:/i.test(url)?bytesOf(url):inPage?null:await fetched(url);
  if(!blob&&!inPage)return null;
  const src=inPage?url:URL.createObjectURL(blob);
  try{
    const img=new Image();
    controller.signal.addEventListener('abort',()=>img.removeAttribute('src'),{once:true});
    img.src=src;
    await img.decode();
    if(controller.signal.aborted||!img.naturalWidth||!img.naturalHeight)return null;
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=32;
    const ctx=canvas.getContext('2d');
    const scale=32/Math.max(img.naturalWidth,img.naturalHeight);
    const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
    ctx.drawImage(img,(32-w)/2,(32-h)/2,w,h);
    return {icon:canvas.toDataURL('image/png'),motion:blob?await moving(blob).catch(()=>null):null};
  }finally{if(!inPage)URL.revokeObjectURL(src);}
}
(async()=>{
  let data=null;
  for(const url of sources){
    if(controller.signal.aborted)break;
    try{data=await load(url);if(data)break;}catch{}
  }
  clearTimeout(deadline);
  if(window[key]==='pending')window[key]=data;
})();
return true;
})()`;

export const takeFaviconScript = (key: string, origin: string) => `(function(){
if(location.origin!==${lit(origin)})return null;
const key=${lit(key)}, data=window[key];
if(data==='pending')return data;
delete window[key];
if(!data||typeof data.icon!=='string'||data.icon.length>${MAX_ICON})return null;
return {icon:data.icon,motion:typeof data.motion==='string'&&data.motion.length<=${MAX_MOVING_ICON}?data.motion:null};
})()`;

/**
 * What captions a video page offers, read synchronously (the page's own data, no network). On YouTube the player's own record is
 * used, and only when it belongs to the video in the address bar (the page's first record goes stale after an in-page navigation);
 * on any other page the `<video>` element's own `<track>` list. Gives `{state, videoId, title, durationSeconds, spoken, tracks}` with
 * `state` one of ok, loading (the player has not caught up with the address), not_video and none (no captions). Addresses of
 * captions are only given when the page itself can fetch them: on YouTube the same site, elsewhere the same origin.
 */
export const captionTracksScript = String.raw`(function(){
var MAX=40,host=location.hostname.toLowerCase(),yt=/(^|\.)youtube\.com$/.test(host);
function out(state,extra){var r={state:state,videoId:null,title:'',durationSeconds:null,spoken:null,tracks:[]};for(var k in extra)r[k]=extra[k];return r;}
function text(v){if(!v)return '';if(typeof v.simpleText==='string')return v.simpleText;if(Array.isArray(v.runs))return v.runs.map(function(x){return x&&x.text||'';}).join('');return '';}
if(yt){
  var u=new URL(location.href),p=u.pathname,id=null,m;
  if(p==='/watch')id=u.searchParams.get('v');else{m=/^\/(?:shorts|live|embed)\/([^\/]+)/.exec(p);id=m&&m[1];}
  if(!id||!/^[A-Za-z0-9_-]{11}$/.test(id))return out('not_video');
  var cands=[];
  try{var pl=document.querySelector('#movie_player');if(pl&&typeof pl.getPlayerResponse==='function')cands.push(pl.getPlayerResponse());}catch(e){}
  try{if(window.ytInitialPlayerResponse)cands.push(window.ytInitialPlayerResponse);}catch(e){}
  var rec=null;
  for(var i=0;i<cands.length;i++){var c=cands[i];if(c&&c.videoDetails&&c.videoDetails.videoId===id){rec=c;break;}}
  if(!rec)return out('loading',{videoId:id});
  var d=rec.videoDetails,list=rec.captions&&rec.captions.playerCaptionsTracklistRenderer&&rec.captions.playerCaptionsTracklistRenderer.captionTracks;
  var dur=Number(d.lengthSeconds),title=typeof d.title==='string'?d.title:'';
  var base={videoId:id,title:title,durationSeconds:isFinite(dur)&&dur>0?dur:null};
  if(!Array.isArray(list)||!list.length)return out('none',base);
  var tracks=[],spoken=null;
  for(var j=0;j<list.length&&tracks.length<MAX;j++){
    var t=list[j];if(!t||typeof t.baseUrl!=='string'||typeof t.languageCode!=='string')continue;
    var a;try{a=new URL(t.baseUrl,location.href);}catch(e){continue;}
    if(!/(^|\.)youtube\.com$/.test(a.hostname.toLowerCase()))continue;
    a.protocol=location.protocol;a.host=location.host;a.searchParams.set('fmt','json3');
    var auto=t.kind==='asr';if(auto&&!spoken)spoken=t.languageCode;
    tracks.push({lang:t.languageCode,name:text(t.name)||t.languageCode,auto:auto,src:a.href});
  }
  if(!tracks.length)return out('none',base);
  return out('ok',{videoId:id,title:title,durationSeconds:base.durationSeconds,spoken:spoken||tracks[0].lang,tracks:tracks});
}
var v=document.querySelector('video');
if(!v)return out('not_video');
var found=[],els=v.querySelectorAll('track[kind="captions"],track[kind="subtitles"]');
for(var k=0;k<els.length&&found.length<MAX;k++){
  var e=els[k],s=e.src;if(!s)continue;
  var b;try{b=new URL(s,location.href);}catch(x){continue;}
  if(b.origin!==location.origin)continue;
  found.push({lang:e.srclang||'',name:e.label||e.srclang||'',auto:false,src:b.href});
}
var dd=v.duration;
var info={title:document.title||'',durationSeconds:isFinite(dd)&&dd>0?dd:null};
if(!found.length)return out('none',info);
var dflt=null;for(var n=0;n<els.length;n++){if(els[n].default&&els[n].srclang){dflt=els[n].srclang;break;}}
return out('ok',{title:info.title,durationSeconds:info.durationSeconds,spoken:dflt,tracks:found});
})()`;

/**
 * Starts fetching one caption file in the page (the same origin only, 6 s, 2 MB) and returns at once: the native eval serializes
 * immediately, so the body is left on `window[key]` for `takeTranscriptScript`. Gives false when the address is not the page's own.
 */
export const transcriptScript = (key: string, src: string) => `(function(){
var key=${lit(key)},u;
try{u=new URL(${lit(src)},location.href);}catch(e){return false;}
if(u.origin!==location.origin)return false;
var limit=2*1024*1024,c=new AbortController();
window[key]='pending';
var timer=setTimeout(function(){c.abort();},6000);
setTimeout(function(){try{delete window[key];}catch(e){}},12000);
function done(v){clearTimeout(timer);if(window[key]==='pending')window[key]=v;}
fetch(u.href,{signal:c.signal,credentials:'same-origin',referrerPolicy:'no-referrer'}).then(async function(r){
  if(!r.ok||!r.body||new URL(r.url).origin!==location.origin)return done({ok:false});
  var reader=r.body.getReader(),parts=[],bytes=0;
  for(;;){var x=await reader.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>limit){c.abort();return done({ok:false});}parts.push(x.value);}
  var all=new Uint8Array(bytes),at=0;for(var i=0;i<parts.length;i++){all.set(parts[i],at);at+=parts[i].byteLength;}
  done({ok:true,body:new TextDecoder().decode(all)});
}).catch(function(){done({ok:false});});
return true;
})()`;

export const takeTranscriptScript = (key: string) => `(function(){
var key=${lit(key)},data=window[key];
if(data==='pending')return data;
delete window[key];
return data&&typeof data==='object'&&typeof data.ok==='boolean'?data:null;
})()`;

/**
 * The page's own colour for the card's strip (design brief D3): a `meta[name=theme-color]` whose `media` matches, else the colour of
 * a sticky or fixed header drawn at the top centre of the view (the first opaque background from the element there up to it; this
 * runs before the `body` check, which gives up on a background image, so a page whose `body` carries an image can still give its
 * header's colour), else the computed background of `body`, then `html`. Gives opaque `rgb(r, g, b)` text, or null: nothing set,
 * fully transparent, an image or gradient in the way, a colour the engine could not resolve to rgb, or another origin than the one
 * asked for (a page that navigated while the read was on its way). A see-through colour is given as it looks painted: over the layer under it (`html` under `body`), then over
 * the page's canvas colour, so a faint tint on white stays near white instead of becoming its solid hue. The shell treats the text
 * as untrusted all the same, and turns away anything that still carries alpha (ui/shell/src/state/cardInk.ts).
 */
export const pageColorScript = (origin: string) => String.raw`(function(){try{
if(location.origin!==${lit(origin)})return null;
var parse=function(v){
  if(typeof v!=='string')return null;v=v.trim();
  if(!v||v.length>200||!(window.CSS&&CSS.supports&&CSS.supports('color',v)))return null;
  var p=document.createElement('span');p.style.display='none';p.style.color=v;document.documentElement.appendChild(p);
  var c;try{c=getComputedStyle(p).color;}finally{p.remove();}
  if(typeof c!=='string'||c.length>64||!/^rgba?\([0-9., \/]+\)$/.test(c))return null;
  var n=c.replace(/[^0-9.]+/g,' ').trim().split(' ');
  if(n.length<3||n.length>4)return null;
  var o=[parseFloat(n[0]),parseFloat(n[1]),parseFloat(n[2]),n.length===4?parseFloat(n[3]):1];
  for(var k=0;k<4;k++)if(!isFinite(o[k]))return null;
  return o[3]>0?o:null;
};
var over=function(top,under){var a=Math.min(1,top[3]);return[top[0]*a+under[0]*(1-a),top[1]*a+under[1]*(1-a),top[2]*a+under[2]*(1-a),1];};
var paint=function(layers){
  var c=layers[layers.length-1];
  if(c[3]<1){var canvas=parse('Canvas');c=over(c,canvas&&canvas[3]>=1?canvas:[255,255,255,1]);}
  for(var k=layers.length-2;k>=0;k--)c=over(layers[k],c);
  return 'rgb('+Math.round(c[0])+', '+Math.round(c[1])+', '+Math.round(c[2])+')'; /* style-ok: this page colour, read back as text, never drawn here */
};
var metas=document.querySelectorAll('meta[name="theme-color" i]');
for(var i=0;i<metas.length;i++){
  var m=metas[i],q=m.getAttribute('media');
  if(q&&!(window.matchMedia&&matchMedia(q).matches))continue;
  var c=parse(m.getAttribute('content'));
  if(c)return paint([c]);
}
var sticky=function(){
  var w=window.innerWidth||0;if(w<2||!document.elementFromPoint)return null;
  var n=document.elementFromPoint(w/2,2);
  for(var g=0;n&&g<8&&n.shadowRoot&&n.shadowRoot.elementFromPoint;g++){var d=n.shadowRoot.elementFromPoint(w/2,2);if(!d||d===n)break;n=d;}
  var chain=[];
  for(var h=0;n&&h<64;h++){chain.push(n);n=n.parentElement||(n.getRootNode&&n.getRootNode().host)||null;}
  var stack=[],end=-1;
  for(var k=0;k<chain.length&&end<0;k++){
    var st=getComputedStyle(chain[k]);
    if(st.backgroundImage&&st.backgroundImage!=='none')return null;
    var bg=parse(st.backgroundColor);
    if(bg){stack.push(bg);if(bg[3]>=1)end=k;}
  }
  if(end<0)return null;
  for(var f=end;f<chain.length;f++){var pos=getComputedStyle(chain[f]).position;if(pos==='sticky'||pos==='fixed')return paint(stack);}
  return null;
};
var sc=sticky();if(sc)return sc;
var els=[document.body,document.documentElement],layers=[];
for(var j=0;j<els.length;j++){
  var el=els[j];if(!el)continue;
  var cs=getComputedStyle(el);
  if(cs.backgroundImage&&cs.backgroundImage!=='none')return null;
  var b=parse(cs.backgroundColor);
  if(b){layers.push(b);if(b[3]>=1)break;}
}
return layers.length?paint(layers):null;
}catch(e){return null;}})()`;

/** True while a playing, unmuted video or audio element is in the page. */
export const audibleScript = `(function(){var m=document.querySelectorAll('video,audio');for(var i=0;i<m.length;i++){var e=m[i];if(!e.paused&&!e.ended&&!e.muted&&e.volume>0&&e.readyState>2)return true;}return false;})()`;

/** True when the page's visible text contains `text` (case-insensitive); the cheap check `browser.wait_for` repeats. */
export const hasTextScript = (text: string) => `(function(){var t=${lit(text)}.toLowerCase();var h=((document.body&&document.body.innerText)||'').toLowerCase();return h.indexOf(t)>=0;})()`;

/** The size of the visible page in CSS pixels, to scroll its middle. */
export const viewportScript = `({w:window.innerWidth||0,h:window.innerHeight||0})`;

/**
 * Pause or resume the playing sound of the top document's first 50 `video` and `audio` elements, or report whether any plays.
 * Answers `{found, changed, playing}`:
 * - "state": `found` counts the elements, `playing` is true when one is neither paused nor ended; nothing is changed.
 * - "pause": pauses every element `audibleScript` would count (playing, unmuted, volume above 0); `found` is how many,
 *   `changed` how many were paused, `playing` whether one of them still plays.
 * - "play": starts ONE paused element that can sound: the one that was being watched (it has a position), else the
 *   largest on screen, else the first. `found` is how many could be started, `changed` is 1 once `play()` was called
 *   (its refusal is caught: whether the page played is asked afterwards with "state"), `playing` is always false.
 * `silent` counts elements that are muted or turned down too: a tab the person muted can still be paused and started.
 */
export const mediaScript = (op: "pause" | "play" | "state", silent = false) => `(function(){try{var op=${lit(op)},all=${silent};var m=document.querySelectorAll('video,audio');var n=Math.min(m.length,50);
var found=0,changed=0,playing=false,i,e;
if(op==='state'){for(i=0;i<n;i++){e=m[i];found++;if(!e.paused&&!e.ended)playing=true;}return {found:found,changed:0,playing:playing};}
if(op==='pause'){var on=[];for(i=0;i<n;i++){e=m[i];if(!e.paused&&!e.ended&&(all||(!e.muted&&e.volume>0))&&e.readyState>2)on.push(e);}
found=on.length;for(i=0;i<on.length;i++){try{on[i].pause();changed++;}catch(x){}}
for(i=0;i<on.length;i++){if(!on[i].paused)playing=true;}return {found:found,changed:changed,playing:playing};}
var can=[];for(i=0;i<n;i++){e=m[i];if(e.paused&&!e.ended&&e.readyState>=1&&(all||(!e.muted&&e.volume>0)))can.push(e);}
found=can.length;if(!found)return {found:0,changed:0,playing:false};
var area=function(el){var r=el.getBoundingClientRect();var w=Math.max(0,Math.min(r.right,window.innerWidth||r.right)-Math.max(r.left,0));var h=Math.max(0,Math.min(r.bottom,window.innerHeight||r.bottom)-Math.max(r.top,0));return w*h;};
var best=can[0],bw=best.currentTime>0,ba=area(best);
for(i=1;i<can.length;i++){var c=can[i],cw=c.currentTime>0,ca=area(c);if((cw&&!bw)||(cw===bw&&ca>ba)){best=c;bw=cw;ba=ca;}}
var p=best.play();if(p&&typeof p.catch==='function')p.catch(function(){});
return {found:found,changed:1,playing:false};
}catch(e){return {found:0,changed:0,playing:false};}})()`;

/**
 * The results a search page shows, for browser.search.v1: every visible link that holds a heading (or sits in one) and does not
 * lead back to the page's own site, in page order, with the text near it as the snippet. The three built-in engines' own
 * layouts only help to find the block and the snippet; a custom engine works from the heading rule alone. It reads the top
 * document, never runs the page's code and never clicks. It returns at once: the caller polls while a page fills late.
 * `reg` is `registrableHost` in core/searchResults.ts (a test keeps them equal); the engines' own redirect addresses
 * (Google /url, DuckDuckGo /l/, Bing /ck/a) stand for another site, so they pass.
 */
export const searchScript = (limit = 8) => {
  const n = Number.isFinite(limit) ? Math.min(10, Math.max(1, Math.floor(limit))) : 8;
  return `(function(){
var MAX=${Math.min(40, n * 3)},HEAD='h1,h2,h3,h4,[role=heading]',INSIDE='h1 a,h2 a,h3 a,h4 a,[role=heading] a,a h1,a h2,a h3,a h4,a [role=heading]';
function reg(h){var p=String(h||'').toLowerCase().split('.').filter(Boolean);if(p.length<=2)return p.join('.');
var l=p[p.length-1],s=p[p.length-2];return p.slice(l.length===2&&s.length<=3?-3:-2).join('.');}
var host=location.hostname,mine=reg(host);
function hidden(n){for(var g=0;n&&g<300;g++){if(n.nodeType===1){try{var c=getComputedStyle(n);if(c.display==='none'||c.visibility==='hidden')return true;}catch(e){}}n=n.parentNode||n.host||null;}return false;}
function txt(n){return String((n.innerText!==undefined?n.innerText:n.textContent)||'').replace(/\\s+/g,' ').trim();}
function leaves(a){var u;try{u=new URL(a.href);}catch(e){return false;}
if(!/^https?:$/.test(u.protocol))return false;
if(reg(u.hostname)!==mine)return true;
return u.pathname==='/url'||/^\\/l\\/?$/.test(u.pathname)||u.pathname==='/ck/a';}
function snippet(a,head,title){var from=a.contains(head)?a:head;
var box=a.closest('article[data-testid=result],li.b_algo');
for(var k=0;!box&&k<4;k++){from=from.parentElement;if(!from)break;
if(from.querySelectorAll(INSIDE).length>1)break;
if(txt(from).length>title.length+10)box=from;}
if(!box)return '';
var hint=box.querySelector('[data-result=snippet],.b_caption p,[data-sncf]');
var t=hint&&txt(hint)?txt(hint):txt(box).replace(title,' ').replace(/\\s+/g,' ').trim();
return t.slice(0,400);}
var as=document.querySelectorAll('a[href]'),out=[];
for(var i=0;i<as.length&&i<2000&&out.length<MAX;i++){var a=as[i];
var head=a.querySelector(HEAD)||a.closest(HEAD);if(!head||!leaves(a)||hidden(a))continue;
var title=txt(head)||txt(a);if(!title)continue;
out.push({title:title.slice(0,300),href:a.href,snippet:snippet(a,head,title)});}
return {host:host,candidates:out,text:txt(document.body||document.documentElement).slice(0,600)};
})()`;
};
