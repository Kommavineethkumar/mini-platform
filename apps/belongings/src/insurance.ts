// What the person's things cost, by place: the total, a plain list to send to an insurer, and the same as a CSV file. Things marked
// sold or gone are left out. Pure.
import { currencyOf } from "@mini/types/currencies";
import { fullDate } from "./days";
import { columnDecimals, plainMoney, SCALE, toDecimal } from "./money";
import { compareNames, fold, warrantyDay, type Thing } from "./thing";

export interface ListRow { name: string; made?: string; serial?: string; bought?: string; from?: string; price?: number }
export interface ListPlace { place: string; total: number; rows: ListRow[] }
export interface InsuranceList { total: number; count: number; /** How many have no price, so the total leaves them out. */ unpriced: number; places: ListPlace[]; text: string; csv: string }

const NO_PLACE = "No place given";

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^\s*'*[=+\-@\t\r]/;
const cell = (text = ""): string => `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;

const sum = (list: readonly Thing[]): number => list.reduce((n, t) => n + (t.price ?? 0), 0);

export function insuranceList(things: readonly Thing[], currency: string, today: string): InsuranceList {
  const mine = things.filter((t) => !t.gone).sort(compareNames);
  const groups = new Map<string, { place: string; things: Thing[] }>();
  for (const t of mine) {
    const key = fold(t.place ?? ""), group = groups.get(key) ?? { place: t.place ?? NO_PLACE, things: [] };
    group.things.push(t);
    groups.set(key, group);
  }
  // By place, the things without one at the end.
  const places = [...groups].sort(([a], [b]) => (!a ? 1 : !b ? -1 : a < b ? -1 : 1)).map(([, g]) => g);
  const decimals = columnDecimals(mine.flatMap((t) => t.price ?? []), currency);
  const say = (minor: number) => plainMoney(minor, currency, decimals);
  const total = sum(mine), unpriced = mine.filter((t) => !t.price).length;
  const made = (t: Thing) => [t.maker, t.model].filter(Boolean).join(" ");

  const text = [
    `Belongings, ${fullDate(today)}`,
    `Total: ${say(total)}${unpriced ? ` (${unpriced} without a price)` : ""}`,
    ...places.flatMap((g) => ["", `${g.place}: ${sum(g.things) ? say(sum(g.things)) : "no price"}`, ...g.things.map((t) => `- ${[
      [t.name, made(t)].filter(Boolean).join(", "), t.serial && `serial number ${t.serial}`,
      (t.bought || t.from) && ["bought", t.bought && fullDate(t.bought), t.from && `from ${t.from}`].filter(Boolean).join(" "), t.price && say(t.price),
    ].filter(Boolean).join("; ")}`)]),
  ].join("\n");

  const { digits } = currencyOf(currency);
  const csv = [
    ["Name", "Place", "Maker", "Model", "Serial number", "Bought on", "Bought from", "Price", "Currency", "Warranty until"].map((h) => cell(h)).join(","),
    ...places.flatMap((g) => g.things.map((t) => [
      cell(t.name), cell(t.place), cell(t.maker), cell(t.model), cell(t.serial), t.bought ?? "", cell(t.from),
      t.price ? toDecimal(t.price).toFixed(t.price % 10 ** (SCALE - digits) ? SCALE : digits) : "", t.price ? currency : "", warrantyDay(t) ?? "",
    ].join(","))),
  ].join("\r\n");

  return {
    total: toDecimal(total), count: mine.length, unpriced, text, csv: `${csv}\r\n`,
    places: places.map((g) => ({
      place: g.place, total: toDecimal(sum(g.things)),
      rows: g.things.map((t) => ({
        name: t.name, ...(made(t) ? { made: made(t) } : {}), ...(t.serial ? { serial: t.serial } : {}), ...(t.bought ? { bought: t.bought } : {}),
        ...(t.from ? { from: t.from } : {}), ...(t.price ? { price: toDecimal(t.price) } : {}),
      })),
    })),
  };
}
