// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md): countries, their calling codes and the regions a form may
// ask for by another name than the one the person wrote. Pure. Country names come from the system (Intl), in the page's language.

/** ISO 3166 codes with their calling code. Countries that share one share a row. */
const CALLING = "1:US CA AG AI AS BB BM BS DM DO GD GU JM KN KY LC MP MS PR SX TC TT VC VG VI|7:RU KZ|20:EG|27:ZA|30:GR|31:NL|32:BE|33:FR|34:ES|36:HU|39:IT VA|40:RO|41:CH|43:AT|44:GB GG IM JE|45:DK|46:SE|47:NO SJ|48:PL|49:DE|51:PE|52:MX|53:CU|54:AR|55:BR|56:CL|57:CO|58:VE|60:MY|61:AU CC CX|62:ID|63:PH|64:NZ|65:SG|66:TH|81:JP|82:KR|84:VN|86:CN|90:TR|91:IN|92:PK|93:AF|94:LK|95:MM|98:IR|211:SS|212:MA EH|213:DZ|216:TN|218:LY|220:GM|221:SN|222:MR|223:ML|224:GN|225:CI|226:BF|227:NE|228:TG|229:BJ|230:MU|231:LR|232:SL|233:GH|234:NG|235:TD|236:CF|237:CM|238:CV|239:ST|240:GQ|241:GA|242:CG|243:CD|244:AO|245:GW|246:IO|248:SC|249:SD|250:RW|251:ET|252:SO|253:DJ|254:KE|255:TZ|256:UG|257:BI|258:MZ|260:ZM|261:MG|262:RE YT|263:ZW|264:NA|265:MW|266:LS|267:BW|268:SZ|269:KM|290:SH|291:ER|297:AW|298:FO|299:GL|350:GI|351:PT|352:LU|353:IE|354:IS|355:AL|356:MT|357:CY|358:FI AX|359:BG|370:LT|371:LV|372:EE|373:MD|374:AM|375:BY|376:AD|377:MC|378:SM|380:UA|381:RS|382:ME|383:XK|385:HR|386:SI|387:BA|389:MK|420:CZ|421:SK|423:LI|500:FK|501:BZ|502:GT|503:SV|504:HN|505:NI|506:CR|507:PA|508:PM|509:HT|590:GP BL MF|591:BO|592:GY|593:EC|594:GF|595:PY|596:MQ|597:SR|598:UY|599:CW BQ|670:TL|672:NF|673:BN|674:NR|675:PG|676:TO|677:SB|678:VU|679:FJ|680:PW|681:WF|682:CK|683:NU|685:WS|686:KI|687:NC|688:TV|689:PF|690:TK|691:FM|692:MH|850:KP|852:HK|853:MO|855:KH|856:LA|880:BD|886:TW|960:MV|961:LB|962:JO|963:SY|964:IQ|965:KW|966:SA|967:YE|968:OM|970:PS|971:AE|972:IL|973:BH|974:QA|975:BT|976:MN|977:NP|992:TJ|993:TM|994:AZ|995:GE|996:KG|998:UZ";
const codeOf = new Map<string, string>();
for (const row of CALLING.split("|")) { const [code = "", list = ""] = row.split(":"); for (const c of list.split(" ")) codeOf.set(c, code); }

export const COUNTRIES: readonly string[] = [...codeOf.keys()].sort();
export const isCountry = (v: unknown): v is string => typeof v === "string" && codeOf.has(v);
export const callingCode = (country: string): string => codeOf.get(country) ?? "";
const CODES = new Set(codeOf.values());
/** The calling code an international number starts with. No code is the start of another one, so the first that fits is the one. */
export const callingCodeIn = (digits: string): string => { for (let n = 1; n <= 3; n++) if (CODES.has(digits.slice(0, n))) return digits.slice(0, n); return ""; };

/** Where a number dialled inside the country starts with a 0 that goes away behind the calling code. */
const ZERO = new Set("AE AF AL AM AT AU AZ BA BD BE BG CH DE DZ EC EG ET FI FR GB GG GH HR ID IE IL IM IQ IR JE JO JP KE KG KH KR LA LB LK LY MA MD ME MK MM MY NG NL NZ PH PK PY RO RS RW SA SD SE SI SK SS SY TH TR TW TZ UA UG VE VN YE ZA ZM ZW XK AX".split(" "));
export const dialsZero = (country: string): boolean => ZERO.has(country);

const namers = new Map<string, Intl.DisplayNames | null>();
/** A country's name in a language, or its code where the system has none. */
export function countryName(country: string, lang = "en"): string {
  if (!namers.has(lang)) { let n: Intl.DisplayNames | null = null; try { n = new Intl.DisplayNames([lang], { type: "region" }); } catch { /* not a language it knows */ } namers.set(lang, n); }
  try { return namers.get(lang)?.of(country) ?? country; } catch { return country; }
}
/** Names sites use that the system does not. */
const ALSO: Record<string, string> = {
  US: "United States of America|USA|U.S.A.|U.S.|America", GB: "Great Britain|UK|U.K.|United Kingdom of Great Britain and Northern Ireland|England", KR: "South Korea|Korea|Republic of Korea|Korea, Republic of|Korea, South",
  KP: "North Korea|Korea, Democratic People's Republic of", RU: "Russian Federation", VN: "Viet Nam", CZ: "Czech Republic|Czechia", NL: "The Netherlands|Holland", TR: "Turkey|Türkiye", IR: "Iran, Islamic Republic of", TW: "Taiwan, Province of China",
  MK: "Macedonia|North Macedonia", MD: "Moldova, Republic of", TZ: "Tanzania, United Republic of", BO: "Bolivia, Plurinational State of", VE: "Venezuela, Bolivarian Republic of", SY: "Syrian Arab Republic", LA: "Lao People's Democratic Republic", HK: "Hong Kong", MO: "Macao|Macau", CI: "Ivory Coast|Cote d'Ivoire",
};
/** Every way a page may write this country, the page's own language first. */
export const countryWords = (country: string, lang: string): string[] =>
  [...new Set([lang, "en", "de", "fr", "es", "it", "pt", "nl", "pl", "tr", "ru", "ja", "zh", "ko", "sv", "da"].map((l) => countryName(country, l || "en")).concat((ALSO[country] ?? "").split("|"), country).filter(Boolean))];

/** Regions by country: `code:name`, more names after `/`. */
const REGIONS: Record<string, string> = {
  US: "AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia/Washington DC|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming",
  CA: "AB:Alberta|BC:British Columbia/Colombie-Britannique|MB:Manitoba|NB:New Brunswick/Nouveau-Brunswick|NL:Newfoundland and Labrador/Terre-Neuve-et-Labrador|NS:Nova Scotia/Nouvelle-Écosse|NT:Northwest Territories|NU:Nunavut|ON:Ontario|PE:Prince Edward Island/Île-du-Prince-Édouard|QC:Quebec/Québec|SK:Saskatchewan|YT:Yukon",
  AU: "ACT:Australian Capital Territory|NSW:New South Wales|NT:Northern Territory|QLD:Queensland|SA:South Australia|TAS:Tasmania|VIC:Victoria|WA:Western Australia",
  IN: "AN:Andaman and Nicobar Islands|AP:Andhra Pradesh|AR:Arunachal Pradesh|AS:Assam|BR:Bihar|CH:Chandigarh|CT:Chhattisgarh|DH:Dadra and Nagar Haveli and Daman and Diu|DL:Delhi/New Delhi|GA:Goa|GJ:Gujarat|HR:Haryana|HP:Himachal Pradesh|JK:Jammu and Kashmir|JH:Jharkhand|KA:Karnataka|KL:Kerala|LA:Ladakh|LD:Lakshadweep|MP:Madhya Pradesh|MH:Maharashtra|MN:Manipur|ML:Meghalaya|MZ:Mizoram|NL:Nagaland|OR:Odisha/Orissa|PY:Puducherry/Pondicherry|PB:Punjab|RJ:Rajasthan|SK:Sikkim|TN:Tamil Nadu|TG:Telangana|TR:Tripura|UP:Uttar Pradesh|UT:Uttarakhand|WB:West Bengal",
  DE: "BW:Baden-Württemberg|BY:Bayern/Bavaria|BE:Berlin|BB:Brandenburg|HB:Bremen|HH:Hamburg|HE:Hessen/Hesse|MV:Mecklenburg-Vorpommern|NI:Niedersachsen/Lower Saxony|NW:Nordrhein-Westfalen/North Rhine-Westphalia|RP:Rheinland-Pfalz/Rhineland-Palatinate|SL:Saarland|SN:Sachsen/Saxony|ST:Sachsen-Anhalt/Saxony-Anhalt|SH:Schleswig-Holstein|TH:Thüringen/Thuringia",
  BR: "AC:Acre|AL:Alagoas|AP:Amapá|AM:Amazonas|BA:Bahia|CE:Ceará|DF:Distrito Federal|ES:Espírito Santo|GO:Goiás|MA:Maranhão|MT:Mato Grosso|MS:Mato Grosso do Sul|MG:Minas Gerais|PA:Pará|PB:Paraíba|PR:Paraná|PE:Pernambuco|PI:Piauí|RJ:Rio de Janeiro|RN:Rio Grande do Norte|RS:Rio Grande do Sul|RO:Rondônia|RR:Roraima|SC:Santa Catarina|SP:São Paulo|SE:Sergipe|TO:Tocantins",
  JP: "01:北海道/Hokkaido|02:青森県/Aomori|03:岩手県/Iwate|04:宮城県/Miyagi|05:秋田県/Akita|06:山形県/Yamagata|07:福島県/Fukushima|08:茨城県/Ibaraki|09:栃木県/Tochigi|10:群馬県/Gunma|11:埼玉県/Saitama|12:千葉県/Chiba|13:東京都/Tokyo/東京|14:神奈川県/Kanagawa|15:新潟県/Niigata|16:富山県/Toyama|17:石川県/Ishikawa|18:福井県/Fukui|19:山梨県/Yamanashi|20:長野県/Nagano|21:岐阜県/Gifu|22:静岡県/Shizuoka|23:愛知県/Aichi|24:三重県/Mie|25:滋賀県/Shiga|26:京都府/Kyoto/京都|27:大阪府/Osaka/大阪|28:兵庫県/Hyogo|29:奈良県/Nara|30:和歌山県/Wakayama|31:鳥取県/Tottori|32:島根県/Shimane|33:岡山県/Okayama|34:広島県/Hiroshima|35:山口県/Yamaguchi|36:徳島県/Tokushima|37:香川県/Kagawa|38:愛媛県/Ehime|39:高知県/Kochi|40:福岡県/Fukuoka|41:佐賀県/Saga|42:長崎県/Nagasaki|43:熊本県/Kumamoto|44:大分県/Oita|45:宮崎県/Miyazaki|46:鹿児島県/Kagoshima|47:沖縄県/Okinawa",
};
/** Countries whose addresses are not complete without the region. */
export const needsRegion = (country: string): boolean => country in REGIONS && country !== "DE" || ["MX", "CN", "MY", "IT", "ES", "ID", "AR", "TH", "PH", "NG"].includes(country);

/** Everything the same region is called, the person's own word first, and its short code. */
export function regionWords(region: string, country: string, same: (a: string, b: string) => boolean): { words: string[]; code: string } {
  for (const row of (REGIONS[country] ?? "").split("|")) {
    const at = row.indexOf(":"), code = row.slice(0, at), names = row.slice(at + 1).split("/");
    if (at > 0 && (same(code, region) || names.some((n) => same(n, region)))) return { words: [...new Set([region, ...names])], code };
  }
  return { words: [region], code: "" };
}
