// The currencies the apps that keep amounts know, and which one to start with. A table of our own, not `Intl`: the worker's
// `Intl` knows eight currencies and English only (docs/CONTRACT.md, "Worker globals"), and the worker, the view and the tests
// have to agree on what a currency's smallest part is. Pure.

export interface Currency {
  /** ISO 4217, like `INR`. */
  code: string;
  /** Plain words for a sentence: "Indian rupees". */
  name: string;
  /** What is written beside an amount. The code itself where no sign is in common use. */
  symbol: string;
  /** How many decimals it has: 2 for most, 0 for yen, 3 for Kuwaiti dinars. */
  digits: 0 | 2 | 3;
}

const NO_PART = new Set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" "));
const THOUSAND_PARTS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));

/** `code|name|symbol`, by code. */
const TABLE =
  "AED|UAE dirhams;AFN|Afghan afghanis|؋;ALL|Albanian lekë;AMD|Armenian drams|֏;AOA|Angolan kwanzas|Kz;ARS|Argentine pesos|$;" +
  "AUD|Australian dollars|$;AWG|Aruban florins;AZN|Azerbaijani manats|₼;BAM|Bosnian marks|KM;BBD|Barbadian dollars|$;" +
  "BDT|Bangladeshi taka|৳;BHD|Bahraini dinars;BIF|Burundian francs;BMD|Bermudian dollars|$;BND|Brunei dollars|$;" +
  "BOB|Bolivian bolivianos|Bs;BRL|Brazilian reais|R$;BSD|Bahamian dollars|$;BTN|Bhutanese ngultrum;BWP|Botswana pula|P;" +
  "BYN|Belarusian roubles;BZD|Belize dollars|$;CAD|Canadian dollars|$;CDF|Congolese francs;CHF|Swiss francs;CLP|Chilean pesos|$;" +
  "CNY|Chinese yuan|¥;COP|Colombian pesos|$;CRC|Costa Rican colones|₡;CUP|Cuban pesos|$;CVE|Cape Verdean escudos;" +
  "CZK|Czech koruna|Kč;DJF|Djiboutian francs;DKK|Danish kroner|kr;DOP|Dominican pesos|$;DZD|Algerian dinars;EGP|Egyptian pounds|E£;" +
  "ERN|Eritrean nakfa;ETB|Ethiopian birr;EUR|euros|€;FJD|Fijian dollars|$;FKP|Falkland Islands pounds|£;GBP|British pounds|£;" +
  "GEL|Georgian lari|₾;GHS|Ghanaian cedis|GH₵;GIP|Gibraltar pounds|£;GMD|Gambian dalasis;GNF|Guinean francs;" +
  "GTQ|Guatemalan quetzales|Q;GYD|Guyanese dollars|$;HKD|Hong Kong dollars|HK$;HNL|Honduran lempiras|L;HTG|Haitian gourdes;" +
  "HUF|Hungarian forints|Ft;IDR|Indonesian rupiah|Rp;ILS|Israeli shekels|₪;INR|Indian rupees|₹;IQD|Iraqi dinars;IRR|Iranian rials;" +
  "ISK|Icelandic krónur|kr;JMD|Jamaican dollars|$;JOD|Jordanian dinars;JPY|Japanese yen|¥;KES|Kenyan shillings|KSh;KGS|Kyrgyz som;" +
  "KHR|Cambodian riel|៛;KMF|Comorian francs;KRW|South Korean won|₩;KWD|Kuwaiti dinars;KYD|Cayman Islands dollars|$;" +
  "KZT|Kazakh tenge|₸;LAK|Lao kip|₭;LBP|Lebanese pounds;LKR|Sri Lankan rupees|Rs;LRD|Liberian dollars|$;LSL|Lesotho maloti;" +
  "LYD|Libyan dinars;MAD|Moroccan dirhams;MDL|Moldovan lei;MGA|Malagasy ariary|Ar;MKD|Macedonian denars;MMK|Myanmar kyat;" +
  "MNT|Mongolian tögrög|₮;MOP|Macanese patacas;MRU|Mauritanian ouguiya;MUR|Mauritian rupees|Rs;MVR|Maldivian rufiyaa;" +
  "MWK|Malawian kwacha;MXN|Mexican pesos|$;MYR|Malaysian ringgit|RM;MZN|Mozambican meticais;NAD|Namibian dollars|$;" +
  "NGN|Nigerian naira|₦;NIO|Nicaraguan córdobas|C$;NOK|Norwegian kroner|kr;NPR|Nepalese rupees|Rs;NZD|New Zealand dollars|$;" +
  "OMR|Omani rials;PAB|Panamanian balboas;PEN|Peruvian soles|S/;PGK|Papua New Guinean kina;PHP|Philippine pesos|₱;" +
  "PKR|Pakistani rupees|Rs;PLN|Polish zlotys|zł;PYG|Paraguayan guaranies|₲;QAR|Qatari riyals;RON|Romanian lei|lei;" +
  "RSD|Serbian dinars;RUB|Russian roubles|₽;RWF|Rwandan francs;SAR|Saudi riyals;SBD|Solomon Islands dollars|$;" +
  "SCR|Seychellois rupees;SDG|Sudanese pounds;SEK|Swedish kronor|kr;SGD|Singapore dollars|$;SHP|St Helena pounds|£;" +
  "SLE|Sierra Leonean leones;SOS|Somali shillings;SRD|Surinamese dollars|$;SSP|South Sudanese pounds;STN|São Tomé dobras;" +
  "SYP|Syrian pounds;SZL|Swazi emalangeni;THB|Thai baht|฿;TJS|Tajikistani somoni;TMT|Turkmen manats;TND|Tunisian dinars;" +
  "TOP|Tongan paʻanga;TRY|Turkish lira|₺;TTD|Trinidad and Tobago dollars|$;TWD|New Taiwan dollars|NT$;TZS|Tanzanian shillings|TSh;" +
  "UAH|Ukrainian hryvnias|₴;UGX|Ugandan shillings|USh;USD|US dollars|$;UYU|Uruguayan pesos|$;UZS|Uzbek som;" +
  "VES|Venezuelan bolívars|Bs;VND|Vietnamese dong|₫;VUV|Vanuatu vatu;WST|Samoan tala;XAF|Central African francs|FCFA;" +
  "XCD|East Caribbean dollars|$;XOF|West African francs|CFA;XPF|Pacific francs;YER|Yemeni rials;ZAR|South African rand|R;" +
  "ZMW|Zambian kwacha|K;ZWG|Zimbabwe gold";

/** Which countries (ISO 3166) use a currency. */
const USED_IN =
  "AED AE;AFN AF;ALL AL;AMD AM;AOA AO;ARS AR;AUD AU KI NR TV;AWG AW;AZN AZ;BAM BA;BBD BB;BDT BD;BHD BH;BIF BI;BMD BM;BND BN;BOB BO;" +
  "BRL BR;BSD BS;BTN BT;BWP BW;BYN BY;BZD BZ;CAD CA;CDF CD;CHF CH LI;CLP CL;CNY CN;COP CO;CRC CR;CUP CU;CVE CV;CZK CZ;DJF DJ;" +
  "DKK DK FO GL;DOP DO;DZD DZ;EGP EG;ERN ER;ETB ET;" +
  "EUR AD AT AX BE BG BL CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM TF VA XK YT;FJD FJ;FKP FK;" +
  "GBP GB GG IM JE;GEL GE;GHS GH;GIP GI;GMD GM;GNF GN;GTQ GT;GYD GY;HKD HK;HNL HN;HTG HT;HUF HU;IDR ID;ILS IL PS;INR IN;IQD IQ;" +
  "IRR IR;ISK IS;JMD JM;JOD JO;JPY JP;KES KE;KGS KG;KHR KH;KMF KM;KRW KR;KWD KW;KYD KY;KZT KZ;LAK LA;LBP LB;LKR LK;LRD LR;LSL LS;" +
  "LYD LY;MAD MA EH;MDL MD;MGA MG;MKD MK;MMK MM;MNT MN;MOP MO;MRU MR;MUR MU;MVR MV;MWK MW;MXN MX;MYR MY;MZN MZ;NAD NA;NGN NG;NIO NI;" +
  "NOK NO SJ;NPR NP;NZD NZ CK NU PN TK;OMR OM;PAB PA;PEN PE;PGK PG;PHP PH;PKR PK;PLN PL;PYG PY;QAR QA;RON RO;RSD RS;RUB RU;RWF RW;" +
  "SAR SA;SBD SB;SCR SC;SDG SD;SEK SE;SGD SG;SHP SH;SLE SL;SOS SO;SRD SR;SSP SS;STN ST;SYP SY;SZL SZ;THB TH;TJS TJ;TMT TM;TND TN;" +
  "TOP TO;TRY TR;TTD TT;TWD TW;TZS TZ;UAH UA;UGX UG;USD US AS BQ EC FM GU IO MH MP PR PW SV TC TL UM VG VI;UYU UY;UZS UZ;VES VE;" +
  "VND VN;VUV VU;WST WS;XAF CF CG CM GA GQ TD;XCD AG AI DM GD KN LC MS VC;XOF BF BJ CI GW ML NE SN TG;XPF NC PF WF;YER YE;ZAR ZA;" +
  "ZMW ZM;ZWG ZW";

/** The country a common time zone belongs to. The zones of the United States are left out: see `guessCurrency`. */
const ZONES =
  "Asia/Kolkata IN|Asia/Calcutta IN|Asia/Dubai AE|Asia/Karachi PK|Asia/Dhaka BD|Asia/Kathmandu NP|Asia/Katmandu NP|Asia/Colombo LK|" +
  "Asia/Singapore SG|Asia/Kuala_Lumpur MY|Asia/Jakarta ID|Asia/Makassar ID|Asia/Jayapura ID|Asia/Manila PH|Asia/Bangkok TH|" +
  "Asia/Ho_Chi_Minh VN|Asia/Saigon VN|Asia/Hong_Kong HK|Asia/Shanghai CN|Asia/Taipei TW|Asia/Seoul KR|Asia/Tokyo JP|Asia/Riyadh SA|" +
  "Asia/Qatar QA|Asia/Kuwait KW|Asia/Bahrain BH|Asia/Muscat OM|Asia/Amman JO|Asia/Beirut LB|Asia/Baghdad IQ|Asia/Tehran IR|" +
  "Asia/Jerusalem IL|Asia/Tashkent UZ|Asia/Almaty KZ|Asia/Tbilisi GE|Asia/Yerevan AM|Asia/Baku AZ|Asia/Yangon MM|Asia/Phnom_Penh KH|" +
  "Africa/Cairo EG|Africa/Lagos NG|Africa/Nairobi KE|Africa/Johannesburg ZA|Africa/Accra GH|Africa/Casablanca MA|Africa/Tunis TN|" +
  "Africa/Algiers DZ|Africa/Addis_Ababa ET|Africa/Kampala UG|Africa/Dar_es_Salaam TZ|Africa/Lusaka ZM|Africa/Harare ZW|" +
  "Africa/Abidjan CI|Africa/Dakar SN|Africa/Douala CM|Europe/London GB|Europe/Dublin IE|Europe/Paris FR|Europe/Berlin DE|" +
  "Europe/Madrid ES|Atlantic/Canary ES|Europe/Rome IT|Europe/Amsterdam NL|Europe/Brussels BE|Europe/Luxembourg LU|Europe/Vienna AT|" +
  "Europe/Lisbon PT|Europe/Athens GR|Europe/Helsinki FI|Europe/Tallinn EE|Europe/Riga LV|Europe/Vilnius LT|Europe/Bratislava SK|" +
  "Europe/Ljubljana SI|Europe/Zagreb HR|Europe/Malta MT|Asia/Nicosia CY|Europe/Sofia BG|Europe/Zurich CH|Europe/Oslo NO|" +
  "Europe/Stockholm SE|Europe/Copenhagen DK|Atlantic/Reykjavik IS|Europe/Warsaw PL|Europe/Prague CZ|Europe/Budapest HU|" +
  "Europe/Bucharest RO|Europe/Belgrade RS|Europe/Kiev UA|Europe/Kyiv UA|Europe/Istanbul TR|Europe/Moscow RU|America/Toronto CA|" +
  "America/Vancouver CA|America/Montreal CA|America/Edmonton CA|America/Winnipeg CA|America/Halifax CA|America/St_Johns CA|" +
  "America/Mexico_City MX|America/Monterrey MX|America/Tijuana MX|America/Sao_Paulo BR|America/Bahia BR|America/Fortaleza BR|" +
  "America/Manaus BR|America/Argentina/Buenos_Aires AR|America/Buenos_Aires AR|America/Santiago CL|America/Bogota CO|" +
  "America/Lima PE|America/Montevideo UY|America/Asuncion PY|America/La_Paz BO|America/Guatemala GT|America/Costa_Rica CR|" +
  "America/Santo_Domingo DO|America/Jamaica JM|Australia/Sydney AU|Australia/Melbourne AU|Australia/Brisbane AU|Australia/Perth AU|" +
  "Australia/Adelaide AU|Australia/Hobart AU|Australia/Darwin AU|Pacific/Auckland NZ";

export const CURRENCIES: readonly Currency[] = TABLE.split(";").map((row) => {
  const [code = "", name = "", symbol = code] = row.split("|");
  return { code, name, symbol, digits: NO_PART.has(code) ? 0 : THOUSAND_PARTS.has(code) ? 3 : 2 };
});

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));
const US_DOLLAR: Currency = { code: "USD", name: "US dollars", symbol: "$", digits: 2 };

export const isCurrency = (code: unknown): code is string => typeof code === "string" && BY_CODE.has(code);
export const currencyOf = (code: string): Currency => BY_CODE.get(code) ?? US_DOLLAR;

export const currencyIn = (country: string | undefined): string | undefined =>
  country ? USED_IN.split(";").find((row) => row.slice(4).split(" ").includes(country))?.slice(0, 3) : undefined;

/**
 * The country the person is most likely in. The country in their language setting ("de-AT") says it, with one exception: computers
 * everywhere are left at American or British English, so with those the time zone wins when it is plainly another country's.
 */
export function guessCountry(locales: readonly string[], timeZone: string | undefined): string | undefined {
  const country = locales.map((l) => /[-_]([A-Z]{2})(?![A-Za-z0-9])/.exec(l)?.[1]).find((c) => c !== undefined);
  const zoneCountry = timeZone ? ZONES.split("|").find((row) => row.startsWith(`${timeZone} `))?.slice(-2) : undefined;
  return country === undefined || country === "US" || country === "GB" ? zoneCountry ?? country : country;
}

/** The currency to start with, from where the person most likely is. */
export const guessCurrency = (locales: readonly string[], timeZone: string | undefined): string => currencyIn(guessCountry(locales, timeZone)) ?? US_DOLLAR.code;

/** Every country in the table, by its ISO 3166 code. */
export const countries = (): string[] => USED_IN.split(";").flatMap((row) => row.slice(4).split(" "));

/** How many times more than in dollars or euros a small everyday thing costs, about: 4 dollars and 200 rupees are both a coffee. */
const TIMES: Record<string, number> = { INR: 50, PKR: 100, BDT: 50, LKR: 100, NPR: 50, JPY: 100, PHP: 40, RUB: 50, KES: 50, NGN: 500, HUF: 300, KRW: 1000, IDR: 10_000, VND: 20_000 };
/** Whether hardly anything is paid with so few units that a count could be taken for a price: "2 coffees 340". */
export const isSmallUnit = (code: string): boolean => Object.hasOwn(TIMES, code);
const TENFOLD = "SEK NOK DKK CZK MXN ZAR CNY HKD TWD THB TRY EGP UAH".split(" ");
export const timesUsual = (code: string): number => TIMES[code] ?? (TENFOLD.includes(code) ? 10 : 1);
