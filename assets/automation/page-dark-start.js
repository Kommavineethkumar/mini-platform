// A page that opens on Mini's dark ground (host.webview create {startGround}, CONTRACT § 3.1): the first paint of a white site
// is a flash at night. Until the app that opened the page has looked at it, the page stands behind Mini's own ground. The app
// lets go with __miniDarkStart(); if nobody does, the page shows by itself within a second. Only while pages are told that the
// person's look is dark, only for web documents, and never in a frame.
(function(){
if(window!==window.top)return;
try{
if(!matchMedia('(prefers-color-scheme: dark)').matches||matchMedia('(forced-colors: active)').matches)return;
if(!/^(?:text\/html|application\/xhtml\+xml|text\/plain)$/.test(String(document.contentType||'')))return;
if(!/^https?:$/.test(location.protocol))return;
var s=new CSSStyleSheet();
s.replaceSync(':root::after{content:""!important;display:block!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;opacity:1!important;transform:none!important;z-index:2147483647!important;background:__MINI_GROUND__!important;pointer-events:none!important;animation:none!important;transition:none!important}');
document.adoptedStyleSheets=Array.prototype.concat.call([],Array.prototype.slice.call(document.adoptedStyleSheets),[s]);
var t=0,off=function(){
clearTimeout(t);
try{document.adoptedStyleSheets=Array.prototype.filter.call(document.adoptedStyleSheets,function(x){return x!==s;});}catch(e){}
try{delete window.__miniDarkStart;}catch(e){}
};
t=setTimeout(off,900);
Object.defineProperty(window,'__miniDarkStart',{value:off,configurable:true});
}catch(e){}
})();
