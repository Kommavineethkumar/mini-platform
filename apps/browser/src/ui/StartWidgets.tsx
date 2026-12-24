// One row of the person's Dashboard widgets under the new tab page's tiles, drawn by the kit's widget renderer. Quiet: no row
// at all when there is nothing to show, one "Open Dashboard" link beside it when there is. When the Dashboard has widgets but none
// is fresh, the row explains why and offers the Dashboard, never old numbers.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { GlanceBody, HiddenBody, Icon, RedactedBody, useCountdown, WidgetBody, WidgetCard, type WgActions, type WgData } from "@mini/kit";
import { widgetPreset, type AudienceContext, type RedactedWidget } from "@mini/types";
import { mini } from "../mini";
import { settings } from "../state";
import { StartClosed } from "./StartClosed";
import { StartProject } from "./StartProject";
import { StartSlash } from "./StartSlash";
import { DASHBOARD_APP, loadStartWidgets, START_WIDGETS_MAX_AGE_MS, startWidgets, startWidgetsContextChanged, startWidgetsEpoch, startWidgetsHere, startWidgetsStaleHere, type StartWidgetCard } from "../startWidgets";

/** Who is looking (Presenting, a locked screen), so a card redraws when it changes. */
const audience = signal<AudienceContext>({});
let wired = false;
function wireAudience(): void {
  if (wired) return;
  wired = true;
  audience.value = mini.audience ?? {};
  mini.on?.("audience", (a: AudienceContext) => { audience.value = a; });
  mini.on?.("context", startWidgetsContextChanged); // a workspace switch: the old workspace's cards go, the new one's are asked for
}

/** Open a view the way the Dashboard's `store.open` does (the shell picks where), and say so when it cannot. */
function open(target: Parameters<typeof mini.ui.openView>[0], what: string): void {
  try { mini.ui.openView(target); } catch (e) { mini.ui.toastError(e instanceof Error && e.message ? e.message : `Couldn't open ${what}. Try again.`); }
}

const act: WgActions = {
  // A card opens the thing it shows, the way the Dashboard's does. Its buttons are not here: the Browser runs no one else's actions.
  open: (t) => open({ app: t.app, view: t.view ?? "main", params: t.params }, "that"),
};

const hiddenText = (why?: string) => (why === "presenting" ? "Hidden while presenting" : why === "locked" ? "Hidden while locked" : "Hidden");

type Item = { title?: string; redacted?: boolean };

/** One widget at the level the audience allows: `mini.redactWidget` decides, this only draws what it returns. */
function Body({ w }: { w: StartWidgetCard }) {
  void audience.value; // subscribe: `mini.redactWidget` reads the current audience
  const r: RedactedWidget = mini.redactWidget(useCountdown(w.data), w.privacy, "dashboard"); // the time left is right at every level
  if (r.level === "hidden") return <HiddenBody text={hiddenText(r.limitedBy)} />;
  if (r.level === "glance") return r.glance?.text ? <GlanceBody text={r.glance.text} icon={r.glance.icon} tint={r.glance.tint} /> : <HiddenBody text={hiddenText(r.limitedBy)} />;
  const d = (r.data ?? {}) as Record<string, unknown>;
  if (r.level === "full") return <WidgetBody data={d as unknown as WgData} size="s" act={r.interactive ? act : undefined} />;
  const items = Array.isArray(d.items) ? (d.items as Item[]) : [];
  const where = r.limitedBy === "locked" ? "locked" : "presenting";
  return <RedactedBody lines={items.length ? items.map((it) => (it.redacted || !it.title ? {} : { text: it.title })) : [{}, {}, {}]} note={`Hidden while ${where}`} rows={3} />;
}

/** The row, or nothing. Not shown in a private tab (what the Dashboard holds is not for a page that promises to leave no trace) or an agent's tab (a page the agent can read does not carry the person's Dashboard; the caller passes both as `privateTab`), nor once the setting is off, even on a page already open. */
export function StartWidgets({ privateTab }: { privateTab: boolean }) {
  return <><StartProject privateTab={privateTab} /><StartClosed privateTab={privateTab} /><DashboardRow privateTab={privateTab} /><StartSlash /></>;
}

function DashboardRow({ privateTab }: { privateTab: boolean }) {
  const on = settings.value.startWidgets !== false;
  const epoch = startWidgetsEpoch.value;
  useEffect(() => { if (!privateTab && on) { wireAudience(); void loadStartWidgets(); } }, [privateTab, on, epoch]);
  const [expiryCheck, setExpiryCheck] = useState(0);
  const cards = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const expiryFocus = useRef<{ from: HTMLElement; workspace?: string; epoch: number }>();
  const now = Date.now();
  const state = startWidgets.value;
  const cached = privateTab || !on ? [] : startWidgetsHere(state);
  const widgets = cached.filter(w => now - w.at <= START_WIDGETS_MAX_AGE_MS);
  const nextExpiry = Math.min(...widgets.map(w => Math.floor(w.at + START_WIDGETS_MAX_AGE_MS) + 1));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const check = () => {
      const row = cards.current;
      const doc = row?.ownerDocument;
      const from = doc?.activeElement;
      expiryFocus.current = doc?.hasFocus() && from instanceof HTMLElement && row?.contains(from)
        ? { from, workspace: state.workspace, epoch } : undefined;
      setExpiryCheck(n => n + 1);
    };
    // One local expiry at a time; it never refreshes the Dashboard.
    const timer = setTimeout(check, Math.max(0, Math.min(0x7fffffff, nextExpiry - Date.now())));
    const visible = () => { if (!document.hidden && Date.now() >= nextExpiry) check(); };
    document.addEventListener("visibilitychange", visible);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [nextExpiry, expiryCheck, epoch, state.workspace]);
  useLayoutEffect(() => {
    const focus = expiryFocus.current;
    expiryFocus.current = undefined;
    if (!focus || privateTab || !on || focus.epoch !== epoch || focus.workspace !== mini.context?.workspace || focus.from.isConnected) return;
    // A focused widget that expired has gone, but its Dashboard button still belongs to this same page and workspace.
    const doc = focus.from.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === doc.body) openButton.current?.focus({ preventScroll: true });
  }, [expiryCheck, epoch, privateTab, on]);
  if (privateTab || !on) return null;
  const openDashboard = () => open({ app: DASHBOARD_APP, view: "main", slot: "full-page" }, "the Dashboard");
  if (!widgets.length) {
    // Locally expired cards are also known stale, even if Dashboard sent them before they expired.
    if (!cached.length && !startWidgetsStaleHere(state)) return null;
    return (
      <section class="start-picks start-widgets" aria-label="Your Dashboard">
        <div class="start-picks-head">
          <span class="start-note">Widgets are out of date here.</span>
          <button ref={openButton} type="button" class="start-link" onClick={openDashboard}>
            Open Dashboard <Icon name="right" size={12} />
          </button>
        </div>
      </section>
    );
  }
  return (
    <section class="start-picks start-widgets" aria-label="Your Dashboard">
      <div class="start-picks-head">
        <span />
        <button ref={openButton} type="button" class="start-link" onClick={openDashboard}>
          Open Dashboard <Icon name="right" size={12} />
        </button>
      </div>
      <div ref={cards} class="start-widgets-row">
        {widgets.map((w) => <WidgetCard key={w.id} size="s" title={w.title} body={<Body w={w} />} label={w.title} style={w.style} preset={widgetPreset(w.style?.preset)} />)}
      </div>
    </section>
  );
}
