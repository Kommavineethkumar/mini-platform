// The icons Mini draws for a bot in the Jelly look: the thing the bot works with, awake. They are built like Mini's Jelly app icons
// (ui/shell/src/iconPacks/jelly): a few solid shapes at different depths on a 64 by 64 canvas, in the tones of one hue, lit from the top
// left. The two eyes are what no app icon has, so a bot is told from an app at any size. The lower right corner holds nothing the
// icon needs: the state mark sits there. docs/design/bot-icons.md has the rules.
//
// Every icon is written here as shapes in tone names; the hue is the bot's. Drawn as an <img>, never put in the page. Pure: no DOM.

interface Drawn { /** The hue it has when the bot has none of its own, and the hue of its one small touch. */ hue: number; hue2?: number; shapes: string }

/** Two eyes, `gap` apart, round (x, y): the same on every bot. */
const eyes = (x: number, y: number, gap = 14): string => [x - gap / 2, x + gap / 2].map((at) => `<rect x="${at - 2.75}" y="${y - 4.5}" width="5.5" height="9" rx="2.75" fill="shade"/>`).join("");
const line = (d: string, tone: string, width: number): string => `<path d="${d}" fill="none" stroke="${tone}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const SUN = "M22.9 12.4Q23.5 3.5 32 6Q40.5 3.5 41.1 12.4Q49.5 11.5 49.6 20Q58 23.5 53 31Q56 39 48 41H16Q8 39 11 31Q6 23.5 14.4 20Q14.5 11.5 22.9 12.4Z";

const ICONS = {
  // ---- the built-in templates
  morning: { hue: 46, hue2: 206, shapes: `<path d="${SUN}" fill="deep"/><circle cx="32" cy="29" r="18.5" fill="lit"/>${eyes(32, 27)}<path d="M5 45Q5 41 9 41H55Q59 41 59 45V54Q59 60 53 60H11Q5 60 5 54Z" fill="lit2"/>${line("M14 50.5H37", "deep2", 4.5)}` },
  triage: { hue: 262, hue2: 12, shapes: `<rect x="16" y="5" width="42" height="46" rx="11" transform="rotate(10 37 28)" fill="deep"/><rect x="6" y="11" width="44" height="48" rx="12" fill="lit"/><path d="M12 11H25V22Q25 25 22.5 23.5L18.5 21L14.5 23.5Q12 25 12 22Z" fill="strong2"/>${eyes(28, 34)}${line("M17 48H31", "deep", 4.5)}` },
  watcher: { hue: 226, hue2: 152, shapes: `<path d="M23 48H41L45 59H19Z" fill="deep"/><rect x="4" y="7" width="56" height="44" rx="12" fill="lit"/><rect x="10" y="13" width="44" height="32" rx="7" fill="shade"/><rect x="21.5" y="17" width="5.5" height="9" rx="2.75" fill="light"/><rect x="37" y="17" width="5.5" height="9" rx="2.75" fill="light"/>${line("M15 36H24L28 31L34 41L38 36H49", "mid2", 3.6)}` },
  research: { hue: 208, shapes: `${line("M20 44L9 55", "deep", 11)}<circle cx="36" cy="28" r="25" fill="deep"/><circle cx="36" cy="28" r="18.5" fill="lit"/>${eyes(36, 28)}${line("M24.5 20Q28 14 34.5 13", "white", 3.4)}` },
  reviewer: { hue: 338, shapes: `${line("M17 14L6 32L17 50M47 14L58 32L47 50", "deep", 8.5)}<rect x="15" y="9" width="34" height="46" rx="16" fill="lit"/>${eyes(32, 28)}${line("M26 42L31 46L39 39", "deep", 4.5)}` },
  watchdog: { hue: 152, hue2: 12, shapes: `<path d="M10 14Q3 18 4 33Q5 45 13 44Q20 42 20 30L22 12Q15 9 10 14ZM54 14Q61 18 60 33Q59 45 51 44Q44 42 44 30L42 12Q49 9 54 14Z" fill="deep"/><rect x="12" y="8" width="40" height="46" rx="18" fill="lit"/>${eyes(32, 27, 16)}<path d="M27 36H37Q39.5 36 38 38.5L34 43Q32 45 30 43L26 38.5Q24.5 36 27 36Z" fill="shade"/><rect x="12" y="50" width="40" height="6.5" rx="3.25" fill="strong2"/><circle cx="32" cy="56" r="5" fill="light2"/>` },
  docs: { hue: 186, shapes: `<rect x="6" y="9" width="42" height="50" rx="11" transform="rotate(-7 27 34)" fill="deep"/><path d="M24 5H42L57 20V48Q57 58 47 58H24Q14 58 14 48V15Q14 5 24 5Z" fill="lit"/><path d="M42 5L57 20H48Q42 20 42 14Z" fill="strong"/>${eyes(34, 30, 15)}${line("M25 43H43M25 50.5H34", "deep", 4.2)}` },
  release: { hue: 292, hue2: 46, shapes: `<path d="M14 38L24 36L29 55Q30 59 26 59H22Q19 59 18 56Z" fill="deep"/><path d="M42 12Q56 14 56 28T42 44Z" fill="deep"/><path d="M12 17H26L45 6Q50 3.5 50 9V47Q50 52.5 45 50L26 39H12Q5 39 5 32V24Q5 17 12 17Z" fill="lit"/>${eyes(26, 28, 15)}` },
  incident: { hue: 4, hue2: 46, shapes: `${line("M32 4V7M9 13L12 16M55 13L52 16", "strong2", 6)}<path d="M13 32Q13 13 32 13T51 32V50H13Z" fill="lit"/>${eyes(32, 33)}<rect x="6" y="46" width="52" height="13" rx="6.5" fill="deep"/>` },
  standup: { hue: 12, hue2: 186, shapes: `<path d="M27 6H50Q60 6 60 16V29Q60 39 50 39H27Q17 39 17 29V16Q17 6 27 6Z" fill="lit2"/><path d="M14 18H40Q51 18 51 29V39Q51 50 40 50H26L16 59Q13 61 13 57V50Q4 49 4 39V29Q4 18 14 18Z" fill="lit"/>${eyes(27.5, 34, 15)}` },
  // ---- the night crew
  wren: { hue: 200, hue2: 46, shapes: `<path d="M44 40L60 34Q62 33.5 61 36L54 50Q50 57 40 57Z" fill="deep"/><path d="M8 30Q8 8 30 8T54 32Q54 58 30 58T8 30Z" fill="lit"/><path d="M24 33H36Q38 33 36.7 35L31.5 42Q30 43.5 28.5 42L23.3 35Q22 33 24 33Z" fill="strong2"/>${eyes(30, 25, 17)}<path d="M41 37Q51 37 53 44Q49 54 39 52Q34 43 41 37Z" fill="deep"/>` },
  tally: { hue: 132, hue2: 46, shapes: `<circle cx="44" cy="19" r="15" fill="deep2"/><circle cx="42" cy="18" r="13" fill="lit2"/><rect x="8" y="16" width="42" height="43" rx="11" fill="deep"/><rect x="6" y="19" width="44" height="40" rx="11" fill="lit"/>${eyes(28, 33)}${line("M17 46H39M17 52.5H29", "deep", 4)}` },
  ode: { hue: 276, hue2: 330, shapes: `<path d="M36 30Q34 8 58 4Q61 24 42 33L38 42H34Z" fill="lit2"/><path d="M18 24H40V34H18Z" fill="deep"/><path d="M14 32H44Q54 34 54 45V50Q54 60 44 60H14Q4 60 4 50V45Q4 34 14 32Z" fill="lit"/>${eyes(29, 46)}` },
  // ---- what a bot can be about
  mail: { hue: 212, shapes: `<path d="M8 27L28 8Q32 4.5 36 8L56 27V44H8Z" fill="deep"/><path d="M14 24H50Q59 24 59 33V49Q59 58 50 58H14Q5 58 5 49V33Q5 24 14 24Z" fill="lit"/>${eyes(32, 42, 16)}<path d="M7 28Q9 24 14 24H50Q55 24 57 28L36 35Q32 36 28 35Z" fill="strong"/>` },
  calendar: { hue: 352, shapes: `${line("M19 6V16M45 6V16", "deep", 7)}<rect x="6" y="11" width="52" height="48" rx="12" fill="deep"/><path d="M6 25H58V47Q58 59 46 59H18Q6 59 6 47Z" fill="lit"/>${eyes(32, 41, 16)}` },
  chat: { hue: 168, shapes: `<path d="M24 5H46Q60 5 60 19V30Q60 44 46 44H24Z" fill="deep"/><path d="M18 12H38Q52 12 52 26V36Q52 50 38 50H28L16 59.5Q12.5 62 12.5 57V49Q4 46 4 36V26Q4 12 18 12Z" fill="lit"/>${eyes(28, 30, 15)}` },
  tasks: { hue: 246, hue2: 152, shapes: `<rect x="18" y="4" width="28" height="16" rx="7" fill="deep"/><rect x="7" y="10" width="50" height="50" rx="13" fill="lit"/>${eyes(32, 28)}${line("M22 45L29 51L43 39", "deep", 5.5)}` },
  home: { hue: 14, shapes: `<rect x="42" y="8" width="10" height="20" rx="4" fill="deep"/><path d="M12 26H52V48Q52 59 41 59H23Q12 59 12 48Z" fill="lit"/><path d="M27 7Q32 3 37 7L59 25Q62 28 60 31T53.5 32L32 16L10.5 32Q6 34 4 31T5 25Z" fill="deep"/>${eyes(32, 40, 15)}` },
  shop: { hue: 318, shapes: `${line("M21 24V17Q21 6 32 6T43 17V24", "deep", 6.5)}<path d="M14 20H50Q54 20 54.6 24L58 50Q59 59 50 59H14Q5 59 6 50L9.4 24Q10 20 14 20Z" fill="lit"/>${eyes(32, 37, 16)}` },
  learn: { hue: 232, hue2: 12, shapes: `<path d="M12 10H50Q57 10 57 17V53Q57 60 50 60H16Q7 60 7 51V17Z" fill="deep"/><path d="M17 4H48Q55 4 55 11V50H17Q7 50 7 55V14Q7 4 17 4Z" fill="lit"/><path d="M39 4H49V21L44 17L39 21Z" fill="strong2"/>${eyes(28, 30, 15)}` },
  health: { hue: 346, shapes: `<path d="M36 60Q34 61.5 32 60Q5 43 5 24Q5 9 19 9Q28 9 32 17Q36 9 45 9Q59 9 59 24Q59 43 36 60Z" fill="deep"/><path d="M34 54Q32 55.5 30 54Q5 38 5 20Q5 5 18.5 5Q28 5 32 13Q36 5 45.5 5Q59 5 59 20Q59 38 34 54Z" fill="lit"/>${eyes(32, 27, 16)}` },
  camera: { hue: 254, shapes: `<path d="M22 6H40Q44 6 45.5 9.5L48 16H14L17 9.5Q18.5 6 22 6Z" fill="deep"/><rect x="4" y="13" width="56" height="46" rx="13" fill="lit"/><circle cx="32" cy="36" r="17.5" fill="deep"/><circle cx="32" cy="36" r="12.5" fill="light"/><rect x="25" y="31.5" width="5" height="9" rx="2.5" fill="shade"/><rect x="34" y="31.5" width="5" height="9" rx="2.5" fill="shade"/>` },
  kitchen: { hue: 6, hue2: 46, shapes: `${line("M8 34H56", "deep", 9)}<path d="M10 24H54V46Q54 59 41 59H23Q10 59 10 46Z" fill="lit"/><path d="M12 25Q13 13 32 13T52 25Q52 28 49 28H15Q12 28 12 25Z" fill="deep"/><circle cx="32" cy="9" r="5" fill="strong2"/>${eyes(32, 41, 16)}` },
  garden: { hue: 140, hue2: 14, shapes: `<path d="M32 36Q29 10 55 6Q59 32 32 38Z" fill="deep"/><path d="M33 38Q33 16 8 13Q6 36 33 42Z" fill="lit"/><path d="M14 36H50Q54 36 53 40L49 55Q47.5 60 42 60H22Q16.5 60 15 55L11 40Q10 36 14 36Z" fill="lit2"/><rect x="22" y="42.5" width="5.5" height="9" rx="2.75" fill="shade2"/><rect x="36.5" y="42.5" width="5.5" height="9" rx="2.75" fill="shade2"/>` },
  web: { hue: 196, shapes: `<ellipse cx="32" cy="40" rx="29" ry="11" transform="rotate(-16 32 40)" fill="deep"/><circle cx="32" cy="30" r="23" fill="lit"/>${eyes(32, 28, 15)}<path d="M5.5 47Q24 53 58.5 32Q62 36 56 42Q32 61 9 53.5Q4 51 5.5 47Z" fill="strong"/>` },
  chart: { hue: 170, hue2: 262, shapes: `<rect x="5" y="34" width="17" height="25" rx="6" fill="deep"/><rect x="42" y="24" width="17" height="35" rx="6" fill="lit2"/><rect x="17" y="5" width="30" height="54" rx="12" fill="lit"/>${eyes(32, 25, 13)}` },
  lock: { hue: 218, hue2: 46, shapes: `${line("M18 30V20Q18 7 32 7T46 20V30", "deep", 8)}<rect x="7" y="24" width="50" height="35" rx="13" fill="lit"/>${eyes(32, 39, 17)}<path d="M28 48H36L34.5 53H29.5Z" fill="deep"/>` },
  weather: { hue: 204, hue2: 46, shapes: `<circle cx="44" cy="20" r="15" fill="lit2"/><path d="M17 56Q4 55 4 43Q4 32 15 31Q18 17 32 17Q44 17 47.5 28Q60 29 60 42Q60 55 47 56Z" fill="lit"/>${eyes(31, 39, 16)}` },
  travel: { hue: 46, hue2: 206, shapes: `${line("M23 18V12Q23 7 28 7H36Q41 7 41 12V18", "deep", 6)}<rect x="5" y="16" width="54" height="42" rx="12" fill="lit"/><path d="M12 16H20V58H12ZM44 16H52V58H44Z" fill="strong"/>${eyes(32, 36, 13)}` },
  music: { hue: 300, shapes: `${line("M11 38V30Q11 9 32 9T53 30V38", "deep", 7)}<rect x="4" y="30" width="14" height="25" rx="7" fill="deep"/><rect x="46" y="30" width="14" height="25" rx="7" fill="deep"/><circle cx="32" cy="37" r="19.5" fill="lit"/>${eyes(32, 36, 14)}` },
  code: { hue: 190, hue2: 46, shapes: `<rect x="8" y="9" width="52" height="46" rx="12" fill="deep"/><rect x="4" y="13" width="52" height="46" rx="12" fill="lit"/><path d="M4 25Q4 13 16 13H44Q56 13 56 25Z" fill="deep"/><circle cx="13" cy="19.5" r="2.5" fill="strong2"/>${eyes(30, 37, 16)}${line("M15 50.5H27", "deep", 4)}` },
  // ---- nobody in particular: what a bot is drawn as when its work says nothing
  pip: { hue: 220, hue2: 46, shapes: `${line("M32 16V9", "deep", 5)}<circle cx="32" cy="8" r="5" fill="strong2"/><rect x="4" y="29" width="12" height="18" rx="6" fill="deep"/><rect x="48" y="29" width="12" height="18" rx="6" fill="deep"/><rect x="9" y="15" width="46" height="44" rx="17" fill="lit"/>${eyes(32, 36, 17)}` },
  puff: { hue: 280, shapes: `<path d="M16 58Q5 56 5 45Q5 38 10 34Q7 18 23 16Q31 5 42 13Q56 13 55 28Q62 36 56 47Q53 57 42 57Z" fill="deep"/><path d="M15 53Q5 51 5 41Q5 34 11 31Q8 17 22 14.5Q30 5 40 11.5Q53 12 51.5 26Q58 33 53 43Q50 52 40 53Z" fill="lit"/>${eyes(29, 32, 16)}` },
  bloom: { hue: 332, hue2: 46, shapes: `<path d="M32 4Q43 4 43 14Q53 11 57.5 20T53 34Q61 41 55 49T41 52Q39 60 30 60T19 52Q9 55 5 46T11 32Q3 25 8.5 16T21 14Q21 4 32 4Z" fill="deep"/><circle cx="32" cy="32" r="18" fill="lit"/>${eyes(32, 31, 14)}` },
  drop: { hue: 174, shapes: `<path d="M36 5Q38 3.5 40 6Q59 27 59 41Q59 60 39 60Z" fill="deep"/><path d="M27 6Q30 2.5 33 6Q53 26 53 39Q53 59 30 59T7 39Q7 26 27 6Z" fill="lit"/>${eyes(30, 39, 16)}` },
} as const satisfies Record<string, Drawn>;

export type BotIconName = keyof typeof ICONS;
/** Every icon's name. */
export const BOT_ICON_NAMES = Object.keys(ICONS) as readonly BotIconName[];
export const isBotIcon = (name: unknown): name is BotIconName => typeof name === "string" && Object.hasOwn(ICONS, name);
/** The ones a bot gets by its seed when nothing says what it does. */
export const BOT_ICON_ANY = ["pip", "puff", "bloom", "drop"] as const satisfies readonly BotIconName[];
/** The hue an icon has when its bot has none of its own. */
export const botIconHue = (name: BotIconName): number => ICONS[name].hue;

// The tones of one hue, read off Mini's Jelly icons (the same steps as Builder's drawings: ui/draw/src/tones.ts, held equal by its test).
const STEPS = { light: [100, 80], mid: [95, 73], strong: [84, 53], deep: [68, 36], shade: [66, 24] } as const;
type Tone = keyof typeof STEPS;
/** Orange is Mini's own mark and the Agent's: a hue inside this band moves to its nearer edge. */
const RESERVED = [22, 44] as const;
function tone(hue: number, step: Tone): string {
  const [lo, hi] = RESERVED, at = ((Math.round(hue) % 360) + 360) % 360, h = at > lo && at < hi ? (at - lo <= hi - at ? lo : hi) : at;
  const [s, l] = STEPS[step], a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
}
/** The accent keeps its own hue, unless the bot's comes so near that the two would melt together: then it goes to the far side. */
const second = (hue: number, own: number): number => { const d = Math.abs(hue - own) % 360; return Math.min(d, 360 - d) < 28 ? hue + 160 : own; };
const lit = (id: string, hue: number): string => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="22" y1="5" x2="38" y2="58"><stop offset="0" stop-color="${tone(hue, "light")}"/><stop offset=".53" stop-color="${tone(hue, "mid")}"/><stop offset="1" stop-color="${tone(hue, "strong")}"/></linearGradient>`;

/** An icon as an SVG file, in `hue` (the icon's own when left out). */
export function botIconSvg(name: BotIconName, hue: number = ICONS[name].hue): string {
  const icon: Drawn = ICONS[name], two = second(hue, icon.hue2 ?? hue);
  const body = icon.shapes.replace(/(fill|stroke)="([a-z]+)(2?)"/g, (_, at: string, word: string, other: string) =>
    `${at}="${word === "none" ? "none" : word === "lit" ? `url(#${other ? "b" : "a"})` : word === "white" ? "#fffdf6" : tone(other ? two : hue, word as Tone)}"`); // style-ok: an icon's own colours are data, not the kit's look
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${lit("a", hue)}${icon.shapes.includes('"lit2"') ? lit("b", two) : ""}</defs>${body}</svg>`;
}

const urls = new Map<string, string>();
/** An icon as an image address. Kept once made: a list draws the same few many times. */
export function botIconUrl(name: BotIconName, hue?: number): string {
  const key = `${name}/${hue ?? ""}`;
  let url = urls.get(key);
  if (url === undefined) {
    if (urls.size > 400) urls.clear();
    url = `data:image/svg+xml;utf8,${encodeURIComponent(botIconSvg(name, hue))}`;
    urls.set(key, url);
  }
  return url;
}
