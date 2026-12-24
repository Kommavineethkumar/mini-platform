// Four plain ways to begin on the empty screen. Each opens the form with its name in it; the person types the amount.
import type { Unit } from "./days";

export interface Starter { name: string; every: number; unit: Unit; changesEachTime?: boolean }
export const STARTERS: readonly Starter[] = [
  { name: "Rent", every: 1, unit: "month" },
  { name: "Electricity", every: 1, unit: "month", changesEachTime: true },
  { name: "Music", every: 1, unit: "month" },
  { name: "Car insurance", every: 1, unit: "year" },
];
