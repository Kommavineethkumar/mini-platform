// The cards on Start for ideas made from the apps on this Mini (core/appIdeas.ts), beside the starters and in their look. The
// drawing shows the shape of the app and the names of the apps it reads; its rows are plain bars, since nothing of the person's is read.
import { Icon } from "@mini/kit";
import { type OfferedIdea, usesLine } from "../core/appIdeas";

const BARS = [70, 52, 62, 40];

function Panel({ x, w, name, hue }: { x: number; w: number; name: string; hue: string }) {
  return (
    <g class={hue}>
      <rect class="card" x={x} y={37} width={w} height={107} rx={6} />
      <text x={x + 10} y={52} font-size={7.5} font-weight={600} class="hue">{name}</text>
      {BARS.map((part, i) => (
        <g key={part}>
          <rect class="tint" x={x + 10} y={62 + i * 19} width={10} height={10} rx={3} />
          <rect class="bar" x={x + 26} y={64.5 + i * 19} width={((w - 36) * part) / 70} height={5} rx={2.5} />
        </g>
      ))}
    </g>
  );
}

function Drawing({ idea }: { idea: OfferedIdea }) {
  const [first = "", second = first] = idea.apps;
  return (
    <>
      <text x={16} y={23.5} font-size={11} font-weight={600}>{idea.label}</text>
      {idea.look === "beside" ? <><Panel x={16} w={100} name={first} hue="h6" /><Panel x={124} w={100} name={second} hue="h5" /></>
        : idea.look === "list" ? <Panel x={16} w={208} name={first} hue="h6" />
          : [0, 1, 2, 3, 4, 5].map((i) => (
              <g key={i} class={["h6", "h5", "h2", "h7", "h4", "h1"][i]}>
                <rect class="tint" x={16 + (i % 3) * 71} y={37 + Math.floor(i / 3) * 56} width={66} height={51} rx={6} />
                <rect class="solid" x={24 + (i % 3) * 71} y={74 + Math.floor(i / 3) * 56} width={i % 2 ? 24 : 34} height={5} rx={2.5} />
              </g>
            ))}
    </>
  );
}

export function AppIdeaCard({ idea, onPick }: { idea: OfferedIdea; onPick: (from: HTMLElement) => void }) {
  const id = `bd-idea-${idea.label.replace(/\W+/g, "-")}`;
  return (
    <li>
      <button type="button" class="bd-start-card" title={idea.text} onClick={(e) => onPick(e.currentTarget)} aria-labelledby={id} aria-describedby={`${id}-uses`}>
        <span class="bd-start-tilt" aria-hidden="true">
          <span class="bd-start-pic"><svg viewBox="0 0 240 160" focusable="false" aria-hidden="true"><Drawing idea={idea} /></svg></span>
        </span>
        <span class="bd-start-card-name"><span class="bd-start-card-icon"><Icon name={idea.icon} size={12} /></span><span id={id}>{idea.label}</span></span>
        <span id={`${id}-uses`} class="bd-start-card-gives muted small">{usesLine(idea.apps)}</span>
      </button>
    </li>
  );
}
