import { describe, expect, it } from "vitest";
import { CURRENCIES, guessCurrency } from "@mini/types/currencies";
import { addDays, addMonths, dayInWords, dayOf, daysInMonth, dayTitle, isDay, isMonth, makeDay, monthName } from "../src/days";
import { readEntry, readMoney, takeDay } from "../src/entryText";
import { type Cash, decimalsToShow, fromDecimal, plainMoney, readDigits, toDecimal } from "../src/money";
import { roughly } from "../src/month";

const INR: Cash = { code: "INR", scale: 2 }, EUR: Cash = { code: "EUR", scale: 2 }, JPY: Cash = { code: "JPY", scale: 0 }, KWD: Cash = { code: "KWD", scale: 3 }, USD: Cash = { code: "USD", scale: 2 };
const TODAY = "2026-12-24";
const digits = (text: string, cash: Cash = EUR): number | string => { const r = readDigits(text, cash); return "minor" in r ? r.minor : r.problem; };
/** What the entry line understands, in one line: amount, words and day; or what it says. */
const line = (text: string, cash: Cash = EUR, today = TODAY): string => { const r = readEntry(text, cash, today); return r.ok ? `${toDecimal(r.minor, cash)}|${r.what}|${r.date}` : r.help; };

describe("days", () => {
  it("counts by calendar day through month ends, leap days and clock changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDays("2026-10-25", -1)).toBe("2026-10-24");
    expect([daysInMonth("2028-02"), daysInMonth("2026-02"), daysInMonth("2026-12")]).toEqual([29, 28, 31]);
    expect([addMonths("2026-01", -1), addMonths("2026-12", 1), addMonths("2026-12", -24)]).toEqual(["2025-12", "2027-01", "2024-12"]);
  });
  it("takes the day from the computer's clock, not from UTC", () => {
    expect(dayOf(new Date(2026, 11, 3, 0, 5))).toBe("2026-12-03");
    expect(dayOf(new Date(2026, 11, 3, 23, 55))).toBe("2026-12-03");
  });
  it("knows a real day and month", () => {
    expect([isDay("2026-02-29"), isDay("2028-02-29"), isDay("2026-13-01"), isDay("26-1-1"), isDay(5), isDay("1666-01-01")]).toEqual([false, true, false, false, false, false]);
    expect([isMonth("2026-12"), isMonth("2026-13"), isMonth("2026-1")]).toEqual([true, false, false]);
    expect(makeDay(2026, 4, 31)).toBeNull();
  });
  it("names days, with the year only when it is another one", () => {
    expect([TODAY, "2026-12-23", "2026-12-03", "2025-11-03"].map((d) => dayTitle(d, TODAY))).toEqual(["Today", "Yesterday", "Thursday 3 December", "Monday 3 November 2025"]);
    expect(dayInWords("2026-12-03", TODAY)).toBe("3 December");
    expect(monthName("2025-12", TODAY)).toBe("December 2025");
  });
});

describe("reading an amount", () => {
  it.each([
    ["12", 1200], ["12.5", 1250], ["12.50", 1250], ["12,50", 1250], [".5", 50], ["0.05", 5], ["007", 700],
    ["1,234.50", 123450], ["1.234,50", 123450], ["1'234.50", 123450], ["1’234,50", 123450], ["1,23,456.78", 12345678], ["1.234.567", 123456700], ["12,345,678", 1234567800],
  ])("%s", (text, minor) => expect(digits(text)).toBe(minor));

  it("reads one separator before three digits as thousands, because no such currency writes three decimals", () => {
    expect([digits("1.234"), digits("1,234"), digits("120,000")]).toEqual([123400, 123400, 12000000]);
    expect([digits("1.234", JPY), digits("1,234", JPY)]).toEqual([1234, 1234]);
  });
  it("reads a point as decimals and a comma as thousands in a currency with three decimals", () => {
    expect([digits("1.234", KWD), digits("1,234", KWD), digits("1,234.567", KWD), digits("0.250", KWD), digits("1.5", KWD)]).toEqual([1234, 1234000, 1234567, 250, 1500]);
  });
  it("does not read what could be two things", () => {
    for (const t of ["1,2,3", "12,34,56", "1234,567", "1.2.3", "1,234.5,6", "12.", "", "1''2", "1.234'5"]) expect(digits(t), t).toBe("unclear");
    expect([digits("0.234"), digits("12.345,678"), digits("1.5", JPY), digits("12.3456")]).toEqual(["decimals", "decimals", "decimals", "decimals"]);
    expect([digits("0"), digits("0.00"), digits("10000000000"), digits("9999999999.99")]).toEqual(["zero", "zero", "big", 999999999999]);
  });
  it("keeps every amount a safe whole number, both ways", () => {
    for (const cash of [EUR, JPY, KWD]) for (const n of [1, 7, 99, 1234567, 9999999999]) expect(fromDecimal(toDecimal(n, cash), cash)).toBe(n);
    expect(fromDecimal(0.1 + 0.2, EUR)).toBe(30);
    expect([fromDecimal(0.125, EUR), fromDecimal(1.5, JPY), fromDecimal(Number.NaN, EUR), fromDecimal(1e12, EUR)]).toEqual([null, null, null, null]);
    expect(fromDecimal(12.5, { code: "INR", scale: 3 })).toBe(12500);
  });
});

describe("writing an amount without Intl", () => {
  it("groups, and leaves out decimals only for whole amounts in words", () => {
    expect([plainMoney(120000, USD), plainMoney(123450, USD), plainMoney(-500, USD), plainMoney(5, USD)]).toEqual(["$1,200", "$1,234.50", "-$5", "$0.05"]);
    expect(plainMoney(1200, USD, decimalsToShow(1200, USD))).toBe("$12.00");
    expect(plainMoney(123456750, INR)).toBe("₹12,34,567.50");
    expect([plainMoney(1200, JPY), plainMoney(12500, KWD), plainMoney(1000, { code: "SEK", scale: 2 })]).toEqual(["¥1,200", "KWD 12.500", "kr 10"]);
  });
  it("shows all decimals that are kept when the currency has fewer", () => {
    expect([plainMoney(12050, { code: "JPY", scale: 2 }), plainMoney(12000, { code: "JPY", scale: 2 }), plainMoney(1255, { code: "USD", scale: 3 })]).toEqual(["¥120.50", "¥120", "$1.255"]);
  });
  it("rounds an amount for “about”", () => {
    expect([30909, 1234, 999, 1234567].map((n) => roughly(n, USD))).toEqual([31000, 1200, 999, 1230000]);
  });
});

describe("the entry line", () => {
  it.each([
    ["12.50 lunch", "12.5|lunch|2026-12-24"],
    ["lunch 12.50", "12.5|lunch|2026-12-24"],
    ["12", "12||2026-12-24"],
    ["€12.50 lunch", "12.5|lunch|2026-12-24"],
    ["12,50 € lunch with Ana", "12.5|lunch with Ana|2026-12-24"],
    ["lunch EUR 12", "12|lunch|2026-12-24"],
    ["1.234,50 rent", "1234.5|rent|2026-12-24"],
    ["  40   bus   pass ", "40|bus pass|2026-12-24"],
    ["15 for flowers", "15|flowers|2026-12-24"],
    ["12, lunch", "12|lunch|2026-12-24"],
    ["12.50: lunch", "12.5|lunch|2026-12-24"],
    ["2 coffees 8.40", "8.4|2 coffees|2026-12-24"],
    ["12 bus 42", "12|bus 42|2026-12-24"],
    ["3.20 7up", "3.2|7up|2026-12-24"],
    ["vitamin B12 9.90", "9.9|vitamin B12|2026-12-24"],
    ["5 try the new cafe", "5|try the new cafe|2026-12-24"],
  ])("%s", (text, understood) => expect(line(text)).toBe(understood));

  it("knows how rupees are written", () => {
    for (const t of ["₹120 auto", "120 auto", "Rs 120 auto", "Rs.120 auto", "rs. 120 auto", "120rs auto", "120/- auto", "auto ₹120", "INR 120 auto", "₹ 120 auto"]) expect(line(t, INR), t).toBe("120|auto|2026-12-24");
    expect(line("1,23,456 deposit", INR)).toBe("123456|deposit|2026-12-24");
    expect(line("Rs 1,200.50 Bigbasket", INR)).toBe("1200.5|Bigbasket|2026-12-24");
    expect(line("120 rsvp gift", INR)).toBe("120|rsvp gift|2026-12-24");
  });
  it("takes a small count in front for what was bought, where hardly anything costs so little", () => {
    expect(line("2 coffees 340", INR)).toBe("340|2 coffees|2026-12-24");
    expect(line("3 samosas 60 yesterday", INR)).toBe("60|3 samosas|2026-12-23");
    expect(line("2 ramen 1800", JPY)).toBe("1800|2 ramen|2026-12-24");
    expect(line("12 bus 42", INR)).toBe("12|bus 42|2026-12-24");
    expect(line("₹5 parking 42", INR)).toBe("5|parking 42|2026-12-24");
    expect(line("2.50 bus 42", INR)).toBe("2.5|bus 42|2026-12-24");
    expect(line("2 coffees 340", USD)).toBe("2|coffees 340|2026-12-24");
  });
  it("takes the price for the amount in a currency with three decimals, and in every one with none", () => {
    expect([line("2 coffees 1.250", KWD), line("3 tea 0.750", KWD), line("2 coffees 8.40", KWD), line("1.250 7up", KWD)]).toEqual(["1.25|2 coffees|2026-12-24", "0.75|3 tea|2026-12-24", "8.4|2 coffees|2026-12-24", "1.25|7up|2026-12-24"]);
    expect([line("2 coffees 3400", { code: "CLP", scale: 0 }), line("2 kg rice 3.400", { code: "CLP", scale: 0 })]).toEqual(["3400|2 coffees|2026-12-24", "3400|2 kg rice|2026-12-24"]);
    // In euros 1.250 is a thousand and more, so it is not taken for what two coffees cost.
    expect(line("2 coffees 1.250")).toBe("2|coffees 1.250|2026-12-24");
  });
  it("never takes the number of a day it does not use for the amount", () => {
    expect(line("lunch 120 dec 30", INR)).toBe("120|lunch dec 30|2026-12-24");
    expect(line("parking 40 until dec 3")).toBe("40|parking until dec 3|2026-12-24");
    expect(line("parking 40 until 3 dec 2026")).toBe("40|parking until 3 dec 2026|2026-12-24");
    expect(line("lunch 120 3 dec 25", INR)).toBe("120|lunch 3 dec 25|2026-12-24");
    expect(line("dinner 1200 feb 30", JPY)).toBe("1200|dinner feb 30|2026-12-24");
    // "40" is no day, and "jan 2025" is a month: neither takes the amount before it.
    expect([line("lunch 40 feb 29"), line("lunch 20 dec 30"), line("rent 900 30 dec"), line("pass 40 jan 2025"), line("pass 12 jan 2025")])
      .toEqual(["40|lunch feb 29|2026-12-24", "20|lunch dec 30|2026-12-24", "900|rent 30 dec|2026-12-24", "40|pass jan 2025|2026-12-24", "12|pass jan 2025|2026-12-24"]);
    // With no other number, or with its currency beside it, it is the amount.
    expect([line("coffee dec 30"), line("2 coffees dec €30")]).toEqual(["30|coffee dec|2026-12-24", "30|2 coffees dec|2026-12-24"]);
  });
  it("takes neither a time nor a day in front for the amount", () => {
    expect(line("3 pm lunch 40")).toBe("40|3 pm lunch|2026-12-24");
    expect(line("3 dec coffee 4")).toBe("Put the day at the end, like 12.50 lunch 3 dec.");
    expect(line("5 may")).toBe("5|may|2026-12-24");
    expect(line("€3 dec coffee 4")).toBe("3|dec coffee 4|2026-12-24");
  });
  it("asks instead of taking the first digits of an amount written with spaces", () => {
    for (const t of ["1 234 rent", "₹1 234 rent", "₹ 1 234,50 rent", "rent ₹1 234", "12 500"]) expect(line(t, INR), t).toBe("Write the amount without spaces, like 1234.50.");
    expect(line("bus 42 340", INR)).toBe("340|bus 42|2026-12-24");
  });
  it("asks for the whole amount instead of taking 2 lakh for 2", () => {
    for (const t of ["2 lakh car", "1.5 lakh deposit", "car 2 lakhs", "3 lac", "₹2 crore flat", "5 thousand sofa", "1.5k shoes", "shoes 2K", "₹3k", "50 k rent"]) expect(line(t, INR), t).toBe("Write the whole amount in figures, like 150000.");
    expect(readMoney("2 lakh", INR)).toEqual({ help: "Write the whole amount in figures, like 150000." });
    expect(line("500 10k run", INR)).toBe("500|10k run|2026-12-24");
    expect(line("900 crocs", INR)).toBe("900|crocs|2026-12-24");
  });
  it("knows money that came back by its words", () => {
    const back = (t: string) => { const r = readEntry(t, INR, TODAY); return r.ok && r.back; };
    expect(["500 refund shoes", "Refunded 500", "80 cashback yesterday", "500 money back"].map(back)).toEqual([true, true, true, true]);
    expect(["500 shoes", "500 non-refundable ticket"].map(back)).toEqual([false, false]);
    expect(line("-500 shoes", INR)).toBe("Leave out the plus or minus. For money back, write refund, like 500 refund shoes.");
  });
  it("reads single letters only when they touch the number", () => {
    const ZAR: Cash = { code: "ZAR", scale: 2 };
    expect(line("R120 petrol", ZAR)).toBe("120|petrol|2026-12-24");
    expect(line("vitamin R 120", ZAR)).toBe("120|vitamin R|2026-12-24");
  });
  it("never takes another currency for its own", () => {
    expect(line("$12 lunch")).toBe("Amounts here are in euros. Type it in €, without $.");
    expect(line("USD 12 lunch")).toContain("without USD");
    expect(line("lunch 12 GBP")).toContain("without GBP");
    expect(line("$5 lunch", { code: "CAD", scale: 2 })).toBe("5|lunch|2026-12-24");
  });
  it("reads an amount as the app itself writes it, in every currency there is", () => {
    for (const { code, digits } of CURRENCIES) for (const minor of [5 * 10 ** digits, 1_234_567]) {
      const cash: Cash = { code, scale: digits }, said = plainMoney(minor, cash);
      expect(readEntry(`${said} lunch`, cash, TODAY), `${code} ${said}`).toMatchObject({ ok: true, minor, what: "lunch" });
      expect(readMoney(said, cash), `${code} ${said}`).toEqual({ minor });
    }
    const BRL: Cash = { code: "BRL", scale: 2 };
    expect([line("R$ 1.234,50 aluguel", BRL), line("padaria R$5", BRL), line("F CFA 1500 taxi", { code: "XOF", scale: 0 })]).toEqual(["1234.5|aluguel|2026-12-24", "5|padaria|2026-12-24", "1500|taxi|2026-12-24"]);
  });
  it("reads the digits of other keyboards, and Japanese and Chinese written without spaces", () => {
    const of = (code: string, scale: number) => (text: string): string => line(text, { code, scale }).replace("|2026-12-24", "");
    expect(["１２００ ランチ", "￥1,200 ランチ", "1200円ランチ", "ランチ1200円", "１，２００円ランチ", "3丁目カフェ 500円"].map(of("JPY", 0))).toEqual(["1200|ランチ", "1200|ランチ", "1200|ランチ", "1200|ランチ", "1200|ランチ", "500|3丁目カフェ"]);
    expect(["午餐35.50元", "35元午餐"].map(of("CNY", 2))).toEqual(["35.5|午餐", "35|午餐"]);
    expect([of("EGP", 2)("٥٠٫٥ قهوة"), of("INR", 2)("१२० चाय"), of("THB", 2)("กาแฟ ๕๐ บาท")]).toEqual(["50.5|قهوة", "120|चाय", "50|กาแฟ"]);
    // A mark inside a code or a time is still no amount.
    expect(of("JPY", 0)("A12円")).toContain("Start with the amount");
  });
  it("leaves the name of its own money out of the words", () => {
    expect([line("120 rupees tea", INR), line("tea 120 rupees", INR), line("5 dollars coffee", USD), line("500 yen ramen", JPY)]).toEqual(["120|tea|2026-12-24", "120|tea|2026-12-24", "5|coffee|2026-12-24", "500|ramen|2026-12-24"]);
    expect(line("2 lakh rupees", INR)).toContain("whole amount in figures");
  });
  it("knows the letters dinars go by, and asks for a space where a word touches the amount", () => {
    expect([line("KD 3.500 lunch", KWD), line("lunch 1,250.500 kd", KWD), line("3.250 KD lunch", KWD)]).toEqual(["3.5|lunch|2026-12-24", "1250.5|lunch|2026-12-24", "3.25|lunch|2026-12-24"]);
    expect(line("₹300uber", INR)).toBe("Leave a space after the amount, like 600 lunch.");
    expect(line("$300uber", INR)).toContain("without $");
  });
  it("says what to type when there is no certain amount", () => {
    expect(line("lunch")).toBe("Start with the amount, like 12.50 lunch.");
    expect(line("bus 42 home")).toBe("Start with the amount, like 12.50 lunch.");
    expect(line("lunch", JPY)).toBe("Start with the amount, like 1200 lunch.");
    expect(line("12.345,6789 x")).toBe("Type at most 2 decimals, as euros have.");
    expect(line("12.50 ramen", JPY)).toBe("Type a whole number: Japanese yen have no smaller part.");
    expect(line("0 lunch")).toBe("Type an amount above 0.");
    expect(line("-12 lunch")).toContain("Leave out the plus or minus");
    expect(line("1 234,50 loyer")).toBe("Write the amount without spaces, like 1234.50.");
    expect(line("1/2 cake")).toContain("Start with the amount");
    expect(line("50% off")).toContain("Start with the amount");
    expect(line("10:30 train")).toContain("Start with the amount");
  });
  it("takes pasted text with no-break spaces, control characters and any length", () => {
    expect(line("1\u202f234,50 €\u00a0loyer")).toBe("1234.5|loyer|2026-12-24");
    expect(line("12\tlunch\n")).toBe("12|lunch|2026-12-24");
    const long = readEntry(`12 ${"a".repeat(5000)}`, EUR, TODAY);
    expect(long.ok && long.what.length).toBe(120);
  });
});

describe("the day at the end of the line", () => {
  it.each([
    ["12 lunch yesterday", "12|lunch|2026-12-23"], ["12 lunch Today", "12|lunch|2026-12-24"], ["12 lunch the day before yesterday", "12|lunch|2026-12-22"],
    ["12 lunch 3 dec", "12|lunch|2026-12-03"], ["12 lunch dec 3", "12|lunch|2026-12-03"], ["12 lunch 3rd December", "12|lunch|2026-12-03"], ["12 lunch on 3 dec.", "12|lunch|2026-12-03"],
    ["12 lunch, 3 dec 2025", "12|lunch|2025-12-03"], ["12 lunch december 3, 2025", "12|lunch|2025-12-03"], ["12 lunch 2026-12-03", "12|lunch|2026-12-03"],
    ["lunch 12 3 dec", "12|lunch|2026-12-03"], ["12.50 dec 3", "12.5||2026-12-03"], ["12 party 5 jan 2027", "12|party|2027-01-05"],
  ])("%s", (text, understood) => expect(line(text)).toBe(understood));

  it.each([
    ["30 groceries on monday", "30|groceries|2026-12-21"], ["uber 14 on fri", "14|uber|2026-12-18"], ["dinner 60 last night", "60|dinner|2026-12-23"], ["bus 2 3 days ago", "2|bus|2026-12-21"],
    ["12 lunch two days ago", "12|lunch|2026-12-22"], ["40 petrol a week ago", "40|petrol|2026-12-17"], ["30 haircut on the 12th", "30|haircut|2026-12-12"], ["haircut 30 on 1st", "30|haircut|2026-12-01"],
  ])("%s", (text, understood) => expect(line(text)).toBe(understood));
  it("leaves a weekday or a number of the month that may be another one", () => {
    // It is a Thursday, the 24th.
    for (const t of ["lunch on thursday", "tickets for friday", "black friday", "train last friday", "party on the 31st"]) expect(line(`12 ${t}`), t).toBe(`12|${t}|2026-12-24`);
  });

  it("takes a number of the month that was a few days ago for last month's, also over the year end", () => {
    expect(takeDay("taxi on the 31st", "2027-01-01")).toEqual({ rest: "taxi", date: "2026-12-31" });
    expect(takeDay("taxi on 28th", "2027-03-02")).toEqual({ rest: "taxi", date: "2027-02-28" });
    // Too long ago, or no such day in the month before.
    expect(takeDay("taxi on the 25th", "2027-01-01")).toBeNull();
    expect(takeDay("taxi on the 31st", "2026-12-02")).toBeNull();
  });
  it("takes a day in figures that can only be one", () => {
    for (const t of ["12 lunch 23/12/2026", "12 lunch 23.12.2026", "lunch 12 23-12-2026", "12 lunch 12/23/2026"]) expect(line(t), t).toBe("12|lunch|2026-12-23");
    for (const t of ["lunch 03/12/2026", "lunch 31.11.2026", "lunch 12.23.2026", "24/7 support", "milk for 23/12/2026"]) expect(line(`12 ${t}`), t).toBe(`12|${t}|2026-12-24`);
  });
  it("never takes a day with points at the start for the amount", () => {
    for (const t of ["24.12. lunch 12", "31.12. taxi 12.50"]) expect(line(t), t).toBe("Put the day at the end, like 12.50 lunch 3 dec.");
    expect(line("12.50. lunch")).toBe("12.5|lunch|2026-12-24");
  });

  it("stays in the text when it could mean something else", () => {
    for (const t of ["parking until 3 dec", "milk for yesterday", "cake for today", "the best of yesterday", "ticket 28 dec", "tax 31 feb", "drinks friday", "lunch 3/12", "lunch 03.12.2026", "song: jan 2025", "book the 3rd december", "pass 3 dec 25"]) {
      expect(line(`12 ${t}`), t).toBe(`12|${t}|2026-12-24`);
    }
  });
  it("never takes the only number there is", () => {
    expect(line("3 dec")).toBe("3|dec|2026-12-24");
    expect(line("5 may")).toBe("5|may|2026-12-24");
  });
  it("in December, leaves a day of January that may be the next one", () => {
    expect(line("12 train 5 jan")).toBe("12|train 5 jan|2026-12-24");
    expect(takeDay("train jan 5", "2026-12-31")).toBeNull();
    expect(takeDay("train 5 jan 2026", "2026-12-31")).toEqual({ rest: "train", date: "2026-01-05" });
    expect(takeDay("train 5 jan", "2026-10-31")).toEqual({ rest: "train", date: "2026-01-05" });
    expect(takeDay("train 5 june", "2026-12-31")).toEqual({ rest: "train", date: "2026-06-05" });
  });
  it("in January, takes a day of last December for last year's", () => {
    expect(takeDay("lunch 28 dec", "2027-01-02")).toEqual({ rest: "lunch", date: "2026-12-28" });
    expect(takeDay("lunch 3 march", "2027-01-02")).toBeNull();
    expect(takeDay("lunch 29 feb", "2027-03-05")).toBeNull();
    expect(takeDay("lunch 29 feb", "2028-03-05")).toEqual({ rest: "lunch", date: "2028-02-29" });
  });
});

describe("an amount in a field of its own", () => {
  it("takes the amount and nothing else", () => {
    expect(readMoney("₹1,200", INR)).toEqual({ minor: 120000 });
    expect(readMoney(" 1200.50 ", INR)).toEqual({ minor: 120050 });
    expect(readMoney("12 lunch", INR)).toEqual({ help: "Type the amount as a number, like 600." });
    expect(readMoney("", INR)).toHaveProperty("help");
    expect(readMoney("3 dec", INR)).toHaveProperty("help");
  });
});

describe("the first currency", () => {
  it("goes by the country in the language, and by the time zone for computers left at English", () => {
    expect(guessCurrency(["de-AT"], "Europe/Vienna")).toBe("EUR");
    expect(guessCurrency(["en-US"], "America/New_York")).toBe("USD");
    expect(guessCurrency(["en-US"], "Asia/Kolkata")).toBe("INR");
    expect(guessCurrency(["en-GB"], "Europe/London")).toBe("GBP");
    expect(guessCurrency(["en-GB", "hi-IN"], "Asia/Calcutta")).toBe("INR");
    expect(guessCurrency(["ja"], "Asia/Tokyo")).toBe("JPY");
    expect(guessCurrency(["en-IN"], "Europe/London")).toBe("INR");
    expect(guessCurrency(["zh-Hans-CN"], undefined)).toBe("CNY");
    expect(guessCurrency([], "Mars/Olympus")).toBe("USD");
    expect(guessCurrency(["en-US"], "America/Toronto")).toBe("CAD");
  });
  it("has the decimals the real Intl has, where it knows them", () => {
    expect(CURRENCIES.length).toBeGreaterThan(140);
    // Intl shows some currencies without the decimals ISO 4217 gives them, because prices no longer use them.
    const official = new Map(CURRENCIES.map((c) => [c.code, c.digits]));
    for (const [code, n] of [["INR", 2], ["JPY", 0], ["KRW", 0], ["KWD", 3], ["BHD", 3], ["TND", 3], ["CLP", 0], ["ISK", 0], ["VND", 0], ["USD", 2]] as const) {
      expect(official.get(code), code).toBe(n);
      expect(new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits, code).toBe(n);
    }
  });
});
