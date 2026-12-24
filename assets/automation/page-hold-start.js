// A page that waits a moment before it is drawn (host.webview create {startHold}, CONTRACT § 3.1): its app changes how pages of
// these sites look (parts the person hid), and hears of a new page only after its first paint, so what goes away would show and
// jump. Until the app has looked at it, the page stands behind a blank ground. The app lets go with __miniHoldStart(); if nobody
// does, the page shows by itself within half a second. Only on the listed sites, only for web documents, and never in a frame.
(()=>{
if(window!==window.top)return;
try{
if(!/^(?:text\/html|application\/xhtml\+xml)$/.test(String(document.contentType||'')))return;
if(!/^https?:$/.test(location.protocol)||!__MINI_HOSTS__.includes(location.host.toLowerCase().replace(/\.$/,'')))return;
const s=new CSSStyleSheet(),list=()=>Array.prototype.slice.call(document.adoptedStyleSheets);
s.replaceSync(':root::before{content:""!important;display:block!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;opacity:1!important;transform:none!important;z-index:2147483647!important;background:Canvas!important;pointer-events:none!important;animation:none!important;transition:none!important}');
document.adoptedStyleSheets=[...list(),s];
let t=0;
const off=()=>{
clearTimeout(t);
try{document.adoptedStyleSheets=list().filter((x)=>x!==s);}catch{}
try{delete window.__miniHoldStart;}catch{}
};
t=setTimeout(off,500);
Object.defineProperty(window,'__miniHoldStart',{value:off,configurable:true});
}catch{}
})();
