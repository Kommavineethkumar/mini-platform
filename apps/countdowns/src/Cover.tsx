// The picture on top of a countdown: one of six that are drawn here in its own colour, or a photo of the person's.
import { COVERS, type Cover as Kind, type Row } from "./core";
import { usePhoto } from "./photo";

export const COVER_NAMES: Record<Kind, string> = { hills: "Hills", sea: "Sea", stars: "Night sky", party: "Party", city: "City", waves: "Waves" };
const BY_WORD: readonly [RegExp, Kind][] = [
  [/birthday|b-?day|anniversar|party|wedding|marri|engage|festival|christmas|xmas|diwali|holi\b|new year|graduat|celebrat/i, "party"],
  [/beach|sea\b|island|cruise|surf|goa\b|coast|swim|dive|sail/i, "sea"],
  [/trip|holiday|vacation|travel|flight|hike|camp|mountain|marathon|run\b|garden|spring|summer/i, "hills"],
  [/eid\b|ramadan|moon|night|concert|show\b|premiere|eclipse|space/i, "stars"],
  [/exam|test\b|launch|release|deadline|interview|move|moving|job|work|school|term|conference|project/i, "city"],
];
/** The one a countdown has until the person picks another: by what it is, else always the same one for it. */
export function usualCover(r: Pick<Row, "id" | "name">): Kind {
  const by = BY_WORD.find(([what]) => what.test(r.name));
  return by ? by[1] : (["waves", "hills", "stars"] as const)[[...r.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 3] ?? "waves";
}

/** Always the same places, so that a cover does not change when it is drawn again. */
const spots = (n: number, seed: number): { x: number; y: number; k: number }[] => {
  let s = seed;
  const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  return Array.from({ length: n }, () => ({ x: Math.round(next() * 720), y: Math.round(next() * 200), k: next() }));
};
const STARS = spots(46, 7), PAPER = spots(54, 21);
const TOWERS = [[0, 96, 62], [54, 60, 88], [116, 84, 54], [170, 40, 116], [236, 70, 78], [290, 48, 132], [352, 86, 66], [408, 52, 104], [468, 74, 84], [530, 44, 128], [584, 66, 70], [640, 80, 98]] as const;

export function Confetti() {
  return <g>{PAPER.map((p, n) => <rect key={n} x={p.x} y={p.y} width={p.k > 0.5 ? 6 : 9} height={p.k > 0.5 ? 12 : 9} rx={p.k > 0.8 ? 5 : 1.5} transform={`rotate(${Math.round(p.k * 180)} ${p.x} ${p.y})`} style={{ fill: `var(--peer-${n % 8})` }} />)}</g>;
}
function Scene({ kind }: { kind: Kind }) {
  switch (kind) {
    case "hills": return <><circle cx="540" cy="84" r="38" class="cv-60" /><path class="cv-30" d="M0 160 C90 96 170 100 260 146 S440 190 540 130 S680 104 720 126 V240 H0z" /><path class="cv-50" d="M0 196 C110 140 210 172 320 188 S560 150 720 190 V240 H0z" /><path class="cv-80" d="M0 220 C140 192 260 214 400 212 S640 200 720 216 V240 H0z" /></>;
    case "sea": return <><circle cx="250" cy="128" r="56" class="cv-60" /><rect class="cv-40" y="130" width="720" height="110" /><path class="cv-60" d="M0 160 q30 -12 60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 t60 0 V240 H0z" /><path class="cv-80" d="M0 196 q36 -14 72 0 t72 0 t72 0 t72 0 t72 0 t72 0 t72 0 t72 0 t72 0 t72 0 V240 H0z" /><path class="cv-0" d="M512 74 V136 H470z M520 88 V136 H552z" /><path class="cv-90" d="M462 142 H560 L546 158 H476z" /></>;
    case "stars": return <><rect class="cv-70" width="720" height="240" /><path class="cv-85" d="M0 188 C130 150 240 196 380 176 S620 160 720 184 V240 H0z" />{STARS.map((p, n) => <circle key={n} class="cv-0" cx={p.x} cy={p.y * 0.8} r={0.8 + p.k * 1.8} opacity={0.45 + p.k * 0.5} />)}<path class="cv-0" d="M578 40 a34 34 0 1 0 34 46 a28 28 0 1 1 -34 -46z" /></>;
    case "party": return <><path class="cv-line" d="M-10 30 Q180 96 360 44 T730 40" />{[30, 92, 154, 216, 278, 340, 402, 464, 526, 588, 650].map((x, n) => { const y = 30 + 40 * Math.sin((x / 360) * Math.PI) * (x < 360 ? 0.72 : 0.1) + (x > 330 ? 6 : 6); return <path key={x} d={`M${x} ${y} h34 l-17 32z`} style={{ fill: `var(--peer-${n % 8})` }} />; })}<Confetti /></>;
    case "city": return <><circle cx="130" cy="70" r="30" class="cv-40" />{TOWERS.map(([x, w, h], n) => <rect key={x} class={n % 2 ? "cv-50" : "cv-30"} x={x} y={240 - h - 34} width={w} height={h + 34} rx="3" />)}{TOWERS.flatMap(([x, , h], n) => [0, 1, 2].map((k) => <rect key={`${x}${k}`} class="cv-0" x={x + 10 + (n % 3) * 6} y={240 - h - 20 + k * 20} width="7" height="9" rx="1" opacity=".75" />))}<rect class="cv-80" y="222" width="720" height="18" /></>;
    case "waves": return <>{[["cv-30", 60], ["cv-40", 104], ["cv-60", 148], ["cv-80", 194]].map(([c, y], n) => <path key={y} class={String(c)} d={`M0 ${y} C${120 + n * 40} ${Number(y) - 54} ${220 + n * 30} ${Number(y) + 44} 380 ${Number(y) - 4} S${620 - n * 20} ${Number(y) - 40} 720 ${Number(y) + 10} V240 H0z`} />)}</>;
  }
}

export function Drawn({ kind, today }: { kind: Kind; /** The day is here. */ today?: boolean }) {
  return <svg class="cd-art" viewBox="0 0 720 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect class="cv-15" width="720" height="240" /><Scene kind={kind} />{today && kind !== "party" && <Confetti />}</svg>;
}
/** Nothing here says more than the words under it do. */
export function CoverArt({ row, today }: { row: Row; today?: boolean }) {
  const photo = usePhoto(row.photo);
  return photo ? <img class="cd-art" src={photo} alt="" /> : row.photo && photo === null ? <div class="cd-art" /> : <Drawn kind={row.cover ?? usualCover(row)} today={today} />;
}
export { COVERS };
