import { sayDate } from "@mini/sdk/days";

// Four plain ways to begin on the empty screen. Each writes a line (readLine.ts) in which only the amount is left to type.
export interface Starter { name: string; before: string; after: string }
export const STARTERS: readonly Starter[] = [
  { name: "Rent", before: "Rent ", after: " monthly on the 1st" },
  { name: "Electricity", before: "Electricity about ", after: " monthly on the 15th" },
  { name: "Music", before: "Music ", after: " monthly on the 5th" },
  { name: "Car insurance", before: "Car insurance ", after: ` yearly on ${sayDate(1, "March")}` },
];
