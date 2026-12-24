// The page scripts behind "Fill in with my details": read the form, fill the fields the person ticked, and empty them again. Each
// is one expression that answers plain data, checked again by core/formFields.ts and here.
//
// What is read is what each field asks for, never what is typed in it: only that something is. A field counts as seen when a person
// could look at it, because a form that hides extra fields to collect more is an old trick. A frame of another site cannot be reached
// at all, and one that only shares a parent domain is left out. Values go in through the page's own setter, with the events a site
// listens to, and while that runs the page cannot send the form. Nothing of Mini's stays in the page: a field is found again by what
// it is (`key`), not by a mark, and is filled in only if it still asks for what the person was shown (`asks`).
//
// These run among the page's own scripts, so a page made to can read whatever they hold. That is why an order holds only what the
// person ticked, why a frame or a page of another site gets no order, and why Mini never says that a page sent nothing.
import { FORM_LIMITS as L, type PageForm, type PlanRow } from "./formFields";

const lit = (v: unknown) => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Walks the page's own document, its open shadow roots and its same-site frames. `all`: [{el, win, key, form, framed}]. */
const COLLECT = String.raw`
var until=Date.now()+${L.ms},all=[],forms=[],keys={},frames=[];
var TYPES={text:1,email:1,tel:1,number:1,password:1};
function words(s,max){return String(s||'').replace(/\s+/g,' ').trim().slice(0,max);}
function group(el,doc){var f=el.form||doc,i=forms.indexOf(f);return i<0?forms.push(f)-1:i;}
function walk(root,doc,win,path,depth){
  var els=root.querySelectorAll('*');
  for(var i=0;i<els.length&&all.length<${L.fields}&&Date.now()<until;i++){
    var el=els[i],tag=el.tagName;
    if(el.shadowRoot&&depth<8)walk(el.shadowRoot,doc,win,path,depth+1);
    if((tag==='IFRAME'||tag==='FRAME')&&depth<3){
      var d=null;try{d=el.contentDocument;}catch(e){}
      if(d&&d.body&&d.defaultView&&d.defaultView.origin===window.origin){frames.push([d.defaultView,el]);walk(d,d,d.defaultView,path+'f'+i+'/',depth+1);}
      continue;
    }
    if(tag!=='INPUT'&&tag!=='SELECT'&&tag!=='TEXTAREA')continue;
    if(tag==='INPUT'&&!TYPES[el.type])continue;
    // A list that is off may be waiting for the country; a box that is off is not for typing.
    if((tag!=='SELECT'&&el.matches(':disabled'))||el.readOnly)continue;
    var k=JSON.stringify([path,tag,el.type,words(el.name,90),words(el.id,90),words(el.getAttribute('autocomplete'),60)]).slice(0,360);
    keys[k]=(keys[k]||0)+1;
    all.push({el:el,win:win,key:k+'#'+keys[k],form:group(el,doc)});
  }
}
function up(n){return n.assignedSlot||n.parentNode||n.host||null;}
function closed(cs){
  return cs.display==='none'||cs.contentVisibility==='hidden'||/opacity\(0?(\.0\d*|\.1[0-4]\d*)?%?\)/.test(cs.filter||'')||/^(rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)|rect\(1px,? 1px,? 1px,? 1px\))$/.test(cs.clip||'')||/^(inset\((5\d|[6-9]\d|100)(\.\d+)?%|inset\([^)]*\b100(\.0+)?%|circle\(0|polygon\(0(px|%)? 0(px|%)?(, 0(px|%)? 0(px|%)?)*\))/.test(cs.clipPath||'');
}
/** Whether a person could see this field, by scrolling to it if need be. */
function seen(el,win){
  var doc=el.ownerDocument,r=el.getBoundingClientRect(),own=win.getComputedStyle(el);
  if(r.width<12||r.height<8||/hidden|collapse/.test(own.visibility)||parseFloat(own.fontSize)<4)return false;
  var box={l:r.left,t:r.top,r:r.right,b:r.bottom},clear=1;
  for(var n=el,g=0;n&&g<400;g++,n=up(n)){
    if(n.nodeType!==1)continue;
    var cs=n===el?own:win.getComputedStyle(n);
    if(closed(cs)||n.hasAttribute('inert')||n.getAttribute('aria-hidden')==='true')return false;
    var o=parseFloat(cs.opacity);if(o>=0)clear*=o;
    if(clear<0.15)return false;
    if(n===el||n===doc.body||n===doc.documentElement)continue;
    var x=cs.overflowX||'visible',y=cs.overflowY||'visible';if(x==='visible'&&y==='visible')continue;
    var b=n.getBoundingClientRect();
    if(/auto|scroll/.test(x+y)){
      // It can be scrolled to, unless it lies before the start; from here on it is where the scrolling box is.
      if(box.r-b.left+n.scrollLeft<=4||box.b-b.top+n.scrollTop<=4)return false;
      box={l:b.left,t:b.top,r:b.right,b:b.bottom};
    }else box={l:Math.max(box.l,b.left),t:Math.max(box.t,b.top),r:Math.min(box.r,b.right),b:Math.min(box.b,b.bottom)};
    if(box.r-box.l<8||box.b-box.t<6)return false;
  }
  if(box.r+win.scrollX<=4||box.b+win.scrollY<=4||(win.innerWidth>0&&box.l+win.scrollX>=win.innerWidth*2))return false;
  // Where it is on the screen now, nothing may lie over it.
  var h=(r.top+r.bottom)/2,tried=0,at=[(r.left+r.right)/2,r.left+Math.min(8,r.width/4),r.right-Math.min(8,r.width/4)];
  if(h<0||h>=win.innerHeight||!doc.elementFromPoint)return true;
  for(var i=0;i<3;i++){
    if(at[i]<0||at[i]>=win.innerWidth)continue;
    var e=doc.elementFromPoint(at[i],h);
    for(var s=0;e&&e.shadowRoot&&s<8;s++){var in_=e.shadowRoot.elementFromPoint(at[i],h);if(!in_||in_===e)break;e=in_;}
    if(!e)continue;
    tried++;
    if(e===el||el.contains(e))return true;
    for(var L_=el.labels||[],j=0;j<L_.length;j++)if(L_[j]===e||L_[j].contains(e))return true;
    if(own.pointerEvents==='none'&&e.contains(el))return true;
  }
  return !tried;
}
function shown(f){
  if(!seen(f.el,f.win))return false;
  for(var w=f.win,g=0;w!==window&&g<4;g++){var hit=null;for(var i=0;i<frames.length;i++)if(frames[i][0]===w)hit=frames[i][1];if(!hit)return false;w=hit.ownerDocument.defaultView;if(!seen(hit,w))return false;}
  return true;
}
function said(n,depth){
  var out='';
  for(var c=n.firstChild;c&&out.length<400;c=c.nextSibling){
    if(c.nodeType===3)out+=c.nodeValue;
    else if(c.nodeType===1&&depth<8&&!/^(SELECT|TEXTAREA|INPUT|SCRIPT|STYLE|BUTTON|NOSCRIPT|TEMPLATE)$/.test(c.tagName)&&n.ownerDocument.defaultView.getComputedStyle(c).display!=='none')out+=' '+said(c,depth+1)+' ';
  }
  return out;
}
function label(el){
  var s='',root=el.getRootNode();
  for(var i=0,ls=el.labels||[];i<ls.length&&i<3;i++)s+=' '+said(ls[i],0);
  if(!/\S/.test(s))(el.getAttribute('aria-labelledby')||'').split(/\s+/).slice(0,3).forEach(function(id){var e=id&&root.getElementById&&root.getElementById(id);if(e)s+=' '+said(e,0);});
  if(!/\S/.test(s))s=el.getAttribute('aria-label')||'';
  if(!/\S/.test(s)){
    var p=el.previousElementSibling||(el.closest('td')&&el.closest('td').previousElementSibling);
    if(p&&!p.querySelector('input,select,textarea')&&!/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(p.tagName)){var t=words(said(p,0),200);if(t.length<=60)s=t;}
  }
  return words(s||el.title,${L.words});
}
/** What a field asks for, as the person is shown it: compared with core/formFields.ts's cleaned words, so cleaned the same way. */
function asks(el){return (label(el)||words(el.placeholder,${L.words})).replace(/[\p{Cc}\p{Cf}]/gu,'').trim();}
function plain(o){return words(o.text,${L.optionWords});}
function preset(el){for(var i=0;i<el.options.length;i++){var o=el.options[i];if(o.defaultSelected)return o.value===''||o.disabled?-1:i;}return -1;}
function usual(el){for(var i=0;i<el.options.length;i++)if(el.options[i].defaultSelected)return i;return 0;}
function filled(el){return el.tagName==='SELECT'?el.selectedIndex>=0&&el.selectedIndex!==usual(el)&&el.value!=='':/\S/.test(el.value);}
`;

export const readFormScript = () => `(function(){try{${COLLECT}${String.raw`
walk(document,document,window,'',0);
var a=document.activeElement;
for(var g=0;a&&g<8;g++){var d=null;try{d=a.contentDocument;}catch(e){}var next=(a.shadowRoot&&a.shadowRoot.activeElement)||(d&&d.activeElement);if(!next)break;a=next;}
var at=-1,out=[];
for(var i=0;i<all.length;i++){
  var f=all[i],el=f.el;if(el===a)at=f.form;
  var one={key:f.key,tag:el.tagName.toLowerCase(),type:el.type||'',autocomplete:words(el.getAttribute('autocomplete'),${L.words}),name:words(el.name,${L.words}),id:words(el.id,${L.words}),
    label:label(el),placeholder:words(el.placeholder,${L.words}),max:el.maxLength>0?el.maxLength:0,filled:filled(el),seen:shown(f),off:el.matches(':disabled'),form:f.form,preset:-1,options:[]};
  if(el.tagName==='SELECT'&&el.multiple)continue;
  if(el.tagName==='SELECT'){one.preset=preset(el);for(var j=0;j<el.options.length&&j<${L.options};j++)one.options.push([words(el.options[j].value,${L.optionWords}),plain(el.options[j])]);}
  out.push(one);
}
return {url:location.href,lang:document.documentElement.lang||'',fields:out,at:at};
`}}catch(e){return null;}})()`;

/** Set a value as typing would, for the page to notice. */
const WRITE = `
function tell(f){f.el.dispatchEvent(new f.win.Event('input',{bubbles:true,composed:true}));f.el.dispatchEvent(new f.win.Event('change',{bubbles:true}));}
function put(f,text){
  var P=f.el.tagName==='TEXTAREA'?f.win.HTMLTextAreaElement:f.win.HTMLInputElement,d=Object.getOwnPropertyDescriptor(P.prototype,'value');
  if(d&&d.set)d.set.call(f.el,text);else f.el.value=text;
}
function find(key){for(var i=0;i<all.length;i++)if(all[i].key===key)return all[i];return null;}
/** Run with every way to send a form shut. Answers whether the page tried. */
function unsent(work){
  var tried=false,stop=function(e){tried=true;e.preventDefault();e.stopImmediatePropagation();},no=function(){tried=true;},docs=[document],shut=[];
  for(var i=0;i<frames.length;i++)docs.push(frames[i][0].document);
  docs.forEach(function(d){d.defaultView.addEventListener('submit',stop,true);});
  // On the kind of thing a form is, so that a form made meanwhile, or a call past the form's own method, is stopped as well.
  docs.forEach(function(d){var F=d.defaultView.HTMLFormElement.prototype;['submit','requestSubmit'].forEach(function(n){try{var was=Object.getOwnPropertyDescriptor(F,n);if(!was)return;Object.defineProperty(F,n,{value:no,configurable:true,writable:true});shut.push([F,n,was]);}catch(e){}});});
  try{work();}finally{
    docs.forEach(function(d){d.defaultView.removeEventListener('submit',stop,true);});
    shut.forEach(function(s){try{Object.defineProperty(s[0],s[1],s[2]);}catch(e){}});
  }
  return tried;
}
`;
const samePage = (url: string) => `if(location.href.replace(/#.*$/,'')!==${lit(url.replace(/#.*$/, ""))})return null;`;

export interface FillOrder { key: string; /** What the field asked for when the person was shown it. */ asks: string; texts: string[]; option?: { at: number; text: string } }

/** What to put where, for one row of the list drawn from `form`. */
export function fillOrder(r: PlanRow, form: PageForm): FillOrder {
  const f = form.fields.find((x) => x.key === r.key);
  return { key: r.key, asks: f?.label || f?.placeholder || "", texts: r.texts, ...(r.option !== undefined ? { option: { at: r.option, text: f?.options[r.option]?.text ?? "" } } : {}) };
}

/**
 * `before`: after this moment (`Date.now()`) nothing is filled in, because the app has stopped waiting and said so. Every field is
 * found and checked before the first is written: choosing a country may well rename the postcode's.
 */
export const fillFormScript = (url: string, orders: readonly FillOrder[], before?: number) => `(function(){try{${samePage(url)}${before === undefined ? "" : `if(Date.now()>${before})return null;`}${COLLECT}${WRITE}
walk(document,document,window,'',0);
var orders=${lit(orders)},done=[],to=orders.map(function(o){var f=find(o.key);return f&&asks(f.el)===o.asks?f:null;}),held=unsent(function(){
  orders.forEach(function(o,n){
    var f=to[n],el=f&&f.el;
    if(!el||el.type==='password'||el.matches(':disabled')||!shown(f)||filled(el))return;
    if(el.tagName==='SELECT'){
      var at=o.option&&el.options[o.option.at]&&plain(el.options[o.option.at])===o.option.text?o.option.at:-1,was=el.selectedIndex;
      if(at<0)return;
      el.selectedIndex=at;tell(f);done.push([f,was]);return;
    }
    for(var i=0;i<o.texts.length;i++){put(f,o.texts[i]);var v=el.validity;if(!v||!(v.patternMismatch||v.typeMismatch||v.badInput||v.tooLong))break;if(i===o.texts.length-1)put(f,o.texts[0]);}
    tell(f);done.push([f,-1]);
  });
});
return {held:held,done:done.map(function(d){return {key:d[0].key,now:String(d[0].el.value).slice(0,2000),was:d[1]};})};
}catch(e){return null;}})()`;

export interface Filled { key: string; /** What the field held once the page had seen it. */ now: string; /** For a list: the choice before. */ was: number }

export const emptyFormScript = (url: string, items: readonly Filled[]) => `(function(){try{${samePage(url)}${COLLECT}${WRITE}
walk(document,document,window,'',0);
var items=${lit(items)},emptied=0,left=0;
function bare(s){return String(s).toLowerCase().replace(/[\\s().,\\/+-]/g,'');}
unsent(function(){
  items.forEach(function(o){
    var f=find(o.key);if(!f){left++;return;}
    if(f.el.value===''){emptied++;return;}
    if(bare(f.el.value)!==bare(o.now)){left++;return;}
    if(f.el.tagName==='SELECT')f.el.selectedIndex=o.was;else put(f,'');
    tell(f);emptied++;
  });
});
return {emptied:emptied,left:left};
}catch(e){return null;}})()`;

export function readFilled(raw: unknown): { held: boolean; done: Filled[] } | null {
  const r = raw as { held?: unknown; done?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.done)) return null;
  const done = (r.done as unknown[]).slice(0, L.fields).flatMap((d) => {
    const x = d as Partial<Filled> | null;
    return x && typeof x.key === "string" && typeof x.now === "string" ? [{ key: x.key.slice(0, L.key), now: x.now, was: Number.isInteger(x.was) ? (x.was as number) : -1 }] : [];
  });
  return { held: r.held === true, done };
}
export function readEmptied(raw: unknown): { emptied: number; left: number } | null {
  const r = raw as { emptied?: unknown; left?: unknown } | null;
  return r && typeof r === "object" && Number.isInteger(r.emptied) && Number.isInteger(r.left) ? { emptied: r.emptied as number, left: r.left as number } : null;
}
