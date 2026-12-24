// The page script behind "Add a booking to Trips". It only reads, on the person's press, and answers plain data that core/pageBooking.ts
// checks again: what the page says of its reservations for machines (schema.org as JSON-LD and as microdata), and the lines a person
// sees. Hidden and struck-out words are left out: a time that moved is often shown as the old one crossed out beside the new.
//
// Nothing that is typed or chosen in a form is looked at. Of the page's data only the fields in KEEP are copied, so the traveller's name,
// their ticket and their membership stay behind, and so do the lines about papers and payment (`PERSONAL`).
import { BOOKING_LIMITS, PERSONAL } from "./pageBooking";

const KEEP = ("@type reservationFor subReservation reservationNumber confirmationNumber reservationId reservationStatus eventStatus provider airline iataCode rentalCompany "
  + "flightNumber trainNumber trainName busNumber busName departureAirport arrivalAirport departureStation arrivalStation departureBusStop arrivalBusStop departureBoatTerminal arrivalBoatTerminal "
  + "departureTime arrivalTime departureTerminal checkinTime checkoutTime checkinDate checkoutDate checkInTime checkOutTime checkInDate checkOutDate pickupTime dropoffTime pickupLocation startTime endTime "
  + "startDate endDate name location address streetAddress postalCode addressLocality addressCountry telephone").split(" ");

export const pageBookingScript = (): string => `(function(){
var L=${JSON.stringify(BOOKING_LIMITS)},P=${JSON.stringify(PERSONAL)},KEEP=${JSON.stringify(KEEP)};
var until=Date.now()+L.ms,seen=0,nodes=0,late=function(){return Date.now()>until||seen>L.elements;};
function tidy(s){return String(s==null?'':s).replace(/\\s+/g,' ').trim();}
function typesOf(x){var t=x['@type'];t=Array.isArray(t)?t:[t];return t.filter(function(s){return typeof s==='string';}).map(function(s){return s.replace(/^.*[\\/:#]/,'');});}
function known(x){return typesOf(x).some(function(t){return /(?:Reservation|Event)$|^(?:Flight|TrainTrip|BusTrip|BoatTrip|Festival)$/.test(t);});}

// ---- what the page says for machines
var things=[],byId={};
function ref(x){var k=Object.keys(x);return k.length===1&&typeof x['@id']==='string'?byId['#'+x['@id']]||x:x;}
function small(x,depth){
  if(typeof x==='string')return x.slice(0,L.text);
  if(typeof x==='number')return isFinite(x)?x:undefined;
  if(!x||typeof x!=='object'||depth>L.depth||++nodes>L.nodes||late())return undefined;
  if(Array.isArray(x))return x.slice(0,10).map(function(y){return small(y,depth+1);}).filter(function(y){return y!==undefined;});
  x=ref(x);var o={};
  KEEP.forEach(function(k){if(k==='subReservation'||!Object.prototype.hasOwnProperty.call(x,k))return;var v=small(x[k],depth+1);if(v!==undefined)o[k]=v;});
  return o;
}
function take(x,depth){
  if(!x||typeof x!=='object'||depth>7||things.length>=L.things||++nodes>L.nodes||late())return;
  if(Array.isArray(x)){x.slice(0,200).forEach(function(y){take(y,depth+1);});return;}
  x=ref(x);
  var parts=x.subReservation;
  // A package is its parts, and each may leave the code to the whole.
  if(parts){(Array.isArray(parts)?parts:[parts]).slice(0,L.things).forEach(function(y){if(y&&typeof y==='object'){y=ref(y);take(y.reservationNumber||!x.reservationNumber?y:Object.assign({},y,{reservationNumber:x.reservationNumber}),depth+1);}});}
  else if(known(x)){var s=small(x,0);if(s)things.push(s);return;}
  ['@graph','mainEntity','itemListElement','item','about'].forEach(function(k){if(x[k])take(x[k],depth+1);});
}
try{
  var parsed=[];
  Array.prototype.slice.call(document.querySelectorAll('script[type="application/ld+json" i]'),0,L.tags).forEach(function(s){
    var t=s.textContent||'';if(t.length>L.tag||late())return;
    try{parsed.push(JSON.parse(t));}catch(e){try{parsed.push(JSON.parse(t.replace(/^\\s*<!--|-->\\s*$/g,'').replace(/[\\u0000-\\u001f]+/g,' ').replace(/,\\s*([}\\]])/g,'$1')));}catch(e2){}}
  });
  parsed.forEach(function(p){var l=Array.isArray(p)?p:p&&Array.isArray(p['@graph'])?p['@graph']:[p];l.slice(0,1000).forEach(function(x){if(x&&typeof x['@id']==='string')byId['#'+x['@id']]=x;});});
  parsed.forEach(function(p){take(p,0);});
}catch(e){}
/** The same, written into the page's own elements. Fields of a form are never read. */
function said(el){
  if(/^(?:INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName))return '';
  var h=el.tagName==='LINK'||(el.tagName==='A'&&!tidy(el.textContent))?el.getAttribute('href'):'';
  return tidy(el.getAttribute('content')||el.getAttribute('datetime')||h||el.textContent).slice(0,L.text);
}
function micro(scope,depth){
  var o={'@type':(scope.getAttribute('itemtype')||'').split(/\\s+/)[0]},els=scope.querySelectorAll('[itemprop]');
  for(var i=0;i<els.length&&i<300&&!late();i++){
    var el=els[i],up=el.parentElement;while(up&&up!==scope&&!up.hasAttribute('itemscope'))up=up.parentElement;
    if(up!==scope)continue;
    el.getAttribute('itemprop').split(/\\s+/).forEach(function(k){
      if(KEEP.indexOf(k)<0)return;
      var v=el.hasAttribute('itemscope')?(depth<5?micro(el,depth+1):undefined):said(el);if(!v)return;
      o[k]=o[k]===undefined?v:[].concat(o[k],v).slice(0,20);
    });
  }
  return o;
}
try{
  Array.prototype.slice.call(document.querySelectorAll('[itemscope][itemtype*="schema.org/"]'),0,300).forEach(function(el){
    var up=el.parentElement&&el.parentElement.closest('[itemscope]');
    if(late()||things.length>=L.things||(up&&(el.getAttribute('itemprop')||'')!=='subReservation'&&known({'@type':up.getAttribute('itemtype')||''})))return;
    if(known({'@type':(el.getAttribute('itemtype')||'').split(/\\s+/)[0]}))take(micro(el,0),0);
  });
}catch(e){}

// ---- the lines a person sees
var SKIP={SCRIPT:1,STYLE:1,NOSCRIPT:1,TEMPLATE:1,INPUT:1,TEXTAREA:1,SELECT:1,BUTTON:1,OBJECT:1,IFRAME:1,VIDEO:1,AUDIO:1,CANVAS:1,SVG:1,NAV:1,FOOTER:1,S:1,DEL:1,STRIKE:1};
var lines=[],buf='';
function flush(){var t=tidy(buf);buf='';if(t&&lines.length<L.lines*2)lines.push(t.slice(0,L.line));}
function css(el){return el.ownerDocument.defaultView.getComputedStyle(el);}
function go(el,depth){
  if(depth>80||late()||lines.length>=L.lines*2)return;
  var kids=el.shadowRoot?el.shadowRoot.childNodes:el.tagName==='SLOT'&&el.assignedNodes&&el.assignedNodes().length?el.assignedNodes():el.childNodes;
  var mine=css(el),across=/flex|grid/.test(mine.display);
  for(var i=0;i<kids.length;i++){
    var k=kids[i];
    if(k.nodeType===3){if(mine.visibility!=='hidden')buf+=k.nodeValue;continue;}
    if(k.nodeType!==1||SKIP[k.tagName.toUpperCase()])continue;
    seen++;
    if(k.tagName==='BR'){flush();continue;}
    if(k.hidden||k.getAttribute('aria-hidden')==='true'||k.isContentEditable)continue;
    var s=css(k);if(s.display==='none'||/line-through/.test(s.textDecorationLine||s.textDecoration||''))continue;
    // A table's row is one line, and so is a term with what stands beside it.
    if(k.tagName==='TD'||k.tagName==='TH'){buf+=' ';go(k,depth+1);buf+='  ';continue;}
    if(k.tagName==='DD'){var p=lines.length?lines[lines.length-1]:'',d=k.previousElementSibling;flush();if(d&&d.tagName==='DT'&&p&&p===tidy(d.textContent).slice(0,L.line)&&!/\\d/.test(p)){lines.pop();buf=p.replace(/:$/,'')+': ';}go(k,depth+1);flush();continue;}
    if(/^(inline|contents|ruby)/.test(s.display)&&!across){go(k,depth+1);continue;}
    flush();go(k,depth+1);flush();
  }
}
try{go(document.body,0);flush();}catch(e){}
// What says who a person is, or how they paid, stays in the page.
var label=new RegExp(P.label,'iu'),masked=new RegExp(P.masked,'u'),strip=new RegExp(P.strip,'u'),digits=new RegExp(P.digits,'gu'),number=new RegExp(P.number,'u'),booked=new RegExp(P.booked,'i');
function card(s){var d=s.replace(/\\D/g,''),sum=0;for(var i=0;i<d.length;i++){var n=Number(d[d.length-1-i])*(i%2?2:1);sum+=n>9?n-9:n;}return d.length>=13&&sum%10===0;}
var papers=lines.some(function(l){return label.test(l);}),under=false;
lines=lines.filter(function(l){
  var alone=under;under=false;
  if(label.test(l)){under=!/\\d/.test(l);return false;}
  return !((alone&&!booked.test(l))||masked.test(l)||strip.test(l)||(l.match(digits)||[]).some(card)||(papers&&number.test(l)&&!booked.test(l)));
}).slice(0,L.lines);
return {url:location.href,lang:tidy(document.documentElement.lang).slice(0,35),things:things,lines:lines};
})()`;
