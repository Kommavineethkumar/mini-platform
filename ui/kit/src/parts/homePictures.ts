// A picture for a name the person typed ("Car insurance", "Water the plants", "Maya's birthday"), from everyday words only. Apps whose rows
// have no kind of their own use it, so the same thing looks the same in all of them. No word found: the app says what to show. Pure.
import * as G from "./homeGlyphs";
import type { HomeTone } from "./homeApp";

export interface KindPicture { glyph: string; tone: HomeTone }

/** Looked through in this order: "car insurance" is insurance, "birthday dinner" a birthday. */
const WORDS: readonly [glyph: string, tone: HomeTone, words: string][] = [
  [G.phoneCallGlyph, "pink", "call ring"],
  [G.shieldCheckGlyph, "teal", "insurance insured warranty policy"],
  [G.cakeGlyph, "pink", "birthday bday cake"],
  [G.partyPopperGlyph, "pink", "party wedding anniversary festival diwali christmas eid pongal holi celebration"],
  [G.giftGlyph, "pink", "gift present"],
  [G.fuelGlyph, "orange", "fuel petrol diesel gas"],
  [G.fileCheckGlyph, "blue", "exam test certificate licence license passport visa tax permit renewal"],
  [G.graduationGlyph, "blue", "school college course class lesson tuition fees study homework graduation"],
  [G.pillGlyph, "red", "medicine pill vitamin pharmacy doctor dentist hospital clinic checkup health"],
  [G.pawGlyph, "amber", "dog cat pet vet litter puppy kitten"],
  [G.sproutGlyph, "green", "plant plants garden flower lawn weed"],
  [G.dropletsGlyph, "blue", "water filter purifier plumber leak swim"],
  [G.airVentGlyph, "teal", "ac aircon conditioner cooler heater vent fan"],
  [G.washerGlyph, "blue", "washing laundry clothes sheets washer dryer towels ironing"],
  [G.fridgeGlyph, "teal", "fridge refrigerator freezer"],
  [G.microwaveGlyph, "red", "microwave oven toaster stove kettle blender mixer"],
  [G.trashCanGlyph, "green", "bin bins rubbish trash garbage recycling waste compost"],
  [G.broomGlyph, "violet", "clean cleaning cleaner sweep mop dust vacuum tidy bathroom toilet kitchen floor windows wipe hoover"],
  [G.wrenchGlyph, "orange", "repair service fix mechanic drill tool tools ladder hammer wrench maintenance"],
  [G.wifiGlyph, "blue", "internet wifi broadband router fibre"],
  [G.phoneOutlineGlyph, "blue", "phone mobile iphone ipad tablet sim recharge"],
  [G.zapPlugGlyph, "amber", "electricity power battery charger cable plug bulb electric"],
  [G.flameGlyph, "orange", "cylinder lpg heating fire candle"],
  [G.headphonesGlyph, "violet", "headphones earphones earbuds speaker airpods"],
  [G.cameraGlyph, "violet", "camera lens photo photos tripod"],
  [G.guitarGlyph, "amber", "guitar piano keyboard violin drum instrument practise practice"],
  [G.musicNoteGlyph, "pink", "music song concert spotify"],
  [G.gamepadGlyph, "violet", "game games gaming console toy toys play"],
  [G.laptopOutlineGlyph, "blue", "laptop macbook computer monitor pc backup"],
  [G.tvGlyph, "blue", "tv television streaming netflix"],
  [G.filmGlyph, "red", "film movie cinema theatre show"],
  [G.podcastGlyph, "violet", "podcast radio"],
  [G.bookOpenGlyph, "blue", "book books read reading library magazine newspaper write journal"],
  [G.moonNightGlyph, "violet", "sleep bedtime meditate meditation yoga stretch"],
  [G.sunriseGlyph, "amber", "wake morning sunrise"],
  [G.footprintsGlyph, "green", "walk run running steps shoes hike jog"],
  [G.bikeGlyph, "green", "bike bicycle cycle cycling scooter"],
  [G.dumbbellGlyph, "orange", "gym workout exercise fitness training pushups sport sports"],
  [G.coffeeGlyph, "amber", "coffee chai tea cafe breakfast snack"],
  [G.basketGlyph, "green", "groceries grocery supermarket market shopping vegetables fruit milk"],
  [G.utensilsGlyph, "orange", "food pizza dinner lunch meal restaurant eat eating dishes cook cooking takeaway"],
  [G.glassGlyph, "pink", "drink drinks bar juice alcohol"],
  [G.planeGlyph, "blue", "flight flights plane airport"],
  [G.luggageGlyph, "teal", "trip travel holiday vacation suitcase hotel tour goa beach"],
  [G.busGlyph, "teal", "bus metro train taxi cab transport auto commute ticket tickets"],
  [G.carGlyph, "red", "car vehicle parking tyre tyres"],
  [G.houseGlyph, "orange", "rent home house flat apartment mortgage move moving"],
  [G.sofaGlyph, "amber", "sofa chair table desk furniture shelf"],
  [G.bedGlyph, "violet", "bed mattress pillow blanket bedroom"],
  [G.lampGlyph, "amber", "lamp light lights"],
  [G.shirtGlyph, "pink", "shirt dress jacket coat jeans suit clothing"],
  [G.bankGlyph, "amber", "bank loan emi savings investment sip"],
  [G.banknoteGlyph, "green", "salary pay income refund money bonus cash"],
  [G.handCoinsGlyph, "green", "donation charity repay lend borrow owe"],
  [G.repeatGlyph, "violet", "subscription membership"],
  [G.heartGlyph, "red", "family mom mum dad parents love baby date"],
];

const BY_WORD = new Map<string, KindPicture>();
const RANK = new Map<string, number>();
for (const [i, [glyph, tone, words]] of WORDS.entries()) for (const w of words.split(" ")) if (!BY_WORD.has(w)) { BY_WORD.set(w, { glyph, tone }); RANK.set(w, i); }

/** The picture of the first kind of thing a name speaks of, or `other` when it speaks of none that is known. */
export function pictureOf(name: string): KindPicture | null;
export function pictureOf(name: string, other: KindPicture): KindPicture;
export function pictureOf(name: string, other: KindPicture | null = null): KindPicture | null {
  let best = Number.POSITIVE_INFINITY, found = other;
  for (const said of name.toLowerCase().replace(/wi-fi/g, "wifi").replace(/['’]s\b/g, "").match(/\p{L}+/gu) ?? []) {
    const w = BY_WORD.has(said) ? said : said.replace(/(es|s)$/, (end) => (end === "es" && BY_WORD.has(said.slice(0, -1)) ? "e" : ""));
    const at = RANK.get(w);
    if (at !== undefined && at < best) { best = at; found = BY_WORD.get(w) ?? found; }
  }
  return found;
}
