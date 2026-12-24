// The page script behind "Add dates from this page". It only reads, and answers plain data that core/pageDates.ts checks again.
//
// Two kinds of answer. What the page says for machines: its schema.org data (JSON-LD as it stands, microdata), h-event marks and its
// "add to calendar" links. And the lines a person sees that name a day, each with the heading it stands under, because a card says
// "Spring concert" in one box and "12 March" in the next. Month names are the page's own language, from its `lang`, and English.
// Hidden and struck-out words are left out: a deadline that moved is often shown as the old day crossed out beside the new one.
import { DATE_LIMITS as L } from "./pageDates";

export const pageDatesScript = () => `(function(){
var until=Date.now()+${L.ms}, seen=0, late=function(){return Date.now()>until||seen>${L.elements};};
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,INPUT:1,TEXTAREA:1,SELECT:1,BUTTON:1,OBJECT:1,IFRAME:1,VIDEO:1,AUDIO:1,CANVAS:1,SVG:1,NAV:1,S:1,DEL:1,STRIKE:1};
var HEAD='h1,h2,h3,h4,h5,h6,[role="heading"]';
function css(el){return el.ownerDocument.defaultView.getComputedStyle(el);}
function tidy(s){return (s||'').replace(/\\s+/g,' ').trim();}
function esc(s){return s.replace(/[.*+?^$()|[\\]{}\\\\]/g,'\\\\$&');}
var lang=tidy(document.documentElement.lang).slice(0,35);
function months(){
  var out={},langs=['en'];if(lang)langs.push(lang,lang.split('-')[0]);
  langs.forEach(function(l){['long','short'].forEach(function(size){[{month:size},{day:'numeric',month:size}].forEach(function(o){
    for(var m=0;m<12;m++)try{new Intl.DateTimeFormat(l,o).formatToParts(new Date(2024,m,15)).forEach(function(p){
      var w=p.type==='month'?p.value.replace(/\\.$/,''):'';if(w&&!/\\d/.test(w))out[w.toLowerCase()]=1;});}catch(e){}
  });});});
  out.sept=1;
  return Object.keys(out).sort(function(a,b){return b.length-a.length;}).map(esc).join('|');
}
var M='(?<![\\\\p{L}\\\\p{M}])(?:'+months()+')(?![\\\\p{L}\\\\p{M}])';
var DAY=new RegExp([
  '(?<!\\\\d)\\\\d{1,2}(?:st|nd|rd|th|er|º|ª|\\\\.)?(?:\\\\s*[-–—&,/]\\\\s*\\\\d{1,2}(?:st|nd|rd|th|\\\\.)?)*\\\\s*(?:of |de |d\\'|d’)?\\\\s*'+M,
  M+'\\\\.?\\\\s+\\\\d{1,2}(?!\\\\d)',
  '(?<!\\\\d)20\\\\d\\\\d\\\\s*[-/.年]\\\\s*\\\\d{1,2}\\\\s*[-/.月]\\\\s*\\\\d{1,2}(?!\\\\d)',
  '(?<![\\\\d./-])\\\\d{1,2}([./-])\\\\d{1,2}\\\\1(?:20)?\\\\d\\\\d(?![\\\\d./-])',
  '(?<!\\\\d)\\\\d{1,2}月\\\\d{1,2}日',
  '\\\\b(?:tomorrow|(?:next|this|coming)\\\\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\\\b'
].join('|'),'iu');
var CLOCK=/\\d\\s*[:h]\\s*\\d\\d|\\d\\.\\d\\d\\s*(?:uhr|h\\b)|\\d\\s*(?:[ap]\\.?m\\b|uhr\\b|h\\b)|\\b(?:noon|midnight)\\b/i;
var EVERY=/\\b(?:every|each)\\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b|\\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\\b/i;
function names(s){return DAY.test(s)||(EVERY.test(s)&&CLOCK.test(s));}

// ---- the lines a person sees
var lines=[],buf='',boxes=[],row=0,heads=[];
function flush(el){
  var t=tidy(buf).replace(/\\s+,/g,',').replace(/(?:, )+/g,', ').replace(/^, |,$/g,'');buf='';
  if(t)lines.push({t:t.slice(0,${L.line}*2),el:el});
}
/** A <time> says its day exactly in its attribute; what it shows may be only "in 3 days", or a day without its year. */
function timeWords(el){
  var a=tidy(el.getAttribute('datetime')),shown=tidy(el.textContent);
  var m=/^(\\d{4}-\\d\\d-\\d\\d)(?:[T ](\\d\\d:\\d\\d)(?::\\d\\d(?:\\.\\d+)?)?\\s*(Z|[+-]\\d\\d:?\\d\\d)?)?$/.exec(a);
  if(!m)return null;
  if(m[2]&&!(m[2]==='00:00'&&!CLOCK.test(shown)))return m[1]+'T'+m[2]+(m[3]||'');
  var c=CLOCK.test(shown)&&DAY.test(shown)?shown.replace(new RegExp(DAY.source,'giu'),' ').replace(/(?<!\\d)20\\d\\d(?!\\d)/g,' '):'';
  c=tidy(c).replace(/^[\\s,.–—-]+/,'');return m[1]+(c?' '+c:'');
}
function go(el,box,depth){
  if(depth>80||late())return;
  var kids=el.shadowRoot?el.shadowRoot.childNodes:el.tagName==='SLOT'&&el.assignedNodes&&el.assignedNodes().length?el.assignedNodes():el.childNodes;
  var mine=css(el),across=/flex|grid/.test(mine.display);
  for(var i=0;i<kids.length;i++){
    var k=kids[i];
    if(k.nodeType===3){if(mine.visibility!=='hidden')buf+=k.nodeValue;continue;}
    if(k.nodeType!==1||SKIP[k.tagName.toUpperCase()])continue;
    seen++;
    if(k.tagName==='BR'){if(row)buf+=' ';else flush(box);continue;}
    if(k.hidden||k.getAttribute('aria-hidden')==='true')continue;
    var s=css(k);if(s.display==='none'||/line-through/.test(s.textDecorationLine||s.textDecoration||''))continue;
    if(k.tagName==='TIME'){var w=timeWords(k);if(w){buf+=' '+w+' ';continue;}}
    if(k.matches(HEAD))heads.push(k);
    var inline=/^(inline|contents|ruby)/.test(s.display)&&!across;
    if(inline){go(k,box,depth+1);continue;}
    if(row){buf+=k.tagName==='TD'||k.tagName==='TH'?', ':' ';go(k,box,depth+1);buf+=' ';continue;}
    // A short table row is one line, and so is a term with what stands beside it.
    if(k.tagName==='TR'&&(k.textContent||'').length<=${L.line}){flush(box);row++;go(k,k,depth+1);row--;flush(k);continue;}
    if(k.tagName==='DD'){flush(box);var p=lines[lines.length-1],dt=p&&p.el&&p.el.tagName==='DT'&&!names(p.t)?p.t:'';if(dt)buf=dt.replace(/:$/,'')+': ';go(k,k,depth+1);flush(k);continue;}
    flush(box);go(k,k,depth+1);flush(k);
  }
}
function after(a,b){return !!(a.compareDocumentPosition(b)&4);}
/** What the line is about: the heading of the smallest box round it that has one, else the one link, bold word or label in a small box. */
function above(line,at){
  var box=line.el;
  for(var a=box,up=0;a&&a!==document.documentElement&&up<8;a=a.parentElement||(a.getRootNode&&a.getRootNode().host)||null,up++){
    var hs=heads.filter(function(h){return h!==box&&a.contains(h)&&!h.contains(box);});
    if(hs.length){
      var before=hs.filter(function(h){return after(h,box);});
      var h=before.length?before[before.length-1]:hs[0];
      // A heading that comes after belongs to the line only in a box of its own, as on a card that begins with its day.
      return before.length||(hs.length===1&&a!==document.body)?tidy(h.textContent):'';
    }
    if(up&&up<4&&(a.textContent||'').length<${L.line}){
      var bold=Array.prototype.filter.call(a.querySelectorAll('a,strong,b'),function(x){var t=tidy(x.textContent);return !box.contains(x)&&t.length>2&&t.length<=${L.name}&&/\\p{L}{2}/u.test(t)&&!names(t);});
      if(bold.length===1)return tidy(bold[0].textContent);
      var p=lines[at-1];
      if(p&&p.el&&a.contains(p.el)&&p.t.length<=${L.name}&&line.t.indexOf(p.t)!==0&&!names(p.t)&&!CLOCK.test(p.t))return p.t;
    }
  }
  return '';
}
function near(a,b){if(!a||!b)return false;for(var n=a,i=0;n&&i<3;i++,n=n.parentElement)if(n!==document.body&&n.contains(b))return true;return false;}

// ---- what the page says for machines
function abs(h){try{return new URL(h,document.baseURI).href;}catch(e){return '';}}
function said(el){
  if(!el)return '';
  var v=el.getAttribute('content')||el.getAttribute('datetime')||(el.tagName==='ABBR'||el.classList.contains('value-title')?el.getAttribute('title'):'')||'';
  return tidy(v||(el.tagName==='LINK'||el.tagName==='A'&&el.hasAttribute('itemprop')&&!tidy(el.textContent)?el.getAttribute('href'):el.textContent)).slice(0,500);
}
function own(root,name){
  var all=root.querySelectorAll('[itemprop~="'+name+'"]');
  for(var i=0;i<all.length&&i<200;i++){var p=all[i].parentElement;while(p&&p!==root&&!p.hasAttribute('itemscope'))p=p.parentElement;if(p===root)return all[i];}
  return null;
}
function marked(){
  var out=[],all=document.querySelectorAll('[itemscope][itemtype*="schema.org/"]');
  for(var i=0;i<all.length&&out.length<${L.events}&&!late();i++){
    var el=all[i],start=own(el,'startDate');if(!start)continue;
    var place=own(el,'location'),pn=place&&(own(place,'name')||place),link=own(el,'url'),state=own(el,'eventStatus');
    out.push({name:said(own(el,'name')),startDate:said(start),endDate:said(own(el,'endDate')),location:said(pn),url:link?abs(link.getAttribute('href')||said(link)):'',eventStatus:state?(state.getAttribute('href')||said(state)):''});
  }
  var h=document.querySelectorAll('.h-event,.vevent');
  for(var j=0;j<h.length&&out.length<${L.events}&&!late();j++){
    var one=function(sel){return h[j].querySelector(sel);},s=one('.dt-start,.dtstart');if(!s)continue;
    var u=one('a.u-url,a.url');
    out.push({name:said(one('.p-name,.summary')),startDate:said(s),endDate:said(one('.dt-end,.dtend')),location:said(one('.p-location,.location')),url:u?abs(u.getAttribute('href')):''});
  }
  return out;
}
var ld=[],size=0,links=[],written='',failed=false;
try{
  Array.prototype.forEach.call(document.querySelectorAll('script[type="application/ld+json" i]'),function(s){
    var t=s.textContent||'';if(t.length>${L.jsonOne}||size+t.length>${L.json}||ld.length>=40)return;size+=t.length;ld.push(t);
  });
  Array.prototype.forEach.call(document.querySelectorAll('a[href*="calendar.google.com/"],a[href*="google.com/calendar/"],a[href*="outlook.live.com/"],a[href*="outlook.office.com/"]'),function(a){if(links.length<${L.links}&&a.href.length<=8000)links.push(a.href);});
  var w=document.querySelector('meta[property="article:published_time"],meta[name="date" i],meta[itemprop="datePublished"],[itemprop~="datePublished"]');
  written=said(w).slice(0,40);
}catch(e){}
var items=[];try{items=marked();}catch(e){}
try{go(document.body,document.body,0);flush(document.body);}catch(e){failed=!ld.length&&!items.length;}
var found=[];
for(var i=0;i<lines.length&&found.length<${L.lines};i++){
  var x=lines[i];if(!names(x.t))continue;
  var text=x.t,k=i+1,n=lines[k];
  // "January 29" and ", 2027" in boxes of their own, and the weekday before them.
  if(!/20\\d\\d/.test(text)&&n&&/^,?\\s*20\\d\\d$/.test(n.t)&&near(x.el,n.el)){text+=' '+n.t.replace(/^,?\\s*/,'');n=lines[++k];}
  // "Fri 12 March" in one box and "19:00 to 22:00" in the next.
  if(!CLOCK.test(text)&&n&&n.t.length<=60&&CLOCK.test(n.t)&&!names(n.t)&&near(x.el,n.el))text+=', '+n.t;
  if(text.length>${L.line}){
    // Of a long paragraph only the sentences that name a day.
    text.split(/(?<=[.!?])\\s+(?=\\p{Lu})/u).forEach(function(part){if(names(part)&&found.length<${L.lines})found.push({text:part.slice(0,${L.line}),under:above(x,i).slice(0,${L.name})});});
    continue;
  }
  found.push({text:text,under:above(x,i).slice(0,${L.name})});
}
return {url:location.href,lang:lang,written:written,ld:ld,items:items,links:links,lines:found,late:late(),failed:failed};
})()`;
