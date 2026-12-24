// The page script behind "Compare these pages". It only reads, and answers plain data that core/compareFacts.ts checks again: what the
// page says about its subject for search engines (JSON-LD as text, microdata as objects) and for sharing (a few meta tags), and the
// definition lists the person can see. Tables are read by core/pageTablesScript.ts, which already does that well.
import { COMMON } from "./siteCardScript";

/** What is read at most. The JSON-LD is sent as text, so `ld` also keeps the answer well under the 1 MiB an engine sends back. */
export const FACT_LIMITS = { ld: 200_000, ldTags: 30, items: 40, nodes: 4000, props: 400, text: 400, lists: 20, pairs: 200, ms: 3000 } as const;

const META = ["og:title", "og:type", "og:price:amount", "og:price:currency", "og:availability", "og:brand", "product:price:amount", "product:price:currency",
  "product:availability", "product:brand", "product:condition", ...[1, 2, 3, 4].flatMap((n) => [`twitter:label${n}`, `twitter:data${n}`])];

export const compareScript = () => `(function(){
try{${COMMON}
var L=${JSON.stringify(FACT_LIMITS)},until=Date.now()+L.ms,late=function(){return Date.now()>until;};
var line=function(v){return cut(v,L.text*4).replace(/\\s+/g," ").trim().slice(0,L.text+1);};
var shown=function(el){
  if(typeof el.checkVisibility==="function"&&!el.checkVisibility())return false;
  for(var n=el,g=0;n&&n.nodeType===1&&g<300;g++,n=n.parentNode)if(getComputedStyle(n).display==="none")return false;
  return getComputedStyle(el).visibility!=="hidden";
};
var out={url:location.href,title:line(document.title),h1:"",ld:[],micro:[],meta:{},lists:[],cut:false};
var heads=document.querySelectorAll("h1");
for(var i=0;i<heads.length&&i<10&&!out.h1;i++)if(shown(heads[i]))out.h1=textOf(heads[i],L.text);

var tags=document.querySelectorAll('script[type="application/ld+json" i]'),left=L.ld;
for(var j=0;j<tags.length;j++){
  var src=tags[j].textContent||"";
  if(j>=L.ldTags||src.length>left){out.cut=true;continue;}
  left-=src.length;out.ld.push(src);
}

// Microdata in the same shape as JSON-LD, so one set of rules reads both. Reviews are left out: a page may hold hundreds.
var nodes=0,props=0,URLS={A:"href",AREA:"href",LINK:"href",IMG:"src",AUDIO:"src",VIDEO:"src",SOURCE:"src",IFRAME:"src",EMBED:"src",OBJECT:"data"};
var valueOf=function(el){
  var a=URLS[el.tagName];
  if(el.hasAttribute("content"))return line(el.getAttribute("content"));
  if(a){var said=el.tagName==="A"?textOf(el,L.text):"";return said||line(el.getAttribute(a));}
  if(el.tagName==="TIME"&&el.getAttribute("datetime"))return line(el.getAttribute("datetime"));
  if((el.tagName==="DATA"||el.tagName==="METER")&&el.getAttribute("value"))return line(el.getAttribute("value"));
  return textOf(el,L.text);
};
var item=function(el,depth){
  var x={"@type":(el.getAttribute("itemtype")||"").trim().split(/\\s+/).slice(0,4)};
  var walk=function(at,deep){
    for(var k=at.firstElementChild;k;k=k.nextElementSibling){
      if(nodes++>L.nodes||props>L.props||late()){out.cut=true;return;}
      var names=(k.getAttribute("itemprop")||"").trim(),inner=k.hasAttribute("itemscope");
      if(names&&!/^reviews?$/i.test(names)){
        var v=inner?(depth<5?item(k,depth+1):null):typed(k)?null:valueOf(k);
        if(v!=null)names.split(/\\s+/).slice(0,4).forEach(function(n){
          if(!/^[a-z][a-z0-9]*$/i.test(n)||n==="constructor")return;
          props++;var had=Object.prototype.hasOwnProperty.call(x,n);
          if(!had)x[n]=v;else if(Array.isArray(x[n])){if(x[n].length<30)x[n].push(v);}else x[n]=[x[n],v];
        });
      }
      if(!inner&&deep<200)walk(k,deep+1);
    }
  };
  walk(el,0);
  return x;
};
var tops=document.querySelectorAll("[itemscope]:not([itemprop])");
for(var m=0;m<tops.length&&m<L.items;m++)out.micro.push(item(tops[m],0));

var META=${JSON.stringify(META)},metas=document.querySelectorAll("meta[content]");
for(var q=0;q<metas.length&&q<400;q++){
  var name=(metas[q].getAttribute("property")||metas[q].getAttribute("name")||"").toLowerCase();
  if(META.indexOf(name)>=0&&!out.meta[name])out.meta[name]=line(metas[q].getAttribute("content"));
}

var lists=document.querySelectorAll("dl"),taken=0;
for(var d=0;d<lists.length&&out.lists.length<L.lists&&taken<L.pairs&&!late();d++){
  var dl=lists[d];
  if((dl.parentElement&&dl.parentElement.closest("dl"))||!shown(dl))continue;
  var rows=[],terms=[],fresh=true;
  var pair=function(box){
    for(var e=box.firstElementChild;e&&taken<L.pairs;e=e.nextElementSibling){
      if(e.localName==="div"){pair(e);continue;}
      if(e.localName==="dt"){if(!fresh){terms=[];fresh=true;}terms.push(shown(e)?textOf(e,120):"");}
      else if(e.localName==="dd"){
        var said=shown(e)?textOf(e,L.text+1):"";
        if(!said)continue;
        if(!fresh){for(var b=rows.length-1,c=terms.length;b>=0&&c>0;b--,c--)rows[b][1]=cut(rows[b][1]+", "+said,L.text+1);continue;}
        fresh=false;terms=terms.filter(Boolean);
        for(var t=0;t<terms.length;t++){rows.push([terms[t],said]);taken++;}
      }
    }
  };
  pair(dl);
  if(rows.length)out.lists.push({name:line(dl.getAttribute("aria-label")||""),rows:rows});
}
return out;
}catch(e){return null;}
})()`;
