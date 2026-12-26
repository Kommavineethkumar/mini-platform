// Every widget of one app (or of all) at each of its sizes, drawn from its manifest preview as an interactive card, in light and
// dark side by side. For looking at a widget while changing it; not part of the shipped bundle.
// Query: ?app=dev.mini.notes  (part of the app id; empty: every app)   ?widget=recent   ?only=dark|light
//        ?real  what the host answered with an ordinary week in it, instead of the previews: real.json beside this file, which
//               OUT=ui/shell/lab/widgets/real.json node tools/e2e/widgets-everyday.e2e.mjs --binary … writes (never committed)
//        ?line=1  a state line under each, as on a Dashboard tile that could not be refreshed
//        ?bare  without its rows and days, and ?bare=act with one button: a ring alone in a small card
//        ?scale=1.3  Mini's text size (--text-scale)   ?from=0&count=8  only these widgets
import { render } from "preact";
import "@mini/kit";
import "../../src/styles.css";
import { WidgetCard, WidgetStateLine, sampleNow, type WgData, type WgPreset, type WgSize } from "@mini/kit";
import { WIDGET_PRESETS } from "@mini/types";
import { WidgetView } from "../../src/frame/WidgetView";

interface LabWidget { id: string; title: string; sizes?: WgSize[]; preview?: WgData }
const q = new URLSearchParams(location.search);
const manifests = import.meta.glob("../../../../apps/*/manifest.json", { eager: true, import: "default" }) as Record<string, { id: string; name: string; widgets?: LabWidget[] }>;
const real = q.has("real") ? ((await (await fetch("./real.json")).json()) as { widgets: Record<string, { data?: WgData }> }).widgets : null;
if (q.get("scale")) document.documentElement.style.setProperty("--text-scale", q.get("scale"));
const from = Number(q.get("from") ?? 0), count = Number(q.get("count") ?? 100);
const rows = Object.values(manifests).filter((m) => m.id.includes(q.get("app") ?? "")).flatMap((m) => (m.widgets ?? []).filter((w) => !q.get("widget") || w.id === q.get("widget")).map((w) => ({ m, w: real ? { ...w, preview: real[`${m.id}/${w.id}`]?.data } : w }))).slice(from, from + count);
const W: Record<WgSize, [number, number]> = { s: [172, 158], m: [360, 158], l: [360, 332], xl: [740, 332] };
const act = { open: () => {}, run: () => new Promise<boolean>((r) => setTimeout(() => r(true), 400)),
  // A pasted list whose lines with "no" in them are refused, to see what the box says then.
  runMany: async (list: { input?: unknown }[]) => list.map((a) => (/\bno\b/i.test(JSON.stringify(a.input)) ? "The board is read only." : null)) };

const Side = ({ dark }: { dark: boolean }) => (
  <div class={dark ? "mini dark" : "mini"} style={{ background: "var(--desk)", color: "var(--ink)", padding: "16px" }}>
    {rows.map(({ m, w }) => (
      <section key={`${m.id}/${w.id}`} style={{ marginBottom: "18px" }}>
        <div style={{ fontSize: "12px", color: "var(--muted)", margin: "0 0 6px" }}>{m.name} · {w.title}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "flex-start" }}>
          {(w.sizes ?? ["m"]).map((s) => (
            <div key={s} style={{ width: `${W[s][0]}px`, height: `${W[s][1]}px`, display: "grid" }}>
              <WidgetCard size={s} title={w.title} data={w.preview && (real ? w.preview : sampleNow(q.has("bare") ? { ...w.preview, items: undefined, actions: q.get("bare") === "act" ? [{ id: "x", label: "Pause" }] : undefined, days: undefined } : w.preview))} preset={WIDGET_PRESETS[0] as WgPreset} act={act}
                footer={q.has("line") ? <WidgetStateLine icon="warn" tone="danger" text="Couldn't refresh: the portal did not answer." action={{ label: "Retry", onClick: () => {} }} /> : undefined} />
            </div>
          ))}
          <div class="sw wg-themed" style={{ width: "228px" }}>{w.preview && <WidgetView data={w.preview as never} rows={4} interactive onOpen={act.open} onAction={act.run} onMany={act.runMany} />}</div>
        </div>
      </section>
    ))}
  </div>
);
render(<>{q.get("only") !== "dark" && <Side dark={false} />}{q.get("only") !== "light" && <Side dark />}</>, document.getElementById("root") as HTMLElement);
