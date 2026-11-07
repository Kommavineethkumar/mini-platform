// Scripts evaluated inside pages (host.webview eval). Each is an expression that returns JSON-serialisable data.
// User-provided values are embedded as JSON literals only.

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Text and links of the page, bounded. */
export const readScript = (maxText = 60000) => `(function(){
var t=(document.body?document.body.innerText:'')||'';
var out=[];var as=document.querySelectorAll('a[href]');
for(var i=0;i<as.length&&out.length<100;i++){var a=as[i];var h=a.href;if(!/^https?:/i.test(h))continue;
var s=(a.innerText||a.getAttribute('aria-label')||a.title||'').replace(/\\s+/g,' ').trim();if(!s)continue;out.push({text:s.slice(0,200),href:h});}
return {url:location.href,title:document.title||'',text:t.length>${maxText}?t.slice(0,${maxText}):t,links:out};
})()`;

/** Highlight overlay in the agent's colour, used by click/type so the person sees where it acts. */
const MARK = `function mark(el,label){try{var r=el.getBoundingClientRect();var d=document.createElement('div');
d.setAttribute('data-mini-agent','1');
d.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #db660f;border-radius:6px;box-shadow:0 0 0 3px rgba(219,102,15,.18);left:'+(r.left-3)+'px;top:'+(r.top-3)+'px;width:'+(r.width+6)+'px;height:'+(r.height+6)+'px;transition:opacity .3s';
var l=document.createElement('div');l.textContent=label;l.style.cssText='position:absolute;left:-2px;top:-20px;background:#db660f;color:#fff;font:600 10.5px -apple-system,sans-serif;padding:1px 6px;border-radius:4px;white-space:nowrap';
d.appendChild(l);document.documentElement.appendChild(d);setTimeout(function(){d.style.opacity='0';setTimeout(function(){d.remove();},350);},1400);}catch(e){}}`;

/** Find an element by CSS selector or by visible text (smallest interactive match first). */
const LOCATE = `function locate(sel,text){
if(sel){try{return document.querySelector(sel);}catch(e){return null;}}
if(!text)return null;var want=text.replace(/\\s+/g,' ').trim().toLowerCase();
function label(e){return ((e.innerText||e.value||e.getAttribute('aria-label')||e.title||'')+'').replace(/\\s+/g,' ').trim().toLowerCase();}
var groups=['a,button,[role=button],[role=link],[role=tab],[role=menuitem],input[type=submit],input[type=button],summary,label','*'];
for(var g=0;g<groups.length;g++){var els=document.querySelectorAll(groups[g]);var exact=null,part=null,partLen=1e9;
for(var i=0;i<els.length;i++){var e=els[i];var r=e.getBoundingClientRect();if(!r.width||!r.height)continue;var l=label(e);if(!l)continue;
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

export const clearFindScript = `(function(){try{window.getSelection().removeAllRanges();}catch(e){}return true;})()`;

/** Reads title and href for sync after navigation events that lack them. */
export const pageInfoScript = `({url:location.href,title:document.title||''})`;

/** The page's icon as a small data URL, read with a synchronous request from inside the page (so it works with the page's own cookies). */
export const faviconScript = `(function(){
try{
var l=document.querySelector('link[rel~="icon"],link[rel="shortcut icon"]')||document.querySelector('link[rel="apple-touch-icon"]');
var href=l&&l.href?l.href:(location.origin+'/favicon.ico');
if(/^data:image\\//i.test(href))return {data:href.slice(0,12000)};
if(!/^https?:/i.test(href))return {};
var x=new XMLHttpRequest();x.open('GET',href,false);x.overrideMimeType('text/plain; charset=x-user-defined');x.send();
if(x.status!==200)return {};
var t=x.responseText;if(!t||t.length>6000)return {};
var ct=((x.getResponseHeader('content-type')||'').split(';')[0]||'').trim().toLowerCase();
if(ct.indexOf('image/')!==0)return {};
var b='';for(var i=0;i<t.length;i++)b+=String.fromCharCode(t.charCodeAt(i)&255);
return {mime:ct,b64:btoa(b)};
}catch(e){return {};}
})()`;

/** True while a playing, unmuted video or audio element is in the page. */
export const audibleScript = `(function(){var m=document.querySelectorAll('video,audio');for(var i=0;i<m.length;i++){var e=m[i];if(!e.paused&&!e.ended&&!e.muted&&e.volume>0&&e.readyState>2)return true;}return false;})()`;

/** True when the page's visible text contains `text` (case-insensitive); the cheap check `browser.wait_for` repeats. */
export const hasTextScript = (text: string) => `(function(){var t=${lit(text)}.toLowerCase();var h=((document.body&&document.body.innerText)||'').toLowerCase();return h.indexOf(t)>=0;})()`;

/** The size of the visible page in CSS pixels, to scroll its middle. */
export const viewportScript = `({w:window.innerWidth||0,h:window.innerHeight||0})`;
