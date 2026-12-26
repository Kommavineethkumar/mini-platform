// The page script behind Controls for what's playing (Labs, `labsPlayer`; core/player.ts reads its answer, player.ts runs it). It
// looks at the top document's first 50 `video` and `audio` elements, picks the one the person would mean, does at most one thing
// to it and says how it stands. It leaves nothing behind in the page. Pausing and starting are `mediaScript`'s (core/scripts.ts).
//
// Which element: one that plays with sound, else a paused one that was being heard, else one that plays silently; the largest on
// screen of equals, else the longest. The answer is the page's word, so core/player.ts checks every field.

/** What the script does before it answers: nothing (`read`), or one change to the element it picked. */
export type PlayerDo = { do: "read" } | { do: "seek" | "skip" | "rate"; to: number } | { do: "pip" | "unpip" };

export const PLAYER_ELEMENTS = 50;
export const PLAYER_WORDS = 200;

export const playerScript = (op: PlayerDo) => {
  const to = "to" in op && Number.isFinite(op.to) ? op.to : 0;
  return `(function(){try{var op=${JSON.stringify(op.do)},to=${to};
var m=document.querySelectorAll('video,audio'),n=Math.min(m.length,${PLAYER_ELEMENTS}),best=null,bs=-1,ba=-1,bd=-1,i;
function num(x){return typeof x==='number'&&isFinite(x)?x:-1;}
function area(e){try{var r=e.getBoundingClientRect();return Math.max(0,r.width)*Math.max(0,r.height);}catch(x){return 0;}}
for(i=0;i<n;i++){var e=m[i],on=!e.paused&&!e.ended,snd=!e.muted&&e.volume>0;
var s=on&&snd?4:(!on&&snd&&e.currentTime>0&&e.readyState>=1?3:(on?2:0));if(!s)continue;
var a=area(e),d=num(e.duration);
if(s>bs||(s===bs&&(a>ba||(a===ba&&d>bd)))){best=e;bs=s;ba=a;bd=d;}}
if(!best)return {found:n,on:false};
var v=best,len=num(v.duration),vid=v.tagName==='VIDEO'&&v.videoWidth>0;
var ends=-1;try{if(v.seekable&&v.seekable.length)ends=num(v.seekable.end(v.seekable.length-1));}catch(x){}
var can=len>0&&ends>0,from=num(v.currentTime);
var wk=vid&&typeof v.webkitSupportsPresentationMode==='function'&&typeof v.webkitSetPresentationMode==='function'&&!!v.webkitSupportsPresentationMode('picture-in-picture');
var std=vid&&!!document.pictureInPictureEnabled&&!v.disablePictureInPicture&&typeof v.requestPictureInPicture==='function';
if((op==='seek'||op==='skip')&&can){v.currentTime=Math.max(0,Math.min(ends,op==='skip'?v.currentTime+to:to));}
if(op==='rate'&&to>=0.25&&to<=4){v.playbackRate=to;}
if(op==='pip'){if(wk)v.webkitSetPresentationMode('picture-in-picture');else if(std){var p=v.requestPictureInPicture();if(p&&p.catch)p.catch(function(){});}}
if(op==='unpip'){if(wk&&v.webkitPresentationMode==='picture-in-picture')v.webkitSetPresentationMode('inline');else if(document.pictureInPictureElement){var q=document.exitPictureInPicture();if(q&&q.catch)q.catch(function(){});}}
var pin=false;try{pin=v.webkitPresentationMode==='picture-in-picture'||(!!document.pictureInPictureElement&&document.pictureInPictureElement===v);}catch(x){}
var title='',by='';try{var md=navigator.mediaSession&&navigator.mediaSession.metadata;if(md){title=String(md.title||'').slice(0,${PLAYER_WORDS});by=String(md.artist||'').slice(0,${PLAYER_WORDS});}}catch(x){}
return {found:n,on:!v.paused&&!v.ended,ended:!!v.ended,sound:!v.muted&&v.volume>0,video:vid,at:num(v.currentTime),from:from,length:len,seek:can,rate:num(v.playbackRate),pip:pin?'on':(wk||std?'can':''),title:title,by:by};
}catch(e){return null;}})()`;
};
