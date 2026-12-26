// The team's shared things as a message, place by place: for a move, a stocktake, or someone who has no Mini. Pure.
import { lostText } from "./check";
import { fullDate } from "./days";
import { faultText, type Me, type Row, stateText, sumText } from "./equipment";
import { fold } from "./thing";

/** Who reads the message is nobody in the list, so everyone is called by their name. */
const READER: Me = { id: "", name: "", manages: false };
const NO_PLACE = "No place written down";

const line = (row: Row, today: string): string => {
  const { item } = row, fault = faultText(item, READER, today);
  const state = (!item.holder && lostText(row, READER, today)) || stateText(item, READER, today);
  return `${item.name}: ${fault ? state.replace("Does not work", () => `Does not work (${fault})`) : state}. ${item.owner.name} looks after it.`;
};

/** Places by name, those without one last; a place that is written in two ways is one. `rows` come by name. */
export function teamListText(team: string, rows: readonly Row[], today: string): string {
  const places = new Map<string, Row[]>();
  for (const row of rows) { const key = fold(row.item.place ?? ""); places.set(key, [...(places.get(key) ?? []), row]); }
  const parts = [...places].sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b)).map(([, all]) => [all[0]?.item.place ?? NO_PLACE, ...all.map((r) => line(r, today))].join("\n"));
  return [`What ${team} shares, ${fullDate(today)}`, `${sumText(rows)}.`, ...parts].join("\n\n");
}
