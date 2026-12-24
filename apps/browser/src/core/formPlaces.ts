// Countries and regions for "Fill in with my details": a page's list may name a country by its two or three letter code or by its name
// in the page's language, and a region by its code or its name. Pure.
//
// Country names come from the engine (Intl.DisplayNames), so only the codes are kept here. Region codes are kept for the countries
// whose forms usually ask for one by code; anywhere else a region is matched by the words the person saved.

/** ISO 3166-1: the two letter code followed by the three letter one. */
const CODES = "ADAND AEARE AFAFG AGATG AIAIA ALALB AMARM AOAGO AQATA ARARG ASASM ATAUT AUAUS AWABW AXALA AZAZE BABIH BBBRB BDBGD BEBEL BFBFA BGBGR BHBHR BIBDI BJBEN BLBLM BMBMU BNBRN BOBOL BQBES BRBRA BSBHS BTBTN BVBVT BWBWA BYBLR BZBLZ CACAN CCCCK CDCOD CFCAF CGCOG CHCHE CICIV CKCOK CLCHL CMCMR CNCHN COCOL CRCRI CUCUB CVCPV CWCUW CXCXR CYCYP CZCZE DEDEU DJDJI DKDNK DMDMA DODOM DZDZA ECECU EEEST EGEGY EHESH ERERI ESESP ETETH FIFIN FJFJI FKFLK FMFSM FOFRO FRFRA GAGAB GBGBR GDGRD GEGEO GFGUF GGGGY GHGHA GIGIB GLGRL GMGMB GNGIN GPGLP GQGNQ GRGRC GSSGS GTGTM GUGUM GWGNB GYGUY HKHKG HMHMD HNHND HRHRV HTHTI HUHUN IDIDN IEIRL ILISR IMIMN ININD IOIOT IQIRQ IRIRN ISISL ITITA JEJEY JMJAM JOJOR JPJPN KEKEN KGKGZ KHKHM KIKIR KMCOM KNKNA KPPRK KRKOR KWKWT KYCYM KZKAZ LALAO LBLBN LCLCA LILIE LKLKA LRLBR LSLSO LTLTU LULUX LVLVA LYLBY MAMAR MCMCO MDMDA MEMNE MFMAF MGMDG MHMHL MKMKD MLMLI MMMMR MNMNG MOMAC MPMNP MQMTQ MRMRT MSMSR MTMLT MUMUS MVMDV MWMWI MXMEX MYMYS MZMOZ NANAM NCNCL NENER NFNFK NGNGA NINIC NLNLD NONOR NPNPL NRNRU NUNIU NZNZL OMOMN PAPAN PEPER PFPYF PGPNG PHPHL PKPAK PLPOL PMSPM PNPCN PRPRI PSPSE PTPRT PWPLW PYPRY QAQAT REREU ROROU RSSRB RURUS RWRWA SASAU SBSLB SCSYC SDSDN SESWE SGSGP SHSHN SISVN SJSJM SKSVK SLSLE SMSMR SNSEN SOSOM SRSUR SSSSD STSTP SVSLV SXSXM SYSYR SZSWZ TCTCA TDTCD TFATF TGTGO THTHA TJTJK TKTKL TLTLS TMTKM TNTUN TOTON TRTUR TTTTO TVTUV TWTWN TZTZA UAUKR UGUGA UMUMI USUSA UYURY UZUZB VAVAT VCVCT VEVEN VGVGB VIVIR VNVNM VUVUT WFWLF WSWSM YEYEM YTMYT ZAZAF ZMZMB ZWZWE";
const ALPHA3 = new Map(CODES.split(" ").map((c) => [c.slice(0, 2), c.slice(2)]));
export const isCountry = (code: string): boolean => ALPHA3.has(code);

const REGIONS: Record<string, string> = {
  US: "AL Alabama|AK Alaska|AS American Samoa|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|GU Guam|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|MP Northern Mariana Islands|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|PR Puerto Rico|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VI Virgin Islands|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming",
  CA: "AB Alberta|BC British Columbia|MB Manitoba|NB New Brunswick|NL Newfoundland and Labrador|NT Northwest Territories|NS Nova Scotia|NU Nunavut|ON Ontario|PE Prince Edward Island|QC Quebec|SK Saskatchewan|YT Yukon",
  AU: "ACT Australian Capital Territory|NSW New South Wales|NT Northern Territory|QLD Queensland|SA South Australia|TAS Tasmania|VIC Victoria|WA Western Australia",
  BR: "AC Acre|AL Alagoas|AP Amapá|AM Amazonas|BA Bahia|CE Ceará|DF Distrito Federal|ES Espírito Santo|GO Goiás|MA Maranhão|MT Mato Grosso|MS Mato Grosso do Sul|MG Minas Gerais|PR Paraná|PB Paraíba|PA Pará|PE Pernambuco|PI Piauí|RN Rio Grande do Norte|RS Rio Grande do Sul|RJ Rio de Janeiro|RO Rondônia|RR Roraima|SC Santa Catarina|SE Sergipe|SP São Paulo|TO Tocantins",
};

/** Names in everyday use that the engine's own list does not give. */
const ALSO: Record<string, string[]> = {
  US: ["USA", "U.S.A.", "U.S.", "United States of America"],
  GB: ["UK", "U.K.", "Great Britain", "United Kingdom of Great Britain and Northern Ireland"],
  CZ: ["Czech Republic"], TR: ["Turkey"], KR: ["Korea, Republic of", "Republic of Korea", "Korea"], RU: ["Russian Federation"],
  VN: ["Viet Nam"], CI: ["Ivory Coast"], NL: ["The Netherlands", "Holland"], AE: ["UAE"], MK: ["Macedonia"], MD: ["Moldova, Republic of"],
  TW: ["Taiwan"], HK: ["Hong Kong"], MO: ["Macau", "Macao"], IR: ["Iran, Islamic Republic of"], TZ: ["Tanzania, United Republic of"],
  VE: ["Venezuela, Bolivarian Republic of"], BO: ["Bolivia, Plurinational State of"], LA: ["Lao People's Democratic Republic"], SY: ["Syrian Arab Republic"],
};

/** The languages field labels and country names are read in. */
export const FORM_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "nl", "ja", "zh"] as const;

/**
 * Words as they are compared: no accents, case, punctuation or extra spaces. Only the marks on Latin, Greek and Cyrillic letters go:
 * in Japanese the mark makes another letter.
 */
export function plainWords(s: string): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/ß/g, "ss").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

const displayNames = new Map<string, Intl.DisplayNames | null>();
function namesIn(lang: string): Intl.DisplayNames | null {
  let d = displayNames.get(lang);
  if (d === undefined) {
    try { d = new Intl.DisplayNames([lang], { type: "region", fallback: "none" }); } catch { d = null; }
    displayNames.set(lang, d);
  }
  return d;
}

export function countryName(code: string, lang = "en"): string {
  return (isCountry(code) && namesIn(lang)?.of(code)) || code;
}

/** Every country for the details form, by name. */
export function countryChoices(): { value: string; label: string }[] {
  return [...ALPHA3.keys()].map((value) => ({ value, label: countryName(value) })).sort((a, b) => a.label.localeCompare(b.label, "en"));
}

export interface PageOption { value: string; text: string }

/** The place in a page's list of the saved country, or -1. A list of dialling codes ("+44 United Kingdom") is not a list of countries. */
export function matchCountry(options: readonly PageOption[], code: string, pageLang?: string): number {
  if (!isCountry(code)) return -1;
  const names = new Set([...FORM_LANGUAGES, ...(pageLang ? [pageLang] : [])].map((l) => plainWords(countryName(code, l))));
  for (const n of ALSO[code] ?? []) names.add(plainWords(n));
  names.delete(plainWords(code));
  const usable = (o: PageOption) => !/\+\s?\d/.test(o.text);
  const named = options.findIndex((o) => usable(o) && [o.text, o.text.replace(/\([^)]*\)/g, " "), o.value].some((t) => names.has(plainWords(t))));
  if (named >= 0) return named;
  const codes = new Set([code, ALPHA3.get(code)]);
  return options.findIndex((o) => usable(o) && [o.value, o.text].some((t) => codes.has(t.trim().toUpperCase())));
}

/** A region as its code and its name, where the country's codes are known; otherwise the words as saved. */
export function regionOf(region: string, country: string): { name: string; code?: string } {
  const want = plainWords(region);
  for (const row of (REGIONS[country] ?? "").split("|")) {
    const at = row.indexOf(" "), code = row.slice(0, at), name = row.slice(at + 1);
    if (at > 0 && (want === code.toLowerCase() || want === plainWords(name))) return { name, code };
  }
  return { name: region };
}

/** The place in a page's list of the saved region, or -1. */
export function matchRegion(options: readonly PageOption[], region: string, country: string): number {
  if (!region) return -1;
  const { name, code } = regionOf(region, country);
  const names = new Set([plainWords(name), plainWords(region)]);
  const named = options.findIndex((o) => [o.text, o.text.replace(/\([^)]*\)/g, " "), o.value].some((t) => names.has(plainWords(t))));
  if (named >= 0 || !code) return named;
  // "CA", or "US-CA" as ISO writes it.
  const codes = new Set([code, `${country}-${code}`]);
  return options.findIndex((o) => [o.value, o.text].some((t) => codes.has(t.trim().toUpperCase())));
}

/** The place in a page's list whose words are `text`, or -1. */
export const matchWords = (options: readonly PageOption[], text: string): number =>
  text ? options.findIndex((o) => plainWords(o.text) === plainWords(text) || plainWords(o.value) === plainWords(text)) : -1;
