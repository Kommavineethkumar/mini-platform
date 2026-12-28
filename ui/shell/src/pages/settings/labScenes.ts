// The small picture on a lab's card: which part of Mini it draws, and where on it the lab shows. Read from the lab's group and from its
// "where" words, so a new lab has a picture without anybody drawing one. Pure; LabPicture.tsx draws it.
import { labPlaceOf, type Lab } from "../../state/labs";
import { labTold } from "../../state/labsTold";

/** What the main part of the picture looks like. */
export type LabScene = "mini" | "home" | "list" | "grid" | "chat" | "page" | "board" | "canvas" | "code" | "terminal" | "week" | "paper" | "cards" | "chart" | "sound" | "dial";
/** The part that is lit: where the lab shows. */
export type LabSpot = "main" | "sidebar" | "bar" | "menu" | "side" | "foot" | "palette" | "notice" | "all";

const PART: Record<string, readonly [LabScene, LabSpot]> = {
  sidebar: ["mini", "sidebar"], panes: ["mini", "main"], history: ["home", "main"], commands: ["mini", "palette"], topbar: ["mini", "bar"],
  notices: ["mini", "notice"], look: ["mini", "all"], library: ["grid", "main"], privacy: ["list", "main"], start: ["home", "main"],
};
const SCENE: Record<string, LabScene> = {
  agent: "chat", articles: "list", teamboard: "board", browser: "page", builder: "canvas", canvas: "canvas", capital: "chart", checkin: "chat", creative: "canvas", dashboard: "cards",
  editor: "code", files: "list", focus: "dial", moldable: "cards", notes: "paper", portal: "list", reader: "paper", recipes: "list", remote: "mini", schedule: "week",
  sysmon: "chart", terminal: "terminal", testing: "code", voice: "sound",
};
/** The first words found in "where" win, so what a person presses first comes before what it opens. */
const SPOTS: readonly (readonly [RegExp, LabSpot])[] = [
  [/command bar/i, "palette"],
  [/\bsidebar\b/i, "sidebar"],
  [/\bmenu\b|\bMore\b|right.click|secondary click/i, "menu"],
  [/\btoolbar\b|\btop\b|\bheader\b|\baddress\b|\bbar\b|\babove\b|\bControls\b|\btitle\b/i, "bar"],
  [/\bfoot\b|\bbottom\b|\bunder\b|\bbelow\b|message box|the box you type/i, "foot"],
  [/\bbeside\b|\bpanel\b|\bside\b|\bdetails\b/i, "side"],
  [/\bnotice\b|\bnotification\b|\btoast\b/i, "notice"],
];
const lastWord = (place: string) => place.slice(place.lastIndexOf(".") + 1);

/** `way`: which of a spot's few ways to be lit, the same one every time for the same lab. */
export function labPicture(lab: Lab): { scene: LabScene; spot: LabSpot; way: number } {
  const place = labPlaceOf(lab) ?? "";
  const part = PART[place], way = [...lab.id].reduce((n, c) => (n * 7 + c.charCodeAt(0)) % 997, 0);
  const { where } = labTold(lab);
  const at = SPOTS.map(([re, spot]) => ({ spot, i: where.search(re) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0]?.spot;
  return part ? { scene: part[0], spot: part[1] === "all" ? "all" : at ?? part[1], way } : { scene: SCENE[lastWord(place)] ?? "list", spot: at ?? "main", way };
}
