// The pictures on Start: each starter's app drawn small, as it might look once it is made, so a person sees what they would get
// before they read about it. Plain shapes and words in one SVG each, coloured by the kit's tokens (StarterPictures.css), so
// nothing is loaded and they are right in light and dark. They are looks only: hidden from a screen reader, which hears the
// starter's name and what it gives instead.
import type { ComponentChildren, JSX } from "preact";
import type { StarterPictureName } from "../core/examples";
import "./StarterPictures.css";

/** The paper every picture is drawn on, in its own units; the card scales it. */
const W = 240, H = 160, EDGE = 16;

type Hue = "h0" | "h1" | "h2" | "h4" | "h5" | "h6" | "h7";

/** Words in a picture. `b` is the weight of a title. */
function T({ x, y, s = 7.5, b, end, mid, class: cls, children }: { x: number; y: number; s?: number; b?: boolean; end?: boolean; mid?: boolean; class?: string; children: ComponentChildren }) {
  return <text x={x} y={y} font-size={s} font-weight={b ? 600 : 400} text-anchor={end ? "end" : mid ? "middle" : "start"} class={cls}>{children}</text>;
}

/** A small rounded label in a hue, as wide as it is told to be, since a drawing cannot measure its words. */
function Tag({ x, y, w, hue, children }: { x: number; y: number; w: number; hue: Hue; children: string }) {
  return <g class={hue}><rect class="tint" x={x} y={y} width={w} height={11} rx={5.5} /><T x={x + w / 2} y={y + 7.9} s={6.3} b mid class="hue">{children}</T></g>;
}

/** The app's own top row: its name, and its one main button. */
function Head({ title, act, w }: { title: string; act: string; w: number }) {
  return (
    <>
      <T x={EDGE} y={23.5} s={11} b>{title}</T>
      <rect class="solid" x={W - EDGE - w} y={12} width={w} height={16} rx={5} />
      <T x={W - EDGE - w / 2} y={22.5} s={6.8} b mid class="on">{act}</T>
    </>
  );
}

const Rule = ({ y }: { y: number }) => <path class="line" d={`M${EDGE} ${y}H${W - EDGE}`} />;

/** Project tracker: each project a bar on a timeline, with today marked. */
function Tracker() {
  const rows: [string, number, number, Hue][] = [["Website refresh", 84, 58, "h6"], ["Office move", 104, 46, "h4"], ["Hiring plan", 128, 44, "h2"], ["Partner launch", 150, 62, "h7"], ["Audit", 180, 40, "h1"]];
  return (
    <>
      <Head title="Project tracker" act="New project" w={50} />
      {["Mon", "Tue", "Wed", "Thu", "Fri"].map((d, i) => <T key={d} x={98 + i * 28} y={43} s={6} mid class="mut">{d}</T>)}
      {rows.map(([name, x, w, hue], i) => {
        const y = 48 + i * 21;
        return (
          <g key={name} class={hue}>
            <Rule y={y} />
            <T x={EDGE} y={y + 13.2} s={7.3} b>{name}</T>
            <rect class="tint" x={x} y={y + 4.5} width={w} height={12} rx={3.5} />
            <rect class="solid" x={x} y={y + 4.5} width={2.6} height={12} rx={1.3} />
          </g>
        );
      })}
      <path class="rule" d="M140 48V153" stroke-width={0.9} stroke-dasharray="2 2" />
    </>
  );
}

/** Request desk: what was asked, who has it, and how far it is. */
function Desk() {
  const rows: [string, string, string, string, Hue][] = [["LA", "Laptop for new joiner", "Asha", "Doing", "h1"], ["BA", "Badge not working", "Ben", "New", "h0"], ["PR", "Projector in room 4", "Chen", "Waiting", "h4"], ["TR", "Travel approval", "Dara", "Done", "h2"], ["DE", "Desk move", "Eva", "New", "h0"]];
  return (
    <>
      <Head title="Request desk" act="New request" w={52} />
      {rows.map(([mark, what, who, state, hue], i) => {
        const y = 37 + i * 23.4;
        return (
          <g key={mark} class={hue}>
            {i > 0 && <Rule y={y} />}
            <rect class="tint" x={EDGE} y={y + 4.7} width={14} height={14} rx={4} />
            <T x={EDGE + 7} y={y + 14} s={6} b mid class="hue">{mark}</T>
            <T x={36} y={y + 14.4} b>{what}</T>
            <T x={151} y={y + 14.4} s={7} class="mut">{who}</T>
            <Tag x={W - EDGE - 36} y={y + 6.2} w={36} hue={hue}>{state}</Tag>
          </g>
        );
      })}
    </>
  );
}

/** Team leave: a month, with each person's days away as one coloured run. */
function Leave() {
  const cw = (W - 2 * EDGE) / 7, top = 47, rh = 26;
  const away: [string, number, number, number, Hue][] = [["Asha", 0, 3, 3, "h5"], ["Ben", 1, 1, 2, "h7"], ["Chen", 2, 1, 4, "h4"], ["Dara", 3, 3, 2, "h6"]];
  return (
    <>
      <Head title="Team leave" act="Ask for leave" w={52} />
      {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <T key={i} x={EDGE + cw * i + 5} y={43} s={6} class="mut">{d}</T>)}
      <rect class="box" x={EDGE} y={top} width={cw * 7} height={rh * 4} rx={5} />
      <rect class="wash" x={EDGE + cw * 5} y={top} width={cw * 2} height={rh * 4} />
      <path class="line" d={[1, 2, 3].map((r) => `M${EDGE} ${top + rh * r}h${cw * 7}`).join("") + [1, 2, 3, 4, 5, 6].map((c) => `M${EDGE + cw * c} ${top}v${rh * 4}`).join("")} />
      <circle class="solid" cx={EDGE + cw + 7.2} cy={top + rh + 6.7} r={5} />
      {Array.from({ length: 28 }, (_, i) => <T key={i} x={EDGE + cw * (i % 7) + 7.2} y={top + rh * Math.floor(i / 7) + 9} s={6} mid b={i === 8} class={i === 8 ? "on" : "mut"}>{i + 1}</T>)}
      {away.map(([who, row, from, days, hue]) => (
        <g key={who} class={hue}>
          <rect class="under" x={EDGE + cw * from + 2} y={top + rh * row + 13} width={cw * days - 4} height={10.5} rx={3.5} />
          <rect class="tint" x={EDGE + cw * from + 2} y={top + rh * row + 13} width={cw * days - 4} height={10.5} rx={3.5} />
          <rect class="solid" x={EDGE + cw * from + 2} y={top + rh * row + 13} width={2.6} height={10.5} rx={1.3} />
          <T x={EDGE + cw * from + 8} y={top + rh * row + 20.7} s={6.3} b class="hue">{who}</T>
        </g>
      ))}
    </>
  );
}

/** Meeting follow-ups: a list to tick off, with who and when. */
function FollowUps() {
  const rows: [string, string, boolean][] = [["Send the budget draft", "Asha, today", true], ["Book the review room", "Ben, today", true], ["Share the test results", "Chen, Thursday", false], ["Ask legal about the lease", "Dara, Friday", false], ["Write the summary", "Eva, Friday", false]];
  return (
    <>
      <Head title="Meeting follow-ups" act="Add" w={28} />
      {rows.map(([what, when, done], i) => {
        const y = 37 + i * 23.4;
        return (
          <g key={what}>
            {i > 0 && <Rule y={y} />}
            <rect class={done ? "solid" : "box"} x={EDGE + 0.5} y={y + 6.2} width={11} height={11} rx={3.2} />
            {done && <path class="tick" d={`M${EDGE + 3.3} ${y + 11.9}l2 2l3.6 -4`} stroke-width={1.5} stroke-linecap="round" stroke-linejoin="round" />}
            <T x={34} y={y + 14.4} s={7.8} b={!done} class={done ? "done" : undefined}>{what}</T>
            <T x={W - EDGE - 5} y={y + 14.4} s={7} end class="mut">{when}</T>
          </g>
        );
      })}
    </>
  );
}

/** Customer list: customers by stage, each with its next step. */
function Customers() {
  const cols: [string, Hue, [string, string, Hue][]][] = [
    ["New", "h1", [["Northwind", "Call Monday", "h0"], ["Litware", "Send a quote", "h6"]]],
    ["Talking", "h4", [["Contoso", "Meet Tuesday", "h5"], ["Fabrikam", "Show a demo", "h7"]]],
    ["Won", "h2", [["Tailspin", "Say thanks", "h1"]]],
  ];
  const cw = 65, step = 71.5;
  return (
    <>
      <Head title="Customer list" act="New customer" w={57} />
      {cols.map(([stage, hue, cards], c) => {
        const x = EDGE + c * step;
        return (
          <g key={stage}>
            <rect class="wash" x={x} y={37} width={cw} height={112} rx={6} />
            <circle class={`solid ${hue}`} cx={x + 9} cy={47} r={2.4} />
            <T x={x + 15} y={49.6} s={7} b>{stage}</T>
            <T x={x + cw - 7} y={49.6} s={7} end class="mut">{String(cards.length)}</T>
            {cards.map(([name, next, who], r) => {
              const y = 56 + r * 44;
              return (
                <g key={name}>
                  <rect class="card" x={x + 4} y={y} width={cw - 8} height={40} rx={4.5} />
                  <T x={x + 10} y={y + 12} s={7.2} b>{name}</T>
                  <T x={x + 10} y={y + 21} s={6.3} class="mut">{next}</T>
                  <circle class={`solid ${who}`} cx={x + 13.5} cy={y + 31} r={3.5} />
                  <rect class="bar" x={x + 20.5} y={y + 29.6} width={22} height={2.8} rx={1.4} />
                </g>
              );
            })}
          </g>
        );
      })}
    </>
  );
}

/** Decision log: each decision a card with its reason and where it stands. */
function Decisions() {
  const cards: [string, string, string, number, Hue][] = [["One supplier", "Cheaper by a fifth", "Agreed", 32, "h2"], ["Four day support", "Fewer late nights", "Trying", 29, "h4"], ["Close the old site", "Nobody used it", "Agreed", 32, "h2"], ["New logo", "Wait for the launch", "Open", 26, "h1"]];
  const cw = 100, ch = 53;
  return (
    <>
      <Head title="Decision log" act="New decision" w={55} />
      {cards.map(([what, why, state, w, hue], i) => {
        const x = EDGE + (i % 2) * (cw + 8), y = 37 + Math.floor(i / 2) * (ch + 7);
        return (
          <g key={what}>
            <rect class="card" x={x} y={y} width={cw} height={ch} rx={6} />
            <T x={x + 9} y={y + 15} s={8} b>{what}</T>
            <T x={x + 9} y={y + 25.5} s={6.8} class="mut">{why}</T>
            <Tag x={x + 8.5} y={y + 34.5} w={w} hue={hue}>{state}</Tag>
          </g>
        );
      })}
    </>
  );
}

const PICTURES: Readonly<Record<StarterPictureName, () => JSX.Element>> = { tracker: Tracker, desk: Desk, leave: Leave, follow: FollowUps, customers: Customers, decisions: Decisions };

/** A starter's picture on its card. The outer box holds the fan's tilt and stays still; the inner one lifts. */
export function StarterPicture({ name }: { name: StarterPictureName }) {
  const Picture = PICTURES[name];
  return (
    <span class="bd-start-tilt" aria-hidden="true">
      <span class="bd-start-pic"><svg viewBox={`0 0 ${W} ${H}`} focusable="false" aria-hidden="true"><Picture /></svg></span>
    </span>
  );
}
