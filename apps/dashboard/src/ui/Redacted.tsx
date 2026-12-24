// AK9: what a widget looks like when someone else may be looking (Presenting mode, the lock screen, a team view). Every widget
// output from another app goes through `mini.redactWidget` (the shared redaction function, the same rules as the shell and host)
// before it is drawn; this file only draws what that function returns: the data at `full` / `redacted`, the glance at `glance`,
// a quiet card at `hidden`. Actions are inert unless the function says `interactive`.
import { signal } from "@preact/signals";
import { GlanceBody, HiddenBody, RedactedBody, useCountdown, type WgSize } from "@mini/kit";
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

/** Whether everything of this privacy may show now: not while presenting or locked. Read `audience.value` to be drawn again. */
export const showsAll = (privacy: string | undefined): boolean => redact({ kind: "list", items: [] }, privacy).level === "full";

const hiddenText = (why?: string) => (why === "presenting" ? "Hidden while presenting" : why === "locked" ? "Hidden while locked" : "Hidden");

type Item = { title?: string; subtitle?: string; redacted?: boolean; icon?: string };

/** A widget at the level the audience allows. `data` is the normalized `WidgetData`; `privacy` is the widget's `privacy`. */
export function AudienceView({ data, privacy, act, size }: { data: WidgetData; privacy: string | undefined; act: Actions; size?: WgSize }) {
  void audience.value; // subscribe: `mini.redactWidget` reads the current audience
  const r = redact(useCountdown(data), privacy);
  if (r.level === "hidden") return <HiddenBody text={hiddenText(r.limitedBy)} />;
  if (r.level === "glance") {
    const g = r.glance;
    return g?.text ? <GlanceBody text={g.text} icon={g.icon} tint={g.tint} /> : <HiddenBody text={hiddenText(r.limitedBy)} />;
  }
  const d = r.data ?? {};
  if (r.level === "full") return <WidgetView data={normalizeWidgetData(d)} act={r.interactive ? act : NOOP} size={size} />;
  // redacted: lines for items (a bar where one is private), the unmarked body drawn as usual, bars when nothing is left.
  const items = Array.isArray(d.items) ? (d.items as Item[]) : [];
  const count = typeof d.count === "number" ? d.count : items.length;
  const where = r.limitedBy === "locked" ? "locked" : "presenting";
  const note = count ? `${count} ${count === 1 ? "item" : "items"}, hidden while ${where}` : `Hidden while ${where}`;
  if (items.length) return <RedactedBody lines={items.map((it) => (it.redacted || !it.title ? {} : { text: it.title }))} note={note} rows={8} />;
  const body = { ...d } as Record<string, unknown>;
  delete body.redacted; delete body.count;
  const shown = body.kind === "metric" ? body.value !== undefined : body.kind === "chart" ? !!body.series : body.kind === "table" ? !!body.rows : body.kind === "markdown" ? !!body.markdown : body.kind === "progress" ? !!body.progress : false;
  return shown ? <WidgetView data={normalizeWidgetData(body)} act={NOOP} size={size} /> : <RedactedBody lines={[{}, {}, {}]} note={note} />;
}
