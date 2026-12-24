// The page script behind "Get a table from this page". It only reads, and answers plain data that core/pageTables.ts checks again.
//
// It answers what the person can see: hidden rows, columns and words are left out, and so is anything typed into a field. Two kinds of
// table count: HTML tables, and tables built from ARIA roles (role=table, grid or treegrid), which many sites draw with plain boxes.
// Cells are sent with the spans the page gave them; laying them out in a grid is core/pageTables.ts's job, where it can be tested.
import { TABLE_LIMITS as L } from "./pageTables";

/**
 * Every table on the page, with what tells a table of facts from one used for layout: a table inside another keeps the inner one
 * unless the outer has header cells of its own. Open shadow roots and frames of the same site are searched too.
 * `L.bytes` keeps the whole answer under what an engine will send back (1 MiB); a table that does not fit is cut and says so.
 */
export const pageTablesScript = () => `(function(){
var until=Date.now()+${L.ms}, left=${L.bytes}, late=function(){return Date.now()>until;};
var CONTAINER='table,[role="table"],[role="grid"],[role="treegrid"]';
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,INPUT:1,TEXTAREA:1,OBJECT:1,IFRAME:1,VIDEO:1,AUDIO:1,CANVAS:1,DATALIST:1};
var SUPER={'0':'\\u2070','1':'\\u00b9','2':'\\u00b2','3':'\\u00b3','4':'\\u2074','5':'\\u2075','6':'\\u2076','7':'\\u2077','8':'\\u2078','9':'\\u2079','+':'\\u207a','-':'\\u207b','\\u2212':'\\u207b'};
function css(el){return el.ownerDocument.defaultView.getComputedStyle(el);}
function role(el){return (el.getAttribute('role')||'').trim().split(/\\s+/)[0].toLowerCase();}
function up(n){return n.parentNode||n.host||null;}
function shown(el){
  if(typeof el.checkVisibility==='function'&&!el.checkVisibility())return false;
  for(var n=el,g=0;n&&g<300;g++,n=up(n))if(n.nodeType===1&&css(n).display==='none')return false;
  return css(el).visibility!=='hidden';
}
// Words kept for a screen reader only: a 1 by 1 pixel box out of the flow.
function aside(c){return (c.position==='absolute'||c.position==='fixed')&&parseFloat(c.width)<=1&&parseFloat(c.height)<=1&&c.width!=='auto'&&c.width!==''&&c.width!=='0px';}
function tidy(s){return s.replace(/ *\\n[ \\n]*/g,'\\n').replace(/ {2,}/g,' ').replace(/^[ \\n]+|[ \\n]+$/g,'');}
var clipped=false;
/** The words of an element as they are drawn; pictures and icons speak only where there are no words. */
function words(root,max){
  var out=[],alt=[],size=0;
  function say(s){out.push(s);size+=s.length;}
  function other(s){s=(s||'').replace(/\\s+/g,' ').trim();if(s&&alt.length<8)alt.push(s.slice(0,200));}
  function go(el,c,depth){
    if(depth>60)return;
    var pre=/^(pre|break-spaces)/.test(c.whiteSpace),seen=c.visibility!=='hidden'&&c.visibility!=='collapse';
    var row=/flex/.test(c.display)?!/column/.test(c.flexDirection):/grid/.test(c.display);
    var kids=el.shadowRoot?el.shadowRoot.childNodes:el.tagName==='SLOT'&&el.assignedNodes&&el.assignedNodes().length?el.assignedNodes():el.childNodes;
    for(var i=0;i<kids.length&&size<=max*2;i++){
      var k=kids[i];
      if(k.nodeType===3){if(seen)say(k.nodeValue.replace(pre?/[ \\t\\r\\f]+/g:/[ \\t\\r\\n\\f]+/g,' '));continue;}
      if(k.nodeType!==1||SKIP[k.tagName])continue;
      if(k.tagName==='BR'){say('\\n');continue;}
      var s=css(k);if(s.display==='none')continue;
      if(k.tagName==='IMG'){if(seen)other(k.getAttribute('alt'));continue;}
      if(k.tagName.toLowerCase()==='svg'){var t=k.querySelector('title');if(seen)other(k.getAttribute('aria-label')||(t&&t.textContent));continue;}
      if(k.tagName==='SELECT'){var o=k.options&&k.options[k.selectedIndex];if(o&&seen)say((o.textContent||'').replace(/\\s+/g,' '));continue;}
      if(aside(s)){other(k.textContent);continue;}
      if(k.tagName==='DETAILS'&&!k.hasAttribute('open')){var m=k.querySelector('summary');if(m)go(m,css(m),depth+1);continue;}
      if(k.tagName==='SUP'){
        // A note mark ("12[3]") is not part of the number, and 10 to the power 6 must not read as 106.
        if(k.querySelector('a[href^="#"]'))continue;
        var p=(k.textContent||'').trim();
        if(/^[+\\-\\u2212]?[0-9]{1,4}$/.test(p)){say(p.split('').map(function(ch){return SUPER[ch]||ch;}).join(''));continue;}
      }
      var gap=/^(inline|contents|ruby)/.test(s.display)?'':row||s.display==='table-cell'?' ':'\\n';
      if(gap)say(gap);go(k,s,depth+1);if(gap)say(gap);
    }
  }
  go(root,css(root),0);
  var text=tidy(out.join(''));
  if(!text)text=tidy(alt.join(' '))||tidy((root.getAttribute('aria-label')||'').replace(/\\s+/g,' '));
  if(text.length>max){text=text.slice(0,max);clipped=true;}
  return text;
}
function weigh(s){var q=JSON.stringify(s);return q.length+q.replace(/[\\x00-\\x7f]/g,'').length*2+8;}
function span(el,attr){var v=parseInt(el.getAttribute(attr)||'',10);return v>=0&&v<=65534?v:1;}

/** One row's cells: [text, columns, rows, header, place]. */
function cells(list,aria){
  var out=[];
  for(var i=0;i<list.length&&out.length<=${L.cols};i++){
    var el=list[i],r=role(el);
    if(css(el).display==='none')continue;
    out.push([words(el,${L.cell}),span(el,aria&&!el.hasAttribute('colspan')?'aria-colspan':'colspan'),span(el,aria&&!el.hasAttribute('rowspan')?'aria-rowspan':'rowspan'),
      aria?(r==='columnheader'?1:0):(el.tagName==='TH'?1:0),aria?parseInt(el.getAttribute('aria-colindex')||'0',10)||0:0]);
  }
  return out;
}
function drawn(el,top){for(var n=el;n&&n!==top;n=up(n))if(n.nodeType===1){var c=css(n);if(c.display==='none'||(n===el&&c.visibility==='collapse'))return false;}return true;}
function take(t,native){
  var rows=[],spend=Math.min(left,${L.tableBytes}),used=0,cut=false,sections=[],list;
  clipped=false;
  if(native)list=Array.prototype.filter.call(t.rows,function(r){return r.closest('table')===t;});
  else{
    list=[];var all=t.querySelectorAll('[role="row"]');
    for(var a=0;a<all.length;a++)if(all[a].closest(CONTAINER)===t)list.push(all[a]);
  }
  var parts={},places=!native&&list.length>0;
  for(var i=0;i<list.length;i++){
    if(rows.length>=${L.rows}||late()){cut=true;break;}
    var tr=list[i];if(!drawn(tr,t))continue;
    var cs;
    if(native)cs=cells(Array.prototype.filter.call(tr.cells,function(d){return d.parentNode===tr;}),false);
    else{
      var mine=[],found=tr.querySelectorAll('[role="cell"],[role="gridcell"],[role="columnheader"],[role="rowheader"]');
      for(var f=0;f<found.length;f++)if(found[f].closest('[role="row"]')===tr)mine.push(found[f]);
      cs=cells(mine,true);
    }
    if(!cs.length)continue;
    var cost=20;for(var c=0;c<cs.length;c++)cost+=weigh(cs[c][0])+12;
    if(used+cost>spend){cut=true;break;}
    used+=cost;
    var at=native?0:parseInt(tr.getAttribute('aria-rowindex')||'0',10)||0;
    if(!at)places=false;
    // A grid with frozen columns draws one row in several pieces: the same row number joins them.
    if(at&&parts[at]){parts[at].c=parts[at].c.concat(cs);continue;}
    var sec=sections.indexOf(tr.parentNode);if(sec<0)sec=sections.push(tr.parentNode)-1;
    var row={s:sec,h:native&&tr.parentNode.tagName==='THEAD'?1:0,c:cs,i:at};
    if(at)parts[at]=row;
    rows.push(row);
  }
  if(places)rows.sort(function(x,y){return x.i-y.i;});
  left-=used;
  var gone=[];
  if(native){var n=0,cols=t.querySelectorAll('col');for(var k=0;k<cols.length&&n<${L.cols};k++){if(cols[k].closest('table')!==t)continue;var w=span(cols[k],'span')||1,off=css(cols[k]).visibility==='collapse';while(w-->0&&n<${L.cols}){if(off)gone.push(n);n++;}}}
  var total=parseInt(t.getAttribute('aria-rowcount')||'0',10)||0;
  return {rows:rows,gone:gone,cut:cut,clipped:clipped,total:total>rows.length?total:0};
}
/** A table that only places things on the page: said by the page, or no sign of a header and other tables or page parts inside. */
function layout(t){
  var r=role(t);if(r==='presentation'||r==='none'||t.getAttribute('datatable')==='0')return true;
  if(r==='grid'||r==='table'||r==='treegrid')return false;
  if(headed(t))return false;
  return !!t.querySelector('table,h1,h2,nav,article,main,footer');
}
function headed(t){var h=t.querySelectorAll('th,thead,caption');for(var i=0;i<h.length&&i<50;i++)if(h[i].closest('table')===t)return true;return false;}
function line(el){var was=clipped,s=words(el,200).replace(/\\n/g,' ');clipped=was;return s;}
function named(t,heads){
  var s='',root=t.getRootNode?t.getRootNode():document;
  if(t.caption)s=line(t.caption);
  if(!s)s=(t.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim();
  if(!s)(t.getAttribute('aria-labelledby')||'').split(/\\s+/).slice(0,3).forEach(function(id){var e=id&&root.getElementById&&root.getElementById(id);if(e)s+=(s?' ':'')+line(e);});
  if(!s){var fig=t.closest('figure'),cap=fig&&fig.querySelector('figcaption');if(cap)s=line(cap);}
  if(s)return {name:s.slice(0,200),own:1};
  for(var i=heads.length-1,g=0;i>=0&&g<12;i--,g++){
    var h=heads[i],box=h.closest('nav,aside,footer,[role="navigation"],[role="complementary"]');
    if((box&&!box.contains(t))||!shown(h))continue;
    s=line(h);if(s)return {name:s.slice(0,200),own:0};
  }
  return {name:'',own:0};
}
/** How much of it is in sight now, so the panel can open on the table the person is looking at. */
function sight(t,framed){
  if(framed)return 0;
  var r=t.getBoundingClientRect(),w=Math.min(r.right,innerWidth)-Math.max(r.left,0),h=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);
  return w>0&&h>0?Math.round(w*h):0;
}
var out=[],more=0,seen=0;
function walk(root,framed,depth){
  var els=root.querySelectorAll('*'),heads=[];
  for(var i=0;i<els.length&&seen<${L.elements}&&!late();i++){
    seen++;var el=els[i],tag=el.tagName;
    if(/^H[1-6]$/.test(tag)||role(el)==='heading'){heads.push(el);continue;}
    if(depth<6&&el.shadowRoot)walk(el.shadowRoot,framed,depth+1);
    if((tag==='IFRAME'||tag==='FRAME')&&depth<3){var d=null;try{d=el.contentDocument;}catch(e){}if(d&&d.body&&d.defaultView&&shown(el))walk(d,true,depth+1);continue;}
    var native=tag==='TABLE',r=role(el);
    if(!native&&r!=='table'&&r!=='grid'&&r!=='treegrid')continue;
    if(!shown(el)||(native&&layout(el)))continue;
    // Inside a table of facts, an inner table is part of its cell; it is listed as well only when it has a header of its own.
    if(native&&!headed(el)){var outer=el.parentElement&&el.parentElement.closest('table');if(outer&&!layout(outer))continue;}
    if(out.length>=${L.tables}||left<2000){more++;continue;}
    var got=take(el,native);if(got.rows.length<2)continue;
    var n=named(el,heads);
    got.name=n.name;got.own=n.own;got.seen=sight(el,framed);
    out.push(got);
  }
}
try{walk(document,false,0);}catch(e){if(!out.length)return {url:location.href,failed:true};}
return {url:location.href,tables:out,more:more,late:late()};
})()`;
