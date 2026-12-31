// Mini worker `Intl`: QuickJS ships without the Intl object, so the worker environment provides this
// English-only one. It is its own module, compiled once and evaluated in a worker context only when the
// worker first touches `Intl` or one of the methods below (see the prelude and INTL in lib.rs): most calls never
// do, and then it costs nothing. The prelude hands it the two private time-zone bridges and puts what it
// returns behind the `Intl` global and the five prototype methods.
//
// What it covers (and nothing more; see docs/CONTRACT.md "Worker globals"):
//   Intl.DateTimeFormat  en-US / en-GB / en-IN, any IANA `timeZone` (bundled tz database), year/month/day/weekday/
//                        hour/minute/second, hour12 / hourCycle, timeZoneName "short" | "shortOffset",
//                        format, formatToParts, resolvedOptions, supportedLocalesOf
//   Intl.NumberFormat    decimal / percent / currency (symbol, narrowSymbol, code), grouping (3 then 2 digits in en-IN),
//                        min/max fraction and min integer digits
//   Intl.Collator        numeric, sensitivity, caseFirst; ICU-root-like ordering for Latin text
//   Date#toLocale{,Date,Time}String, Number#toLocaleString, String#localeCompare route through the above.
// Anything else a caller asks for (dateStyle, era, long zone names, compact notation, ...) throws a
// RangeError naming the option: never a silently different answer. Intl.Segmenter, PluralRules,
// RelativeTimeFormat and ListFormat are deliberately absent so feature detection stays honest.
// Any locale other than en-US / en-GB / en-IN / en formats as en-US and resolvedOptions().locale says "en-US". Where no locale is
// named, a date still goes in the order of the person's country (see `dayFirst`).
export default function installIntl(tzBridge, tzDefaultBridge) {
  // The prototype methods, by "Owner.name": the prelude's own functions on the prototypes call these.
  const routes = {};
  const route = (owner, name, fn) => {
    routes[`${owner}.${name}`] = fn;
  };

  const hide = (target, name, value) =>
    Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  const unsupported = (what) => new RangeError(`${what} is not supported by the Mini worker Intl (English only; see docs/CONTRACT.md)`);

  // ---- locales ---------------------------------------------------------------------------------
  const FORMATTED = ["en-US", "en-GB", "en-IN", "en"];

  function canonTag(tag) {
    if (typeof tag !== "string" && (typeof tag !== "object" || tag === null)) throw new TypeError("Incorrect locale information provided");
    const s = String(tag);
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(s) && !/^[A-Za-z]{5,8}(-[A-Za-z0-9]{1,8})*$/.test(s)) {
      throw new RangeError("Incorrect locale information provided");
    }
    const out = [];
    const parts = s.split("-");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (i > 0 && p.length === 1) break; // extension / private-use singletons end the language tag
      if (i === 0) out.push(p.toLowerCase());
      else if (p.length === 4 && /^[A-Za-z]+$/.test(p)) out.push(p[0].toUpperCase() + p.slice(1).toLowerCase());
      else if (p.length === 2 || /^\d{3}$/.test(p)) out.push(p.toUpperCase());
      else out.push(p.toLowerCase());
    }
    return out.join("-");
  }
  function requested(locales) {
    if (locales === undefined) return [];
    if (locales === null) throw new TypeError("Incorrect locale information provided");
    if (typeof locales === "string") return [canonTag(locales)];
    return Array.from(locales, canonTag);
  }
  function resolveLocale(locales) {
    for (const t of requested(locales)) if (FORMATTED.includes(t)) return t;
    return "en-US";
  }
  const supportedLocalesOf = (locales) => requested(locales).filter((t) => FORMATTED.includes(t));
  const isGB = (locale) => locale === "en-GB";
  const isIN = (locale) => locale === "en-IN"; // dates as en-GB, a 12-hour clock, numbers as 1,23,456

  // Where a worker names no locale, a date is written in the order used where the person is, as a page's is ("25 Dec 2026", not
  // "Dec 25, 2026"). The host tells a worker the country at each call (`miniCountry`, see the prelude), so it is asked as the date is
  // written: a module makes its formatters before the call begins. Only the order follows. Clock times stay as they are, and so does
  // everything where no country is chosen. The list is MONTH_FIRST of sdk/js/src/days.ts, and sayDate.test.ts there holds the two alike.
  const MONTH_FIRST = "AF AS AX BI BQ BT CA CF CN GL GU HT IR JP KG KR LK MH MN MP NE NP PA PH PR PY SO TW UM US VI".split(" ");
  const dayFirst = () => typeof globalThis.miniCountry === "string" && !MONTH_FIRST.includes(globalThis.miniCountry);

  // ---- time zones ------------------------------------------------------------------------------
  let hostZoneName;
  const defaultZoneName = () => (hostZoneName ??= String(tzDefaultBridge()));

  function checkZone(zone) {
    const r = tzBridge(zone, 0);
    if (r == null) throw new RangeError(`Invalid time zone specified: ${zone}`);
    return r.split("\t")[2];
  }
  // Offset (seconds east of UTC) and abbreviation of `zone` (undefined: the host's own zone) at `ms`.
  function zoneAt(zone, ms) {
    if (zone === undefined) return { offset: -new Date(ms).getTimezoneOffset() * 60, abbr: undefined };
    const r = tzBridge(zone, ms);
    if (r == null) throw new RangeError(`Invalid time zone specified: ${zone}`);
    const p = r.split("\t");
    return { offset: Number(p[0]), abbr: p[1] };
  }

  const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
  function civil(ms, offset) {
    const local = ms + offset * 1000;
    const days = Math.floor(local / 86400000);
    const rem = local - days * 86400000;
    const z = days + 719468;
    const era = Math.floor(z / 146097);
    const doe = z - era * 146097;
    const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
    const mp = Math.floor((5 * doy + 2) / 153);
    const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
    const month = mp < 10 ? mp + 3 : mp - 9;
    return {
      year: yoe + era * 400 + (month <= 2 ? 1 : 0),
      month,
      day,
      hour: Math.floor(rem / 3600000),
      minute: Math.floor((rem % 3600000) / 60000),
      second: Math.floor((rem % 60000) / 1000),
      weekday: (((days + 4) % 7) + 7) % 7,
    };
  }

  // ---- Intl.DateTimeFormat ---------------------------------------------------------------------
  const WEEKDAY = { long: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], short: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
  const MONTH = {
    long: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  };
  // V8 (and so Node, where the apps are tested) keeps U+202F in formatToParts but a plain space in format().
  const NNBSP = String.fromCharCode(0x202f);
  const ENUMS = {
    weekday: ["narrow", "short", "long"],
    year: ["2-digit", "numeric"],
    month: ["2-digit", "numeric", "narrow", "short", "long"],
    day: ["2-digit", "numeric"],
    hour: ["2-digit", "numeric"],
    minute: ["2-digit", "numeric"],
    second: ["2-digit", "numeric"],
    timeZoneName: ["short", "long", "shortOffset", "longOffset", "shortGeneric", "longGeneric"],
  };
  const SUPPORTED_VALUES = { weekday: ["short", "long"], month: ["2-digit", "numeric", "short", "long"], timeZoneName: ["short", "shortOffset"] };
  const FIELDS = ["weekday", "year", "month", "day", "hour", "minute", "second", "timeZoneName"];

  function readOptions(options) {
    if (options === undefined) return {};
    if (options === null) throw new TypeError("Cannot convert undefined or null to object");
    return Object(options);
  }

  // `required` / `defaults` follow ToDateTimeOptions: which field groups must be present, and what to add when none is.
  function dateTimeSlots(locales, options, required, defaults) {
    const o = readOptions(options);
    const locale = resolveLocale(locales);
    for (const k of ["dateStyle", "timeStyle", "era", "dayPeriod", "fractionalSecondDigits"]) {
      if (o[k] !== undefined) throw unsupported(`The option ${k}`);
    }
    if (o.calendar !== undefined && String(o.calendar) !== "gregory") throw unsupported(`The calendar ${o.calendar}`);
    if (o.numberingSystem !== undefined && String(o.numberingSystem) !== "latn") throw unsupported(`The numbering system ${o.numberingSystem}`);
    const hour12 = o.hour12 === undefined ? undefined : Boolean(o.hour12);
    let hourCycle = o.hourCycle;
    if (hourCycle !== undefined) {
      hourCycle = String(hourCycle);
      if (!["h11", "h12", "h23", "h24"].includes(hourCycle)) throw new RangeError(`Value ${hourCycle} out of range for Intl.DateTimeFormat options property hourCycle`);
    }
    let timeZone = o.timeZone;
    if (timeZone !== undefined) timeZone = checkZone(String(timeZone));
    const fields = {};
    for (const k of FIELDS) {
      let v = o[k];
      if (v === undefined) continue;
      v = String(v);
      if (!ENUMS[k].includes(v)) throw new RangeError(`Value ${v} out of range for Intl.DateTimeFormat options property ${k}`);
      if (SUPPORTED_VALUES[k] && !SUPPORTED_VALUES[k].includes(v)) throw unsupported(`The ${k} value "${v}"`);
      fields[k] = v;
    }
    let need = true;
    if (required === "date" || required === "any") for (const k of ["weekday", "year", "month", "day"]) if (fields[k] !== undefined) need = false;
    if (required === "time" || required === "any") for (const k of ["hour", "minute", "second"]) if (fields[k] !== undefined) need = false;
    if (need && (defaults === "date" || defaults === "all")) for (const k of ["year", "month", "day"]) fields[k] = "numeric";
    if (need && (defaults === "time" || defaults === "all")) for (const k of ["hour", "minute", "second"]) fields[k] = "numeric";
    let hc;
    if (fields.hour !== undefined) {
      const dflt = isGB(locale) ? "h23" : "h12";
      if (hour12 !== undefined) hc = hour12 ? "h12" : "h23";
      else hc = hourCycle ?? dflt;
    }
    return { locale, unnamed: requested(locales).length === 0, timeZone, fields, hc, hour12: hc === undefined ? undefined : hc === "h12" || hc === "h11" };
  }

  const US_ZONE = /^(America\/|US\/|Canada\/|Pacific\/Honolulu$|Pacific\/Johnston$|EST|MST|HST|PST8PDT|CST6CDT|MST7MDT|EST5EDT)/;
  function zoneLabel(slots, abbr, offset, style) {
    if (abbr === "UTC" && style === "short") return "UTC";
    if (style === "short") {
      if (isIN(slots.locale)) {
        if (abbr === "IST" && /^Asia\/(Kolkata|Calcutta)$/.test(slots.zoneName)) return abbr;
        if (abbr === "GMT") return abbr;
      } else if (isGB(slots.locale)) {
        if (/^(GMT|BST|IST|CET|CEST|EET|EEST|WET|WEST)$/.test(abbr) && /^(Europe\/|GMT$|Africa\/Abidjan$)/.test(slots.zoneName)) return abbr;
      } else if (/^(E|C|M|P)[SD]T$|^AK[SD]T$|^H[SD]T$|^GMT$/.test(abbr) && (abbr === "GMT" || US_ZONE.test(slots.zoneName))) return abbr;
    }
    if (offset === 0) return style === "shortOffset" ? "GMT+0" : "GMT";
    const a = Math.abs(offset);
    const h = Math.floor(a / 3600);
    const m = Math.floor((a % 3600) / 60);
    return `GMT${offset < 0 ? "-" : "+"}${h}${m ? `:${pad2(m)}` : ""}`;
  }

  function partsFor(slots, ms) {
    const zone = zoneAt(slots.timeZone, ms);
    const c = civil(ms, zone.offset);
    const f = slots.fields;
    const gbClock = isGB(slots.locale), india = isIN(slots.locale), gb = slots.unnamed ? dayFirst() : gbClock || india;
    const out = [];
    const lit = (value) => out.push({ type: "literal", value });
    const put = (type, value) => out.push({ type, value });
    const sep = (list, between) => list.forEach((fn, i) => { if (i) lit(between); fn(); });

    const yearFn = () => put("year", f.year === "2-digit" ? pad2(((c.year % 100) + 100) % 100) : String(c.year));
    const dayFn = (padIt) => put("day", f.day === "2-digit" || padIt ? pad2(c.day) : String(c.day));
    const weekdayFn = () => put("weekday", WEEKDAY[f.weekday][c.weekday]);
    const textual = f.month === "short" || f.month === "long";
    const hasDate = f.weekday || f.year || f.month || f.day;

    if (hasDate) {
      if (textual) {
        const monthFn = () => put("month", gb && f.month === "short" && c.month === 9 ? "Sept" : MONTH[f.month][c.month - 1]);
        if (f.weekday) { weekdayFn(); lit(gb && !india ? " " : ", "); }
        if (gb) {
          const seq = [];
          if (f.day) seq.push(() => dayFn(false));
          seq.push(monthFn);
          if (f.year) seq.push(yearFn);
          sep(seq, " ");
        } else {
          monthFn();
          if (f.day) { lit(" "); dayFn(false); }
          if (f.year) { lit(f.day ? ", " : " "); yearFn(); }
        }
      } else if (f.weekday && !f.month && !f.year && !f.day) {
        weekdayFn();
      } else if (f.weekday && f.day && !f.month && !f.year) {
        if (india) { weekdayFn(); lit(" "); dayFn(false); } else { dayFn(false); lit(" "); weekdayFn(); }
      } else {
        if (f.weekday) { weekdayFn(); lit(gb && !india ? " " : ", "); }
        const seq = [];
        // en-IN writes 3/9/2026, but 03/09 and 09/2026.
        const padGb = india ? f.month === "numeric" && f.day !== "2-digit" && !f.day !== !f.year : gb && f.month && f.day;
        const monthFn = () => put("month", f.month === "2-digit" || padGb ? pad2(c.month) : String(c.month));
        if (gb) {
          if (f.day) seq.push(() => dayFn(padGb));
          if (f.month) seq.push(monthFn);
        } else {
          if (f.month) seq.push(monthFn);
          if (f.day) seq.push(() => dayFn(false));
        }
        if (f.year) seq.push(yearFn);
        sep(seq, "/");
      }
    }

    const hasTime = f.hour || f.minute || f.second;
    if (hasTime) {
      if (hasDate) lit(f.month === "long" ? " at " : ", ");
      const seq = [];
      if (f.hour) {
        seq.push(() => {
          let h = c.hour;
          if (slots.hc === "h12") h = h % 12 === 0 ? 12 : h % 12;
          else if (slots.hc === "h11") h = h % 12;
          else if (slots.hc === "h24") h = h === 0 ? 24 : h;
          const twelve = slots.hc === "h12" || slots.hc === "h11";
          // ICU quirk (matches V8): en-GB writes "4:05" for { hour: "numeric", minute: "2-digit" } but "04:05" otherwise.
          const gbBare = gbClock && !twelve && f.hour === "numeric" && f.minute && !(f.minute === "numeric" && slots.hc === "h23");
          put("hour", f.hour === "2-digit" || (!twelve && !gbBare) ? pad2(h) : String(h));
        });
      }
      if (f.minute) seq.push(() => put("minute", f.hour || f.second ? pad2(c.minute) : String(c.minute)));
      if (f.second) seq.push(() => put("second", f.minute ? pad2(c.second) : String(c.second)));
      sep(seq, ":");
      if (f.hour && slots.hour12) {
        lit(NNBSP);
        put("dayPeriod", c.hour < 12 ? (gbClock || india ? "am" : "AM") : gbClock || india ? "pm" : "PM");
      }
    }

    if (f.timeZoneName) {
      lit(hasTime ? " " : ", ");
      const name = slots.timeZone ?? defaultZoneName();
      const labelInfo = slots.timeZone === undefined ? zoneAt(name, ms) : zone;
      put("timeZoneName", zoneLabel({ locale: slots.locale, zoneName: name }, labelInfo.abbr, zone.offset, f.timeZoneName));
    }
    return out;
  }

  const joinParts = (parts) => parts.map((p) => p.value).join("").replace(/\u202f/g, " ");

  function toTime(date) {
    const ms = date === undefined ? Date.now() : Number(date);
    if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new RangeError("Invalid time value");
    return Math.trunc(ms);
  }

  const dtfSlots = new WeakMap();
  function DateTimeFormat(locales, options) {
    if (!new.target) return new DateTimeFormat(locales, options);
    dtfSlots.set(this, dateTimeSlots(locales, options, "any", "date"));
  }
  const slotsOf = (self, map, what) => {
    const s = map.get(self);
    if (!s) throw new TypeError(`Method Intl.${what} called on incompatible receiver`);
    return s;
  };
  Object.defineProperties(DateTimeFormat.prototype, {
    format: {
      configurable: true,
      get() {
        const slots = slotsOf(this, dtfSlots, "DateTimeFormat.prototype.format");
        const bound = (date) => joinParts(partsFor(slots, toTime(date)));
        Object.defineProperty(this, "format", { value: bound, configurable: true, writable: true, enumerable: false });
        return bound;
      },
    },
    formatToParts: { configurable: true, writable: true, value(date) { return partsFor(slotsOf(this, dtfSlots, "DateTimeFormat.prototype.formatToParts"), toTime(date)); } },
    resolvedOptions: {
      configurable: true,
      writable: true,
      value() {
        const s = slotsOf(this, dtfSlots, "DateTimeFormat.prototype.resolvedOptions");
        const r = { locale: s.locale, calendar: "gregory", numberingSystem: "latn", timeZone: s.timeZone ?? defaultZoneName() };
        if (s.hc !== undefined) { r.hourCycle = s.hc; r.hour12 = s.hour12; }
        for (const k of FIELDS) if (s.fields[k] !== undefined) r[k] = s.fields[k];
        return r;
      },
    },
  });
  hide(DateTimeFormat, "supportedLocalesOf", supportedLocalesOf);
  Object.defineProperty(DateTimeFormat.prototype, Symbol.toStringTag, { value: "Intl.DateTimeFormat", configurable: true });

  const formatDate = (date, locales, options, required, defaults) => {
    const ms = Number(date);
    if (Number.isNaN(ms)) return "Invalid Date";
    return joinParts(partsFor(dateTimeSlots(locales, options, required, defaults), toTime(ms)));
  };
  // biome-ignore lint/suspicious/noShadowRestrictedNames: the function is named like the built-in it replaces, so its `name` reads "toLocaleString"
  route("Date", "toLocaleString", function toLocaleString(locales, options) { return formatDate(thisDate(this), locales, options, "any", "all"); });
  route("Date", "toLocaleDateString", function toLocaleDateString(locales, options) { return formatDate(thisDate(this), locales, options, "date", "date"); });
  route("Date", "toLocaleTimeString", function toLocaleTimeString(locales, options) { return formatDate(thisDate(this), locales, options, "time", "time"); });
  function thisDate(d) {
    if (!(d instanceof Date)) throw new TypeError("this is not a Date object.");
    return d;
  }

  // ---- Intl.NumberFormat -----------------------------------------------------------------------
  const CURRENCY = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CAD: "CA$", AUD: "A$", CNY: "CN¥" };
  // en-GB keeps the dollar and yen signs for other countries, en-IN the yen sign.
  const symbolIn = (locale, code) => (code === "USD" && isGB(locale) ? "US$" : code === "JPY" && (isGB(locale) || isIN(locale)) ? "JP¥" : CURRENCY[code]);
  // `currencyDisplay: "narrowSymbol"`: the short sign, also where it is shared by several currencies. One not listed has its code, as in ICU.
  const NARROW = {};
  const narrow = (sign, codes) => { for (const c of codes.split(" ")) NARROW[c] = sign; };
  narrow("$", "ARS AUD BBD BMD BND BSD BZD CAD CLP COP CUC CUP DOP FJD GYD HKD JMD KYD LRD MXN NAD NZD SBD SGD SRD TTD TWD USD UYU XCD");
  narrow("£", "FKP GBP GIP SHP SSP SYP");
  narrow("kr", "DKK ISK NOK SEK");
  narrow("Rs", "LKR MUR NPR PKR");
  narrow("¥", "CNY JPY");
  narrow("₩", "KPW KRW");
  for (const pair of "AFN ؋,AMD ֏,AOA Kz,AZN ₼,BAM KM,BDT ৳,BOB Bs,BRL R$,BWP P,CRC ₡,CZK Kč,EGP E£,EUR €,GEL ₾,GHS GH₵,GNF FG,GTQ Q,HNL L,HUF Ft,IDR Rp,ILS ₪,INR ₹,KHR ៛,KMF CF,KZT ₸,LAK ₭,LBP L£,MGA Ar,MMK K,MNT ₮,MYR RM,NGN ₦,NIO C$,PHP ₱,PLN zł,PYG ₲,RON lei,RUB ₽,RWF RF,THB ฿,TOP T$,TRY ₺,UAH ₴,VND ₫,XAF FCFA,XOF F\u202fCFA,XPF CFPF,ZAR R,ZMW ZK".split(",")) NARROW[pair.slice(0, 3)] = pair.slice(4);
  // Currencies with no smaller unit, and those with a thousandth (ISO 4217); the rest have two digits.
  const NO_CENTS = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" ");
  const THOUSANDTHS = "BHD JOD KWD LYD OMR TND".split(" ");
  const nfSlots = new WeakMap();

  function digitsOf(n) {
    // Shortest round-trip decimal digits of a finite non-negative number, as { int, frac } strings.
    let s = String(n);
    let exp = 0;
    const e = s.indexOf("e");
    if (e >= 0) { exp = Number(s.slice(e + 1)); s = s.slice(0, e); }
    let [i, f = ""] = s.split(".");
    if (exp > 0) { f = f.padEnd(exp, "0"); i += f.slice(0, exp); f = f.slice(exp); }
    else if (exp < 0) { i = i.padStart(-exp + 1, "0"); f = i.slice(i.length + exp) + f; i = i.slice(0, i.length + exp); }
    return { int: i.replace(/^0+(?=\d)/, ""), frac: f };
  }
  function roundDigits(d, maxFrac) {
    if (d.frac.length <= maxFrac) return d;
    const roundUp = d.frac.charCodeAt(maxFrac) >= 53;
    const all = (d.int + d.frac.slice(0, maxFrac)).split("").map(Number);
    if (roundUp) {
      let i = all.length - 1;
      for (; i >= 0; i--) { if (all[i] === 9) all[i] = 0; else { all[i]++; break; } }
      if (i < 0) all.unshift(1);
    }
    const s = all.join("");
    return { int: s.slice(0, s.length - maxFrac) || "0", frac: s.slice(s.length - maxFrac) };
  }

  function intOption(o, key, lo, hi, dflt) {
    const v = o[key];
    if (v === undefined) return dflt;
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new RangeError(`${key} value is out of range.`);
    return Math.floor(n);
  }
  function numberSlots(locales, options) {
    const o = readOptions(options);
    const locale = resolveLocale(locales);
    for (const k of ["notation", "signDisplay", "unit", "unitDisplay", "currencySign", "roundingMode", "roundingIncrement", "roundingPriority", "trailingZeroDisplay", "minimumSignificantDigits", "maximumSignificantDigits", "compactDisplay"]) {
      if (o[k] !== undefined && !(k === "notation" && o[k] === "standard") && !(k === "signDisplay" && o[k] === "auto") && !(k === "currencySign" && o[k] === "standard")) throw unsupported(`The option ${k}`);
    }
    if (o.numberingSystem !== undefined && String(o.numberingSystem) !== "latn") throw unsupported(`The numbering system ${o.numberingSystem}`);
    const style = o.style === undefined ? "decimal" : String(o.style);
    if (!["decimal", "percent", "currency"].includes(style)) {
      if (["unit"].includes(style)) throw unsupported(`The style ${style}`);
      throw new RangeError(`Value ${style} out of range for Intl.NumberFormat options property style`);
    }
    let currency;
    let curDigits = 2;
    if (style === "currency") {
      if (o.currency === undefined) throw new TypeError("Currency code is required with currency style.");
      currency = String(o.currency).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`Invalid currency code : ${o.currency}`);
      curDigits = NO_CENTS.includes(currency) ? 0 : THOUSANDTHS.includes(currency) ? 3 : 2;
    }
    const display = o.currencyDisplay === undefined ? "symbol" : String(o.currencyDisplay);
    if (!["symbol", "narrowSymbol", "code"].includes(display)) throw unsupported(`The currencyDisplay value "${display}"`);
    const dMin = style === "currency" ? curDigits : 0;
    const dMax = style === "currency" ? curDigits : style === "percent" ? 0 : 3;
    let minFrac = intOption(o, "minimumFractionDigits", 0, 100, undefined);
    let maxFrac = intOption(o, "maximumFractionDigits", 0, 100, undefined);
    if (minFrac === undefined && maxFrac === undefined) { minFrac = dMin; maxFrac = dMax; }
    else if (minFrac === undefined) minFrac = Math.min(dMin, maxFrac);
    else if (maxFrac === undefined) maxFrac = Math.max(dMax, minFrac);
    else if (minFrac > maxFrac) throw new RangeError("maximumFractionDigits value is out of range.");
    let grouping = o.useGrouping;
    grouping = grouping === undefined || grouping === "min2" || grouping === "auto" || grouping === "always" || grouping === true || grouping === "true";
    return { locale, style, currency, display, minFrac, maxFrac, minInt: intOption(o, "minimumIntegerDigits", 1, 21, 1), grouping };
  }

  function numberParts(s, value) {
    const out = [];
    const put = (type, v) => out.push({ type, value: v });
    const neg = typeof value === "bigint" ? value < 0n : value < 0 || Object.is(value, -0);
    const symbol = s.display === "narrowSymbol" ? NARROW[s.currency] : symbolIn(s.locale, s.currency);
    const cur = s.style === "currency" ? (s.display === "code" || !symbol ? s.currency : symbol) : undefined;
    if (neg) put("minusSign", "-");
    if (cur !== undefined) { put("currency", cur); if (/[A-Za-zč-ł]$/.test(cur) && !(typeof value === "number" && !Number.isFinite(value))) put("literal", String.fromCharCode(0xa0)); }
    if (typeof value === "number" && Number.isNaN(value)) put("nan", "NaN");
    else if (typeof value === "number" && !Number.isFinite(value)) put("infinity", "∞");
    else {
      let digits;
      if (typeof value === "bigint") digits = { int: String(neg ? -value : value), frac: "" };
      else digits = digitsOf(Math.abs(value));
      if (s.style === "percent") { // shift the decimal point, never multiply: 1.005 is 100.5%
        digits = { int: (digits.int + digits.frac.slice(0, 2).padEnd(2, "0")).replace(/^0+(?=\d)/, ""), frac: digits.frac.slice(2) };
      }
      digits = roundDigits(digits, s.maxFrac);
      let frac = digits.frac.replace(/0+$/, "");
      if (frac.length < s.minFrac) frac = frac.padEnd(s.minFrac, "0");
      const int = digits.int.padStart(s.minInt, "0");
      if (s.grouping && int.length > 3) {
        const step = isIN(s.locale) ? 2 : 3; // the last group has three digits either way
        const last = int.length - 3;
        const first = last % step || step;
        put("integer", int.slice(0, first));
        for (let i = first; i < last; i += step) { put("group", ","); put("integer", int.slice(i, i + step)); }
        put("group", ",");
        put("integer", int.slice(last));
      } else put("integer", int);
      if (frac) { put("decimal", "."); put("fraction", frac); }
    }
    if (s.style === "percent") put("percentSign", "%");
    return out;
  }

  function NumberFormat(locales, options) {
    if (!new.target) return new NumberFormat(locales, options);
    nfSlots.set(this, numberSlots(locales, options));
  }
  const numberArg = (v) => (typeof v === "bigint" ? v : Number(v));
  Object.defineProperties(NumberFormat.prototype, {
    format: {
      configurable: true,
      get() {
        const s = slotsOf(this, nfSlots, "NumberFormat.prototype.format");
        const bound = (v) => numberParts(s, numberArg(v)).map((p) => p.value).join("");
        Object.defineProperty(this, "format", { value: bound, configurable: true, writable: true, enumerable: false });
        return bound;
      },
    },
    formatToParts: { configurable: true, writable: true, value(v) { return numberParts(slotsOf(this, nfSlots, "NumberFormat.prototype.formatToParts"), numberArg(v)); } },
    resolvedOptions: {
      configurable: true,
      writable: true,
      value() {
        const s = slotsOf(this, nfSlots, "NumberFormat.prototype.resolvedOptions");
        const r = { locale: s.locale, numberingSystem: "latn", style: s.style };
        if (s.style === "currency") { r.currency = s.currency; r.currencyDisplay = s.display; r.currencySign = "standard"; }
        r.minimumIntegerDigits = s.minInt;
        r.minimumFractionDigits = s.minFrac;
        r.maximumFractionDigits = s.maxFrac;
        r.useGrouping = s.grouping ? "auto" : false;
        r.notation = "standard";
        r.signDisplay = "auto";
        return r;
      },
    },
  });
  hide(NumberFormat, "supportedLocalesOf", supportedLocalesOf);
  Object.defineProperty(NumberFormat.prototype, Symbol.toStringTag, { value: "Intl.NumberFormat", configurable: true });
  // biome-ignore lint/suspicious/noShadowRestrictedNames: the function is named like the built-in it replaces, so its `name` reads "toLocaleString"
  route("Number", "toLocaleString", function toLocaleString(locales, options) {
    if (typeof this !== "number" && !(this instanceof Number)) throw new TypeError("Number.prototype.toLocaleString requires that 'this' be a Number");
    return numberParts(numberSlots(locales, options), Number(this)).map((p) => p.value).join("");
  });

  // ---- Intl.Collator ---------------------------------------------------------------------------
  // Order of ICU's root collation for printable ASCII that is neither a letter nor a digit
  // (whitespace first, then these; digits and letters follow). Generated against ICU, see the tests.
  const PUNCT_ORDER = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
  const colSlots = new WeakMap();
  const RANK_DIGIT = 1000;
  const RANK_LETTER = 2000;
  const weightCache = new Map();

  function weights(str, numeric) {
    const key = (numeric ? "n" : "s") + str;
    let w = weightCache.get(key);
    if (w) return w;
    const p = [];
    const s = [];
    const t = [];
    // biome-ignore lint/suspicious/noControlCharactersInRegex: tests for any character outside ASCII (U+0000 to U+007F), which includes the control range
    const text = /[^\x00-\x7f]/.test(str) ? str.normalize("NFD") : str;
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      i += ch.length;
      if (cp >= 0x300 && cp <= 0x36f) { if (s.length) s[s.length - 1] = s[s.length - 1] * 1000 + (cp - 0x2ff); continue; }
      if (cp >= 48 && cp <= 57) {
        if (numeric) {
          let j = i;
          while (j < text.length && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
          p.push({ run: (text.slice(i - 1, j)).replace(/^0+(?=\d)/, "") });
          i = j;
        } else p.push(RANK_DIGIT + (cp - 48));
        s.push(0); t.push(0);
        continue;
      }
      const lower = ch.toLowerCase();
      const isUpper = lower !== ch && ch.toUpperCase() === ch;
      if ((cp >= 97 && cp <= 122) || (cp >= 65 && cp <= 90)) p.push(RANK_LETTER + lower.charCodeAt(0));
      else if (cp === 32 || (cp >= 9 && cp <= 13) || cp === 0xa0) p.push(1 + (cp === 32 ? 0 : cp) / 100000);
      else if (cp < 128) { const at = PUNCT_ORDER.indexOf(ch); p.push(at >= 0 ? 10 + at : 100 + cp / 1000); }
      else if (/\p{L}/u.test(ch)) p.push(RANK_LETTER + lower.codePointAt(0));
      else p.push(200 + cp / 2000000);
      s.push(0);
      t.push(isUpper ? 1 : 0);
    }
    w = { p, s, t };
    if (weightCache.size > 4096) weightCache.clear();
    weightCache.set(key, w);
    return w;
  }

  function compareRanks(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const x = a[i];
      const y = b[i];
      if (x === y) continue;
      const rx = typeof x === "object" ? RANK_DIGIT : x;
      const ry = typeof y === "object" ? RANK_DIGIT : y;
      if (rx !== ry) return rx < ry ? -1 : 1;
      const xs = typeof x === "object" ? x.run : "";
      const ys = typeof y === "object" ? y.run : "";
      if (xs.length !== ys.length) return xs.length < ys.length ? -1 : 1;
      if (xs !== ys) return xs < ys ? -1 : 1;
    }
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }
  function compareNums(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
  }
  function collate(slots, a, b) {
    a = String(a);
    b = String(b);
    const x = weights(a, slots.numeric);
    const y = weights(b, slots.numeric);
    let c = compareRanks(x.p, y.p);
    if (c !== 0 || slots.sensitivity === "base") return c;
    if (slots.sensitivity === "accent" || slots.sensitivity === "variant") {
      c = compareNums(x.s, y.s);
      if (c !== 0) return c;
    }
    if (slots.sensitivity === "case" || slots.sensitivity === "variant") {
      c = compareNums(x.t, y.t);
      if (c !== 0) return slots.caseFirst === "upper" ? -c : c;
    }
    return 0;
  }

  function collatorSlots(locales, options) {
    const o = readOptions(options);
    const locale = resolveLocale(locales);
    const usage = o.usage === undefined ? "sort" : String(o.usage);
    if (!["sort", "search"].includes(usage)) throw new RangeError(`Value ${usage} out of range for Intl.Collator options property usage`);
    const sensitivity = o.sensitivity === undefined ? "variant" : String(o.sensitivity);
    if (!["base", "accent", "case", "variant"].includes(sensitivity)) throw new RangeError(`Value ${sensitivity} out of range for Intl.Collator options property sensitivity`);
    const caseFirst = o.caseFirst === undefined ? "false" : String(o.caseFirst);
    if (!["upper", "lower", "false"].includes(caseFirst)) throw new RangeError(`Value ${caseFirst} out of range for Intl.Collator options property caseFirst`);
    if (o.ignorePunctuation !== undefined && o.ignorePunctuation) throw unsupported("The option ignorePunctuation");
    if (o.collation !== undefined && String(o.collation) !== "default") throw unsupported(`The collation ${o.collation}`);
    return { locale, usage, sensitivity, caseFirst, numeric: Boolean(o.numeric) };
  }

  function Collator(locales, options) {
    if (!new.target) return new Collator(locales, options);
    colSlots.set(this, collatorSlots(locales, options));
  }
  Object.defineProperties(Collator.prototype, {
    compare: {
      configurable: true,
      get() {
        const s = slotsOf(this, colSlots, "Collator.prototype.compare");
        const bound = (a, b) => collate(s, a, b);
        Object.defineProperty(this, "compare", { value: bound, configurable: true, writable: true, enumerable: false });
        return bound;
      },
    },
    resolvedOptions: {
      configurable: true,
      writable: true,
      value() {
        const s = slotsOf(this, colSlots, "Collator.prototype.resolvedOptions");
        return { locale: s.locale, usage: s.usage, sensitivity: s.sensitivity, ignorePunctuation: false, collation: "default", numeric: s.numeric, caseFirst: s.caseFirst };
      },
    },
  });
  hide(Collator, "supportedLocalesOf", supportedLocalesOf);
  Object.defineProperty(Collator.prototype, Symbol.toStringTag, { value: "Intl.Collator", configurable: true });

  const defaultCollator = collatorSlots(undefined, undefined);
  route("String", "localeCompare", function localeCompare(that, locales, options) {
    if (this === undefined || this === null) throw new TypeError("String.prototype.localeCompare called on null or undefined");
    const slots = locales === undefined && options === undefined ? defaultCollator : collatorSlots(locales, options);
    return collate(slots, String(this), String(that));
  });

  // ---- the Intl object -------------------------------------------------------------------------
  const IntlObject = {};
  hide(IntlObject, "DateTimeFormat", DateTimeFormat);
  hide(IntlObject, "NumberFormat", NumberFormat);
  hide(IntlObject, "Collator", Collator);
  hide(IntlObject, "getCanonicalLocales", (locales) => requested(locales));
  Object.defineProperty(IntlObject, Symbol.toStringTag, { value: "Intl", configurable: true });
  return { Intl: IntlObject, routes };
}
