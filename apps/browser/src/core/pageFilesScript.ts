// The page scripts behind "Save files from this page" (core/pageFiles.ts checks what they answer). The first only reads. The second
// asks the page's own site about its files, one short question each (HEAD) with the page's own sign-in, so the list can say a type
// and a size. The built-in engine does not wait for a promise, so the answers are collected on the page and fetched a little later.
import { FILE_LIMITS as L, PICTURE_MIN } from "./pageFiles";

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029").replace(/</g, "\\u003c");

/** The page's links that look like files, its players' files and its larger pictures. Open shadow roots and frames of the same site too. */
export const pageFilesScript = () => `(function(){
var until=Date.now()+${L.ms},left=${L.bytes},links=[],pics=[],more=0,later=0,seen=0,had={};
var PAGE=/\\.(?:x?html?|shtml|php\\d?|phtml|aspx?|jspx?|do|cgi|cfm)$/i,EXT=/[^\\/.]\\.[a-z0-9]{1,12}$/i;
function late(){return Date.now()>until;}
function short(s,n){return (s||'').slice(0,n*4).replace(/\\s+/g,' ').trim().slice(0,n);}
function looks(a){
  if(!/^https?:$/.test(a.protocol))return false;
  if(a.hasAttribute('download')||/^(?:application|audio|video|image)\\//.test(a.type||''))return true;
  var p=a.pathname||'';if(EXT.test(p)&&!PAGE.test(p))return true;
  return /[=\\/][^=&\\/?#]*\\.[a-z0-9]{2,5}(?:&|$)/i.test(a.search||'');
}
function words(a){
  var s=short(a.innerText!==undefined?a.innerText:'',${L.words})||short(a.textContent,${L.words})||short(a.getAttribute('aria-label'),${L.words})||short(a.title,${L.words});
  if(!s){var i=a.querySelector('img[alt]');s=i?short(i.alt,${L.words}):'';}
  return s;
}
function near(a){
  var box=a.closest('li,tr,p,dd,figure,td')||a.parentElement;
  if(!box)return '';
  var t=box.textContent||'';if(t.length>400)return '';
  var n=0,all=box.querySelectorAll('a[href]');for(var i=0;i<all.length&&n<2;i++)if(looks(all[i]))n++;
  return n===1?short(t,300):'';
}
function put(list,row,key){
  if(had[key]>2)return;
  var cost=JSON.stringify(row).length*2;
  if(links.length+pics.length>=${L.files}*2||cost>left){if(!had[key])more++;had[key]=9;return;}
  had[key]=(had[key]||0)+1;left-=cost;list.push(row);
}
function bytes(src){try{var e=performance.getEntriesByName(src)[0];return e&&e.encodedBodySize||0;}catch(x){return 0;}}
function walk(root,depth){
  var els=root.querySelectorAll('*');
  for(var i=0;i<els.length&&seen<${L.elements}&&!late();i++){
    seen++;var el=els[i],tag=el.tagName;
    if(depth<6&&el.shadowRoot)walk(el.shadowRoot,depth+1);
    if((tag==='A'||tag==='AREA')&&el.hasAttribute('href')){
      if(looks(el))put(links,[el.href,words(el),el.getAttribute('download')||'',el.type||'',near(el),el.hasAttribute('download')?1:0],el.href);
    }else if(tag==='AUDIO'||tag==='VIDEO'||(tag==='SOURCE'&&el.parentNode&&/^(AUDIO|VIDEO)$/.test(el.parentNode.tagName))){
      var m=el.src||'',b=tag==='SOURCE'?el.parentNode:el;
      if(/^https?:/i.test(m)&&/\\.[a-z0-9]{2,5}(?:[?#]|$)/i.test(m)&&!/\\.m3u8|\\.mpd/i.test(m))put(links,[m,short(b.getAttribute('aria-label')||b.title,${L.words}),'',el.type||'','',0],m);
    }else if(tag==='IMG'){
      var s=el.currentSrc||el.src||'';
      if(!el.complete||!el.naturalWidth){if(el.loading==='lazy'&&!el.complete)later++;continue;}
      if(!/^https?:/i.test(s)||Math.min(el.naturalWidth,el.naturalHeight)<${PICTURE_MIN.side}||el.naturalWidth*el.naturalHeight<${PICTURE_MIN.area})continue;
      var up=el.closest('a[href]');
      // A picture that links to the larger one: the link is listed already, with this picture's words.
      if(up&&looks(up)&&/\\.(?:png|jpe?g|gif|webp|avif|tiff?|svg)$/i.test(up.pathname))continue;
      var cap=el.closest('figure');cap=cap&&cap.querySelectorAll('img').length===1&&cap.querySelector('figcaption');
      put(pics,[s,short(el.alt,${L.words})||short(cap&&cap.textContent,${L.words})||short(el.title,${L.words}),el.naturalWidth,el.naturalHeight,bytes(s)],s);
    }else if((tag==='IFRAME'||tag==='FRAME')&&depth<3){var d=null;try{d=el.contentDocument;}catch(e){}if(d&&d.body)walk(d,depth+1);}
  }
}
try{walk(document,0);}catch(e){if(!links.length&&!pics.length)return {url:location.href,failed:true};}
return {url:location.href,links:links,pictures:pics,more:more,later:later};
})()`;

/** Ask the page's own site about these files, `atOnce` at a time. `key` names where the answers wait on the page. */
export const askFactsScript = (key: string, asks: { id: number; url: string }[], atOnce = 3) => `(function(){
var KEY=${lit(key)},list=${lit(asks.map((a) => [a.id, a.url]))},box={rows:[],done:false},n=0,busy=0,stop=typeof AbortController==='function'?new AbortController():null;
box.stop=function(){list=[];if(stop)stop.abort();};
Object.defineProperty(window,KEY,{value:box,configurable:true,enumerable:false});
function next(){
  while(busy<${Math.max(1, Math.floor(atOnce))}&&n<list.length)one(list[n++]);
  if(!busy&&n>=list.length)box.done=true;
}
function one(a){
  busy++;
  var over=function(){busy--;next();};
  try{
    fetch(a[1],{method:'HEAD',credentials:'same-origin',redirect:'follow',signal:stop?stop.signal:undefined}).then(function(r){
      box.rows.push([a[0],r.status,r.headers.get('content-type')||'',r.headers.get('content-encoding')?'':r.headers.get('content-length')||'',(r.headers.get('content-disposition')||'').slice(0,1000)]);
    }).then(over,over);
  }catch(e){over();}
}
next();return true;
})()`;
/** The answers so far; the page keeps nothing once they are all in. */
export const takeFactsScript = (key: string) => `(function(){var K=${lit(key)},b=window[K];if(!b)return {rows:[],done:true};var r={rows:b.rows.splice(0),done:b.done};if(b.done)delete window[K];return r;})()`;
export const stopFactsScript = (key: string) => `(function(){var K=${lit(key)},b=window[K];if(b){b.stop();delete window[K];}return true;})()`;
