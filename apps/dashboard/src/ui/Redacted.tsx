// AK9: what a widget looks like when someone else may be looking (Presenting mode, the lock screen, a team view). Every widget
// output from another app goes through `mini.redactWidget` (the shared redaction function, the same rules as the shell and host)
// before it is drawn; this file only draws what that function returns: the data at `full` / `redacted`, the glance at `glance`,
// a quiet card at `hidden`. Actions are inert unless the function says `interactive`.
import { signal } from "@preact/signals";
import { Icon } from "@mini/kit";
import type { AudienceContext, RedactedWidget } from "@mini/types";
import { mini } from "@mini/sdk";
import { normalizeWidgetData } from "../core/data";
import type { WidgetData } from "../core/types";
import { WidgetView, type Actions } from "./render";

/** The shell's current audience (CONTRACT § 5 `audience`), as a signal so cards redraw when Presenting is switched. */
export const audience = signal<AudienceContext>({});
let wired = false;
export function wireAudience(): void {
  if (wired) return;
  wired = true;
  audience.value = mini.audience;
  mini.on("audience", (a) => { audience.value = a; });
}

const NOOP: Actions = { open: () => {}, run: async () => false };

/** The redaction of one widget's data for the current audience (`surface: "dashboard"`). */
export function redact(data: unknown, privacy: string | undefined): RedactedWidget {
  return mini.redactWidget(data, privacy, "dashboard");
}

function Bars({ n, note }: { n: number; note?: string }) {
  return (
    <div class="rd" role="img" aria-label={note ?? "Hidden"}>
      {Array.from({ length: Math.max(1, Math.min(n, 5)) }, (_, i) => <span key={i} class="rd-bar" style={{ width: `${i % 2 ? 62 : 84}%` }} />)}
      {note && <span class="rd-note">{note}</span>}
    </div>
  );
}

function Hidden({ why }: { why?: string }) {
  return <div class="rd-hidden" role="status"><Icon name="eyeoff" size={16} /><span>{why === "presenting" ? "Hidden while presenting" : why === "locked" ? "Hidden while locked" : "Hidden"}</span></div>;
}

type Item = { title?: string; subtitle?: string; redacted?: boolean; icon?: string };

/** A widget at the level the audience allows. `data` is the normalized `WidgetData`; `privacy` is the widget's `privacy`. */
export function AudienceView({ data, privacy, act }: { data: WidgetData; privacy: string | undefined; act: Actions }) {
  void audience.value; // subscribe: `mini.redactWidget` reads the current audience
  const r = redact(data, privacy);
  if (r.level === "hidden") return <Hidden why={r.limitedBy} />;
  if (r.level === "glance") {
    const g = r.glance;
    return g?.text ? <div class="rd-glance" data-tint={g.tint}>{g.icon && <Icon name={g.icon} size={16} />}<span>{g.text}</span></div> : <Hidden why={r.limitedBy} />;
  }
  const d = r.data ?? {};
  if (r.level === "full") return <WidgetView data={normalizeWidgetData(d)} act={r.interactive ? act : NOOP} />;
  // redacted: lines for items (a bar where one is private), the unmarked body drawn as usual, bars when nothing is left.
  const items = Array.isArray(d.items) ? (d.items as Item[]) : [];
  const count = typeof d.count === "number" ? d.count : items.length;
  const note = count ? `${count} ${count === 1 ? "item" : "items"}, hidden while ${r.limitedBy === "locked" ? "locked" : "presenting"}` : `Hidden while ${r.limitedBy === "locked" ? "locked" : "presenting"}`;
  if (items.length) {
    return (
      <div class="rd" role="list" aria-label={note}>
        {items.slice(0, 8).map((it, i) => it.redacted || !it.title
          ? <span key={i} class="rd-bar" role="listitem" aria-label="Hidden" style={{ width: `${i % 2 ? 62 : 84}%` }} />
          : <div key={i} class="rd-line" role="listitem">{it.title}</div>)}
        <span class="rd-note">{note}</span>
      </div>
    );
  }
  const body = { ...d } as Record<string, unknown>;
  delete body.redacted; delete body.count;
  const shown = body.kind === "metric" ? body.value !== undefined : body.kind === "chart" ? !!body.series : body.kind === "table" ? !!body.rows : body.kind === "markdown" ? !!body.markdown : body.kind === "progress" ? !!body.progress : false;
  return shown ? <WidgetView data={normalizeWidgetData(body)} act={NOOP} /> : <Bars n={3} note={note} />;
}
