// What runs in the page, for a website as an API: the recorder, which notes what the page asks its site for while the person uses it, and
// the runner, which makes one saved call from inside the page. Both are plain text here because they are handed to the page
// (`host.webview` `eval`, one expression, no waiting: the answer is fetched by asking again).
//
// A value that lets somebody in never leaves the page. The recorder looks for where the page keeps it and hands out that place; one it
// finds nowhere is covered. Calls that carry a password typed on the page are dropped whole.

const COMMON = String.raw`
var W=window,D=document,H=Object.prototype.hasOwnProperty;
var js=function(t){try{return JSON.parse(t)}catch(e){return undefined}};
var dec=function(t){try{return decodeURIComponent(t)}catch(e){return t}};
var cookies=function(){try{return D.cookie.split("; ").filter(Boolean).map(function(c){var i=c.indexOf("=");return [c.slice(0,i),c.slice(i+1)]})}catch(e){return []}};
var store=function(k){try{return k==="local"?W.localStorage:W.sessionStorage}catch(e){return null}};
var jsons=function(){return [].slice.call(D.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]'),0,20)};
var texts=function(){return [].slice.call(D.querySelectorAll("script:not([src])")).filter(function(s){return !/json/i.test(s.type)&&s.textContent.length<600000}).slice(0,60)};
var at=function(o,p){for(var i=0;i<p.length;i++){if(o===null||o===undefined)return undefined;try{o=o[p[i]]}catch(e){return undefined}}return o};
var where=function(f){try{var u=new URL(f.getAttribute("action")||"",D.baseURI);return u.origin+u.pathname.replace(/;[^\/]*/g,"")}catch(e){return ""}};
`;

/** What `take` answers for one call. A value is itself, or a slot for a place in `places`. */
const RECORDER = String.raw`
var S=W[K];
var SECRET=/token|csrf|xsrf|auth|secret|passw|session|sessid|(?:^|[-_.])(?:sid|key|jwt|sig|nonce)(?:$|[-_.])|api[-_]?key|signature|verification/i;
var PASS=/passw|passphrase|passcode|pwd|(?:^|[-_.\]\[])(?:pass|pin|otp|cvv|cvc|csc|card[-_\[]?(?:number|no))(?:$|[-_.\]\[])|[a-z](?:Pass|Pin|Otp|Cvv|Cvc|CardNumber)$|^cardNumber$/,PASSI=function(n){return PASS.test(n)||PASS.test(String(n).toLowerCase())};
var JWT=/^[\w-]{8,}\.[\w-]{8,}\.[\w-]*$/,UUID=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
var EACH=/request[-_]?id|trace|idempoten|correlation|client[-_]?mutation|nonce|timestamp|^_?ts$|^_$/i;
var dense=function(v){return v.length>=20&&v.length<6000&&/[a-z]/i.test(v)&&/\d/.test(v)&&!/\s/.test(v)&&!UUID.test(v)&&!/^https?:/i.test(v)&&!/^\d{4}-\d\d-\d\d/.test(v)};
var secret=function(name,v){return typeof v==="string"&&v.length>=6&&(JWT.test(v)&&v.length>30||SECRET.test(name)&&!/^(?:true|false|null|\d{1,5})$/.test(v)||dense(v)&&/[A-Z]/.test(v)&&/[a-z]/.test(v)&&!/[ ,;]/.test(v)&&!/\.(?:js|css|png|jpe?g|svg|json|html?)$/i.test(v))};
var leaf=function(o,v,max){var q=[[o,[]]],n=0;while(q.length&&n++<max){var c=q.shift(),x=c[0],ks;if(!x||typeof x!=="object"||x.nodeType||x===W)continue;try{ks=Object.keys(x)}catch(e){continue}
for(var i=0;i<ks.length&&i<400;i++){var y;try{y=x[ks[i]]}catch(e){continue}if((typeof y==="string"||typeof y==="number")&&String(y)===v)return c[1].concat(ks[i]);if(y&&typeof y==="object"&&c[1].length<6)q.push([y,c[1].concat(ks[i])])}}return null};
var kept=function(k,v){var s=store(k);if(!s)return null;for(var i=0;i<s.length&&i<200;i++){var key=s.key(i),t=s.getItem(key)||"";if(t===v)return {in:k,key:key};if(/^[\[{"]/.test(t)&&t.length<500000&&t.indexOf(v)>=0){var o=js(t);if(o===v)return {in:k,key:key,path:[]};var p=leaf(o,v,4000);if(p)return {in:k,key:key,path:p}}}return null};
var find=function(v){
var i,c=cookies();for(i=0;i<c.length;i++){if(c[i][1]===v)return {in:"cookie",name:c[i][0]};if(dec(c[i][1])===v)return {in:"cookie",name:c[i][0],dec:true}}
var m=D.querySelectorAll("meta[content]");for(i=0;i<m.length;i++)if(m[i].content===v&&(m[i].name||m[i].getAttribute("property")))return {in:"meta",name:m[i].name||m[i].getAttribute("property")};
var h=D.querySelectorAll("input[type=hidden][name]");for(i=0;i<h.length;i++)if(h[i].value===v)return h[i].form?{in:"field",name:h[i].name,form:where(h[i].form)}:{in:"field",name:h[i].name};
var s=kept("local",v)||kept("session",v);if(s)return s;
var j=jsons();for(i=0;i<j.length;i++)if(j[i].textContent.indexOf(v)>=0){var p=leaf(js(j[i].textContent),v,20000);if(p)return j[i].id?{in:"json",id:j[i].id,path:p}:{in:"json",path:p}}
if(S)for(i=S.calls.length-1;i>=0;i--){var a=S.calls[i];if(a.parsed&&a.raw.indexOf(v)>=0){var ap=leaf(a.parsed,v,20000);if(ap)return {in:"answer",call:String(a.n),path:ap}}}
var g=Object.keys(W).filter(function(k){var x;try{x=W[k]}catch(e){return false}return k!==K&&x&&(typeof x==="object"&&!x.nodeType&&x!==W&&x.window!==x||typeof x==="string")});
for(i=0;i<g.length&&i<200;i++){if(W[g[i]]===v)return {in:"global",path:[g[i]]};if(typeof W[g[i]]==="object"){var gp=leaf(W[g[i]],v,1500);if(gp)return {in:"global",path:[g[i]].concat(gp)}}}
var t=texts();for(i=0;i<t.length;i++){var x=t[i].textContent,o=x.indexOf(v);if(o>3){var b=x.slice(Math.max(0,o-40),o),e=x.slice(o+v.length,o+v.length+1);if(e&&!/[\w-]/.test(e)&&x.indexOf(b)===o-b.length)return {in:"text",before:b,after:e}}}
return null};
var fresh=function(name,v){if(!EACH.test(name))return null;if(UUID.test(v))return {in:"new",as:"uuid"};if(/^1\d{12}$/.test(v))return {in:"new",as:"ms"};if(/^1\d{9}$/.test(v))return {in:"new",as:"s"};return null};
var hide=function(r,name,v){
if(typeof v!=="string"&&typeof v!=="number"||v==="")return v;
if(PASSI(name)&&(typeof v==="string"||String(v).length>3)||pwd(String(v),1)){r.drop=1;return "\u2026"}
var s=String(v),f=fresh(name,s),p;
var put=function(place,b){var id="p"+(Object.keys(r.places).length+1);for(var k in r.places)if(JSON.stringify(r.places[k])===JSON.stringify(place))id=k;r.places[id]=place;var o={$mini:"at",id:id};if(b)o.before=b;return o};
if(f)return put(f);
var m=/^([A-Za-z]{3,12}\s+)(\S{6,})$/.exec(s),core=m&&secret(name,m[2])?m[2]:s;
if(!secret(name,core))return v;
p=find(s);if(p)return put(p);
if(core!==s){p=find(core);if(p)return put(p,m[1])}
r.hid.push(name);return "\u2026"};
var tree=function(r,name,v,d){if(Array.isArray(v))return v.map(function(x){return tree(r,name,x,d+1)});if(v&&typeof v==="object"&&d<12){var o={};Object.keys(v).forEach(function(k){o[k]=tree(r,k,v[k],d+1)});return o}return hide(r,name,v)};
var pairs=function(it){var l=[];it.forEach(function(v,k){l.push([k,v])});return l};
var PRIVATE=/cc-|one-time-code|new-password|current-password/;
var label=function(el){var t=el.getAttribute("aria-label")||el.labels&&el.labels[0]&&el.labels[0].innerText||el.placeholder||el.title||el.name||"";return String(t).replace(/\s+/g," ").trim().replace(/[*:]+$/,"").slice(0,60)};
var said=function(el){return String(el.getAttribute("aria-label")||el.innerText||el.value||el.title||"").replace(/\s+/g," ").trim().slice(0,60)};
var forms=function(v){var l=[v,encodeURIComponent(v),encodeURI(v),String(new URLSearchParams([["",v]])).slice(1),JSON.stringify(v).slice(1,-1)];l.push(l[4].replace(/\//g,"\\/"));try{l.push(btoa(unescape(encodeURIComponent(v))).replace(/=+$/,""))}catch(e){}return l};
// Every box that was ever one for a password, also while "show" makes it look like another, and what was last typed in each.
var secrets=function(){if(!S)return [];[].slice.call(D.querySelectorAll("input[type=password]")).forEach(function(e){if(S.boxes.indexOf(e)<0)S.boxes.push(e)});return S.boxes.map(function(e){return e.value}).concat(S.pw).filter(function(v,i,a){return v&&v.length>3&&a.indexOf(v)===i})};
var pwd=function(t,whole){if(!t)return false;return secrets().some(function(v){return whole&&v.length<6?t===v:forms(v).some(function(f){return t.indexOf(f)>=0})})};
var clean=function(url){try{var u=new URL(url),cut=0,q=pairs(u.searchParams).filter(function(x){var no=SECRET.test(x[0])||PASSI(x[0])||secret(x[0],x[1])||pwd(x[1],1);if(no)cut=1;return !no});if(cut)u.search=String(new URLSearchParams(q));u.hash="";u.username="";u.password="";u.pathname=u.pathname.replace(/;[^\/]*/g,"");return u.href}catch(e){return ""}};
var body=function(r,b,type){
if(b===null||b===undefined||b==="")return undefined;
if(typeof b==="string"){if(pwd(b)){r.drop=1;return undefined}var o=js(b);if(o!==undefined&&typeof o==="object"&&o)return {kind:"json",value:tree(r,"",o,0)};
if(/urlencoded/i.test(type||"")||/^[^=&\s{<]{1,80}=[^\s]*$/.test(b))return {kind:"form",value:pairs(new URLSearchParams(b)).map(function(x){return [x[0],hide(r,x[0],x[1])]})};
if(b.length<4000&&!secret("",b))return {kind:"text",value:b};r.odd="text";return undefined}
if(W.URLSearchParams&&b instanceof URLSearchParams){if(pwd(String(b))){r.drop=1;return undefined}return {kind:"form",value:pairs(b).map(function(x){return [x[0],hide(r,x[0],x[1])]})}}
if(W.FormData&&b instanceof FormData){var l=pairs(b);if(l.some(function(x){return typeof x[1]!=="string"})){r.odd="file";return undefined}if(l.some(function(x){return pwd(x[1])})){r.drop=1;return undefined}return {kind:"multipart",value:l.map(function(x){return [x[0],hide(r,x[0],x[1])]})}}
r.odd="data";return undefined};
var AUTO=/^(?:accept-language|user-agent|content-length|cookie|host|origin|referer|connection|sec-.*|baggage|sentry-trace|traceparent|tracestate|x-datadog-.*|x-newrelic-.*|newrelic)$/i;
var open=function(method,url,headers,b,cred,from){
var u;try{u=new URL(url,D.baseURI)}catch(e){return null}
if(!/^https?:$/.test(u.protocol)||S.off||S.calls.length>400)return null;
var type="";headers.forEach(function(h){if(/^content-type$/i.test(h[0]))type=h[1]});
var now=Date.now(),r={n:++S.n,t:now,from:from,places:{},hid:[],method:String(method||"GET").toUpperCase(),origin:u.origin,cookies:cred};
if(pwd(u.href))return null;
r.path=u.pathname.split("/").slice(1).map(function(p){return hide(r,"path",dec(p))});
r.query=pairs(u.searchParams).map(function(q){return [q[0],hide(r,q[0],q[1])]});
r.headers=headers.filter(function(h){return !AUTO.test(h[0])}).map(function(h){return [String(h[0]).toLowerCase(),hide(r,h[0],String(h[1]))]});
var bd=body(r,b,type);if(bd)r.body=bd;
if(r.drop)return null;
if(from==="act"){if(S.press&&now-S.press.t<2500)r.by=S.press.s;r.typed=S.typed.slice(-12)}
var h=S.hdr[u.origin]=S.hdr[u.origin]||{};headers.forEach(function(x){if(secret(x[0],String(x[1]).replace(/^\S+\s+/,"")))h[x[0]]=x[1]});
S.calls.push(r);return r};
var close=function(r,status,type,url,text){if(!r)return;r.ms=Date.now()-r.t;r.status=status;r.type=(type||"").split(";")[0].trim().toLowerCase();r.end=url;
if(typeof text==="string"){r.size=text.length;if(text.length<=1500000){r.raw=text;var o=/json/.test(r.type)||/^\s*[\[{]/.test(text)?js(text.replace(/^\)\]\}',?\s*/,"")):undefined;if(o!==undefined)r.parsed=o}}r.done=1};
var READABLE=/json|text\/(?!event-stream|css|javascript)|xml|graphql|^$/i;
var mask=function(k,v){return typeof v==="string"&&secret(k,v)&&(SECRET.test(k)||JWT.test(v))?"\u2026":v};
if(OP==="on"){
if(S)return "on";
S={n:0,calls:[],typed:[],boxes:[],pw:[],press:null,hdr:{},fetch:W.fetch};Object.defineProperty(W,K,{value:S,configurable:true});
var F=W.fetch;
W.fetch=function(i,o){var r=null,p;try{var q=W.Request&&i instanceof Request,m=o&&o.method||q&&i.method||"GET",hs=pairs(new Headers(o&&o.headers||q&&i.headers||{})),c=o&&o.credentials||q&&i.credentials||"same-origin",url=q?i.url:String(i);
if(q&&!(o&&o.body)&&i.body&&!i.bodyUsed){var k=i.clone();k.text().then(function(t){r=open(m,url,hs,t,c,"act");if(k.res)fin(k.res)})}else r=open(m,url,hs,o&&o.body,c,"act");
var fin=function(res){var t=res.headers.get("content-type")||"";if(!READABLE.test(t)||+res.headers.get("content-length")>1500000){close(r,res.status,t,res.url);return}res.text().then(function(x){close(r,res.status,t,res.url,x)},function(){})}}catch(e){}
p=F.apply(this,arguments);try{if(r||k)p.then(function(res){try{var c=READABLE.test(res.headers.get("content-type")||"")?res.clone():res;if(r)fin(c);else k.res=c}catch(e){}},function(){if(r){r.done=1;r.status=0}})}catch(e){}
return p};
S.mine=W.fetch;
var X=W.XMLHttpRequest&&W.XMLHttpRequest.prototype;if(X){var xo=X.open,xs=X.send,xh=X.setRequestHeader;
X.open=function(m,u){try{Object.defineProperty(this,K,{value:{m:m,u:u,h:[]},configurable:true})}catch(e){}return xo.apply(this,arguments)};
X.setRequestHeader=function(k,v){try{this[K].h.push([k,v])}catch(e){}return xh.apply(this,arguments)};
X.send=function(b){try{var a=this[K],me=this,r=a&&open(a.m,a.u,a.h,b,me.withCredentials?"include":"same-origin","act");if(r)me.addEventListener("loadend",function(){try{var t=me.getResponseHeader("content-type")||"",x=me.responseType===""||me.responseType==="text"?me.responseText:me.responseType==="json"?JSON.stringify(me.response):undefined;close(r,me.status,t,me.responseURL,READABLE.test(t)?x:undefined)}catch(e){r.done=1}})}catch(e){}return xs.apply(this,arguments)}}
secrets();
var note=function(e){var el=e.composedPath&&e.composedPath()[0]||e.target;if(!el||!el.matches||!el.matches("input,select,textarea"))return;
if(el.type==="password"||S.boxes.indexOf(el)>=0||/password/.test(el.autocomplete||"")){var b=S.boxes.indexOf(el);if(b<0)b=S.boxes.push(el)-1;if(el.value)S.pw[b]=el.value;return}
if(/^(?:file|hidden)$/.test(el.type)||PRIVATE.test(el.autocomplete||"")||PASSI(el.name||""))return;var v=el.type==="checkbox"?String(el.checked):el.value;if(v===""||v.length>400)return;var l=label(el);S.typed=S.typed.filter(function(t){return t.label!==l});S.typed.push({label:l,value:v});if(S.typed.length>30)S.typed.shift()};
W.addEventListener("input",note,true);W.addEventListener("change",note,true);
W.addEventListener("click",function(e){var b=e.target&&e.target.closest&&e.target.closest("button,a,[role=button],[role=menuitem],[role=option],[role=tab],input[type=submit],input[type=button],summary,label");if(b)S.press={t:Date.now(),s:said(b)}},true);
W.addEventListener("keydown",function(e){if(e.key==="Enter"&&e.target&&e.target.matches&&e.target.matches("input"))S.press={t:Date.now(),s:label(e.target)}},true);
return "new"}
if(!S)return null;
if(OP==="take"){
var words=function(t){try{var d=new DOMParser().parseFromString(t,"text/html");[].slice.call(d.querySelectorAll("script,style,noscript,template")).forEach(function(x){x.remove()});return ((d.title||"")+"\n"+(d.body?d.body.textContent:"")).replace(/[ \t]+/g," ").replace(/\s*\n\s*/g,"\n").slice(0,20000)}catch(e){return ""}};
var out=S.calls.filter(function(r){return r.n>A.since&&(r.done||Date.now()-r.t>20000)&&!r.told}).slice(0,20);
out.forEach(function(r){r.told=1});
return {url:clean(location.href),title:D.title,more:S.calls.some(function(r){return !r.told}),calls:out.map(function(r){var c={};for(var k in r)if(k!=="raw"&&k!=="parsed"&&k!=="told"&&k!=="done")c[k]=k==="end"?clean(r[k]):r[k];
if(r.parsed!==undefined){var t=JSON.stringify(r.parsed,mask);c.json=t.length<=300000?t:undefined;c.big=t.length>300000||undefined}else if(r.raw)c.text=/html/.test(r.type)?words(r.raw):SECRET.test(r.raw.slice(0,200))?"":r.raw.slice(0,20000);return c})}}
if(OP==="again"){
var tail=function(h){return h.replace(/:\d+$/,"").split(".").slice(-2).join(".")};
var seen={},list=[];S.calls.forEach(function(r){if(r.from==="load"&&r.status!==401)seen[r.end||""]=1});
try{list=performance.getEntriesByType("resource").filter(function(e){return /^(?:fetch|xmlhttprequest)$/.test(e.initiatorType)}).map(function(e){return e.name})}catch(e){}
list=list.filter(function(u,i){if(list.indexOf(u)!==i||seen[u]||A.skip.indexOf(u)>=0)return false;var h;try{h=new URL(u)}catch(e){return false}return S.calls.every(function(r){return r.from!=="act"||r.end!==u})&&(A.hosts.length?A.hosts.indexOf(h.host)>=0:tail(h.host)===tail(location.host))}).slice(0,A.max);
list.forEach(function(u){var o=new URL(u).origin,h=S.hdr[o]||{},hs=Object.keys(h).map(function(k){return [k,h[k]]}),same=o===location.origin,r=open("GET",u,hs,null,same?"same-origin":"include","load");if(!r)return;
S.fetch.call(W,u,{headers:hs,credentials:same?"same-origin":"include"}).then(function(res){var t=res.headers.get("content-type")||"";if(!READABLE.test(t))return close(r,res.status,t,u);return res.text().then(function(x){close(r,res.status,t,u,x)})}).catch(function(){r.done=1;r.status=0})});
return list}
if(OP==="forms"){
return [].slice.call(D.forms,0,20).map(function(f){var r={places:{},hid:[]},odd="",els=[].slice.call(f.elements),fs=[],names={};
if(els.some(function(e){return e.type==="password"||S.boxes.indexOf(e)>=0||e.type!=="hidden"&&PASSI(e.name||"")}))return null;
var u;try{u=new URL(f.getAttribute("action")||"",D.baseURI)}catch(e){return null}if(!/^https?:$/.test(u.protocol))return null;
els.forEach(function(e){if(!e.name||e.disabled||/^(?:submit|button|image|reset)$/.test(e.type))return;if(e.type==="file"){odd="file";return}
if(e.type==="hidden"){fs.push({name:e.name,hidden:true,value:secret(e.name,e.value)||e.value.length>40?(r.places[e.name]={in:"field",name:e.name,form:where(f)},{$mini:"at",id:e.name}):e.value});return}
if(e.type==="radio"){if(names[e.name]){names[e.name].choices.push(e.value);if(e.checked)names[e.name].value=e.value;return}}
var o={name:e.name,label:label(e),type:e.tagName==="SELECT"?"select":e.type==="radio"?"radio":e.type,value:e.type==="checkbox"?(e.checked?e.value:""):PRIVATE.test(e.autocomplete||"")?"":e.value,must:e.required||undefined};
if(e.type==="checkbox")o.on=e.value;if(o.type==="select")o.choices=[].slice.call(e.options,0,60).map(function(x){return x.value});if(o.type==="radio"){o.choices=[e.value];if(!e.checked)o.value=""}names[e.name]=o;fs.push(o)});
var b=f.querySelector("button:not([type=button]):not([type=reset]),input[type=submit],input[type=image]");
if(clean(u.href)!==u.href.replace(/#.*$/,""))odd=odd||"address";
return {to:clean(u.href),method:(f.getAttribute("method")||"get").toUpperCase(),multi:/multipart/i.test(f.enctype),fields:fs,places:r.places,odd:odd,button:b?said(b):"",submit:b&&b.name?[b.name,b.value]:undefined,label:String(f.getAttribute("aria-label")||(f.querySelector("legend,h1,h2,h3")||{}).innerText||"").replace(/\s+/g," ").trim().slice(0,60)}}).filter(Boolean)}
if(OP==="off"){S.off=1;S.calls=[];if(W.fetch===S.mine)W.fetch=S.fetch;try{delete W[K]}catch(e){}return "off"}
return null;
`;

const RUNNER = String.raw`
var uuid=function(){return W.crypto&&crypto.randomUUID?crypto.randomUUID():"xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g,function(){return (Math.random()*16|0).toString(16)})};
if(OP==="result"){var had=W[K];if(!had)return {gone:true};if(!had.done)return {done:false,sent:had.sent};try{delete W[K]}catch(e){}return had}
if(OP!=="run")return null;
if(location.origin!==A.origin)return {moved:location.origin};
// Whoever handed this in has stopped waiting for it, and may have said by now that nothing was sent.
if(A.by&&Date.now()>A.by)return {stale:true};
var R={done:false,sent:false,t:Date.now()};Object.defineProperty(W,K,{value:R,configurable:true});
var given={},answers={};
var lost=function(what){var e=new Error("lost");e.lost=what;throw e};
var look=function(p){
if(p.in==="new")return p.as==="uuid"?uuid():String(p.as==="ms"?Date.now():Math.floor(Date.now()/1000));
if(p.in==="cookie"){var c=cookies().filter(function(x){return x[0]===p.name})[0];return c?(p.dec?dec(c[1]):c[1]):undefined}
if(p.in==="local"||p.in==="session"){var s=store(p.in),t=s&&s.getItem(p.key);if(t===null||t===undefined||!p.path)return t||undefined;return at(js(t),p.path)}
if(p.in==="meta"){var m=[].slice.call(D.querySelectorAll("meta[content]")).filter(function(x){return x.name===p.name||x.getAttribute("property")===p.name})[0];return m&&m.content}
if(p.in==="field"){var f=[].slice.call(D.querySelectorAll("input[name],textarea[name]")).filter(function(x){return x.name===p.name&&(!p.form||x.form&&where(x.form)===p.form)})[0];return f?f.value:undefined}
if(p.in==="json"){var j=jsons();for(var i=0;i<j.length;i++){if(p.id&&j[i].id!==p.id)continue;var v=at(js(j[i].textContent),p.path);if(v!==undefined)return v}return undefined}
if(p.in==="global")return at(W,p.path);
if(p.in==="answer")return at(answers[p.call],p.path);
if(p.in==="text"){var l=texts();for(var n=0;n<l.length;n++){var x=l[n].textContent,o=x.indexOf(p.before);if(o>=0){var a=o+p.before.length,e=x.indexOf(p.after,a);if(e>a&&e-a<6000)return x.slice(a,e)}}return undefined}
return undefined};
var val=function(v){if(Array.isArray(v))return v.map(val);if(!v||typeof v!=="object")return v;
if(v.$mini==="in"){if(!H.call(A.input,v.id))lost(v.id);return A.input[v.id]}
if(v.$mini==="at"){var p=A.at[v.id];if(!p)lost(v.id);var key=JSON.stringify([v.id]);if(!H.call(given,key)||p.in==="answer"){var x=look(p);if(x===undefined||x===null||x===""||typeof x==="object")lost(p.name||p.key||(p.path||[]).slice(-1)[0]||v.id);given[key]=String(x)}return (v.before||"")+given[key]+(v.after||"")}
var o={};Object.keys(v).forEach(function(k){o[k]=val(v[k])});return o};
var go=function(s,signal){
var path=s.path.map(function(p){var x=String(val(p));if(x==="."||x==="..")lost("path");return encodeURIComponent(x).replace(/%2C/gi,",").replace(/%3A/gi,":").replace(/%40/g,"@").replace(/%3D/gi,"=")}).join("/");
var q=new URLSearchParams();s.query.forEach(function(x){q.append(x[0],String(val(x[1])))});var qs=String(q);
var url=s.origin+"/"+path+(qs?"?"+qs:""),h={},o={method:s.method,credentials:s.cookies,signal:signal,cache:"no-store"};
s.headers.forEach(function(x){h[x[0]]=String(val(x[1]))});
if(s.body){var b=s.body;if(b.kind==="json"){o.body=JSON.stringify(val(b.value));if(!h["content-type"])h["content-type"]="application/json"}
else if(b.kind==="form"){var f=new URLSearchParams();b.value.forEach(function(x){f.append(x[0],String(val(x[1])))});o.body=String(f);if(!h["content-type"])h["content-type"]="application/x-www-form-urlencoded;charset=UTF-8"}
else if(b.kind==="multipart"){var d=new FormData();b.value.forEach(function(x){d.append(x[0],String(val(x[1])))});o.body=d;delete h["content-type"]}
else o.body=b.value}
o.headers=h;if(A.page&&A.page.indexOf(location.origin)===0)o.referrer=A.page;
return [url,o]};
var stop=W.AbortController?new AbortController():null,timer=setTimeout(function(){R.late=true;if(stop)stop.abort()},A.ms);
var end=function(x){if(R.done)return;clearTimeout(timer);D.removeEventListener("securitypolicyviolation",bar);for(var k in x)R[k]=x[k];R.ms=Date.now()-R.t;R.done=true};
var bar=function(e){if(/^(?:connect-src|default-src)/.test(e.violatedDirective||e.effectiveDirective||""))R.barred=true};D.addEventListener("securitypolicyviolation",bar);
var chain=Promise.resolve();
(A.before||[]).forEach(function(b){chain=chain.then(function(){var g=go(b.send,stop&&stop.signal);return W.fetch(g[0],g[1])}).then(function(r){if(!r.ok){var e=new Error("before");e.status=r.status;throw e}return r.text()}).then(function(t){answers[b.id]=js(t.replace(/^\)\]\}',?\s*/,""))})});
chain.then(function(){var g=go(A.send,stop&&stop.signal);R.sent=true;return W.fetch(g[0],g[1])}).then(function(r){var t=r.headers.get("content-type")||"";
return r.text().then(function(x){end({ok:true,status:r.status,type:t.split(";")[0].trim().toLowerCase(),url:r.url,moved_on:r.redirected||undefined,wait:r.headers.get("retry-after")||undefined,text:x.length<=A.max?x:"",big:x.length>A.max||undefined})})})
.catch(function(e){return new Promise(function(next){setTimeout(function(){next(e)},0)})}).then(function(e){if(R.done)return;if(R.barred)R.sent=false;end({ok:false,lost:e&&e.lost,status:e&&e.status,late:R.late||undefined,offline:navigator.onLine===false||undefined})});
return {started:true};
`;

const script = (part: string, key: string, op: string, arg: unknown): string =>
  // "<" is written so that no part of it can end a script or start a comment, wherever an engine puts it.
  `(function(K,OP,A){"use strict";${COMMON}${part}})(${JSON.stringify(key)},${JSON.stringify(op)},${JSON.stringify(arg ?? null).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ")})`;

/** A name in the page that nothing else there has. */
export const newKey = (): string => `__m${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
export const recorder = {
  /** Start to note what the page asks for. "on": it does already. */
  on: (key: string): string => script(RECORDER, key, "on", null),
  /** The calls that are answered since the last time, 20 at most. */
  take: (key: string): string => script(RECORDER, key, "take", { since: 0 }),
  /** Ask once more for what the page read before the recorder was there, of the hosts named or of its own site. Answers the addresses; the calls come with `take`. */
  again: (key: string, o: { hosts: string[]; skip: string[]; max: number }): string => script(RECORDER, key, "again", o),
  forms: (key: string): string => script(RECORDER, key, "forms", null),
  off: (key: string): string => script(RECORDER, key, "off", null),
};
import type { Place, Send, Val } from "./types";
export interface RunAsk { origin: string; page?: string; send: Send; at: Record<string, Place>; before: { id: string; send: Send }[]; input: Record<string, Val>; ms: number; max: number; /** Not begun after this moment. */ by?: number }
/** What the runner says once it is done. `sent`: the call itself went out, so without an answer nobody knows what came of it. */
export interface RunSaid {
  gone?: true; moved?: string; stale?: true; started?: true; done?: boolean; sent?: boolean; ok?: boolean; status?: number; type?: string; url?: string; moved_on?: true; wait?: string; text?: string; big?: true; ms?: number;
  /** A value the page used to have is not there. */ lost?: string; late?: true; offline?: true;
  /** The page did not say whether it took the call. */ unsure?: true;
  /** The page may send nothing there (its content security policy). Nothing was sent. */ barred?: true;
}
export const runner = {
  run: (key: string, ask: RunAsk): string => script(RUNNER, key, "run", ask),
  result: (key: string): string => script(RUNNER, key, "result", null),
};
