// The page script behind Moments of a video (Labs, `labsMoments`; core/moments.ts reads its answer, ../moments.ts runs it). It looks
// at the top document's first 50 `video` and `audio` elements, picks the one the person would mean, moves it when asked to and says
// how it stands. It never starts, stops or changes anything else, and leaves nothing behind in the page.
//
// Which element: one that plays with sound, else one that plays, else one that was begun, else any that is drawn or has something to
// play; the largest on screen of equals, else the longest. Controls for what's playing (core/playerScript.ts) picks by the same rule
// among the ones that were begun; here a video nobody has started yet counts too, because a link can lead to it.
import { MOMENT_LIMITS } from "./moments";

export const momentScript = (to?: number): string => {
  const go = to !== undefined && Number.isFinite(to) && to >= 0 ? to : -1;
  return `(function(){try{var to=${go},m=document.querySelectorAll('video,audio'),n=Math.min(m.length,50),v=null,bs=-1,ba=-1,bd=-1,i;
function num(x){return typeof x==='number'&&isFinite(x)?x:-1;}
for(i=0;i<n;i++){var e=m[i],on=!e.paused&&!e.ended,a=0;
try{var r=e.getBoundingClientRect();a=Math.max(0,r.width)*Math.max(0,r.height);}catch(x){}
var has=!!(e.currentSrc||e.src||e.srcObject||e.querySelector('source'));if(!has)continue;
var s=on&&!e.muted&&e.volume>0?4:on?3:e.currentTime>0?2:a>0?1:0,d=num(e.duration);
if(s>bs||(s===bs&&(a>ba||(a===ba&&d>bd)))){v=e;bs=s;ba=a;bd=d;}}
if(!v)return {found:false};
var len=num(v.duration),live=v.duration===Infinity;
if(!live)try{var yt=document.querySelector('.ytp-live .ytp-live-badge:not([disabled])');live=!!yt&&yt.getClientRects().length>0;}catch(x){}
if(to>=0&&!live&&(len<0||to<=len)){if(v.readyState===0&&v.preload==='none')v.preload='metadata';v.currentTime=to;}
var said='';try{for(i=0;i<v.textTracks.length&&!said;i++){var k=v.textTracks[i];if(k.mode==='disabled'||(k.kind!=='captions'&&k.kind!=='subtitles'))continue;
var c=k.activeCues||[];for(var j=0;j<c.length&&j<4;j++)said+=(said?' ':'')+String(c[j].text||'').replace(/<[^>]*>/g,'');}}catch(x){}
if(!said)try{var g=document.querySelectorAll('.ytp-caption-segment');for(i=0;i<g.length&&i<8;i++)said+=(said?' ':'')+g[i].textContent;}catch(x){}
return {found:true,at:num(v.currentTime),length:len,live:live,on:!v.paused&&!v.ended,said:said.slice(0,${MOMENT_LIMITS.said * 4})};
}catch(e){return null;}})()`;
};
