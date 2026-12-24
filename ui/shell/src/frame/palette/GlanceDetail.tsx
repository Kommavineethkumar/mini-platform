// Beside the list for the launcher's answer about the days ahead (palette/glance.ts): the day as a small agenda, and what
// can be done with it.
import { Button, textPx } from "@mini/kit";
import type { AgendaLine, GlanceData } from "./glance";
import "./glance.css";

const SAID: Record<NonNullable<AgendaLine["is"]>, string> = { over: "Over", late: "", now: "Now", free: "" };

export function GlanceDetail({ data, onRun, onJoin }: { data: GlanceData; onRun: () => void; onJoin: () => void }) {
  if (data.glance === "reminder") return null; // NextDetail.tsx
  if (data.glance !== "sum") {
    return <div class="muted" style={{ fontSize: textPx(12.5) }}>{data.glance === "date" ? `Opens it in ${data.open.name}.` : data.glance === "gap" ? `Opens this day in ${data.open.name}.` : "Joins the call of this event."}</div>;
  }
  const { agenda, open, join } = data;
  return (
    <div class="pal-glance">
      {agenda.parts.map((p, i) => (
        <section key={i} aria-label={p.heading ?? "The day"}>
          {p.heading && <h3>{p.heading}</h3>}
          {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops the list from a list drawn without its own marks */}
          <ul role="list">
            {p.lines.map((l, k) => (
              <li key={k} data-is={l.is}>
                <span class="pal-glance-when num">{l.when}</span>
                <span class="pal-glance-what"><span dir="auto">{l.what}</span>{(l.more || (l.is && SAID[l.is])) && <span class="pal-glance-more">{[l.is && SAID[l.is], l.more].filter(Boolean).join(" · ")}</span>}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {agenda.says.map((s) => <p key={s}>{s}</p>)}
      <div class="pal-glance-acts">
        {join && <Button kind="primary" size="sm" icon="present" onClick={onJoin}>Join</Button>}
        {open && <Button kind={join ? undefined : "primary"} size="sm" onClick={onRun}>Open {open.name}</Button>}
      </div>
    </div>
  );
}
