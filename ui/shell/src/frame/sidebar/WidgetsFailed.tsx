// Several of the block's widgets could not be refreshed, which has one cause more often than not (Mini's own process restarting, a portal
// that is offline): one line for the block with one Retry. Each card then only says how old it is. The line goes by itself.
import { useEffect, useRef, useState } from "preact/hooks";
import { readWidget, widgetNow, widgetStates } from "../../state/widgets";
import { instanceKey, oldWords, plainError, type SidebarWidget, type StatusLine } from "../../state/widgetsModel";
import { widgetTakenBy } from "../../state/widgetsTaken";
import type { WidgetState } from "@mini/types";

/** From this many on it is said once for all of them. */
const TOGETHER = 2;
const stateOf = (w: SidebarWidget) => widgetStates.value[instanceKey(w.app, w.widget, w.input)];
/** One that stopped for an area the person took back says that itself. */
const failed = (w: SidebarWidget): boolean => stateOf(w)?.status === "error" && !widgetTakenBy(w);

/** Why, in words a person can read; "" when only the program knows. */
const reasonOf = (w: SidebarWidget): string => { const st = stateOf(w); return st?.status === "error" ? plainError(st.error) ?? "" : ""; };

/**
 * The widgets that are said together: the most that failed for one and the same reason. None while only one could not be refreshed, and
 * one with a reason of its own ("... has not been allowed to use ...") keeps saying it on its card. Read in a component.
 */
export function failedTogether(list: readonly SidebarWidget[]): SidebarWidget[] {
  const by = new Map<string, SidebarWidget[]>();
  for (const w of list.filter(failed)) by.set(reasonOf(w), [...(by.get(reasonOf(w)) ?? []), w]);
  const most = [...by.values()].reduce<SidebarWidget[]>((a, b) => (b.length > a.length ? b : a), []);
  return most.length >= TOGETHER ? most : [];
}
/** What the card of one of them still says: how old it is. */
export function ageLine(st: WidgetState | undefined): StatusLine | null {
  const old = oldWords(st, widgetNow.value);
  return old ? { tone: "info", text: `Updated ${old}`, brief: old } : null;
}

export function WidgetsFailed({ list }: { list: readonly SidebarWidget[] }) {
  const together = failedTogether(list), sig = list.filter(failed).map((w) => w.id).join("|");
  const [busy, setBusy] = useState(false);
  const was = useRef<string[]>([]);
  // One of them is back, so what kept the others away has likely passed: they are asked again now and not at their own next time.
  useEffect(() => {
    const before = was.current, left = sig ? sig.split("|") : [];
    was.current = left;
    if (busy || before.length < TOGETHER || !list.some((w) => before.includes(w.id) && !left.includes(w.id) && stateOf(w)?.status === "ok")) return;
    for (const w of list) if (left.includes(w.id)) void readWidget(w, true);
  }, [sig]);
  if (!together.length) return null;
  const retry = async (e: Event) => {
    const el = e.currentTarget as HTMLElement, block = el.closest(".sb-widgets"), on = el === document.activeElement;
    setBusy(true);
    await Promise.all(together.map((w) => readWidget(w, true)));
    // The line leaves with its button: a keyboard that was on it stays in the block.
    if (on && !el.isConnected && document.activeElement === document.body) block?.querySelector<HTMLElement>(".sw-head button")?.focus();
    setBusy(false);
  };
  return (
    <div class="sw-status sw-failed warn" role="status" data-widgets-failed="">
      <span class="t">{together.length} widgets could not be refreshed.</span>
      <button type="button" aria-disabled={busy} onClick={(e) => { if (!busy) void retry(e); }}>Retry</button>
    </div>
  );
}
