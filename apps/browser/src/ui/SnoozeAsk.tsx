// "Pick a time or repeat…" in the Browser's own menus: the kit's snooze picker over the page, for the tab it was asked for. The
// sidebar's snooze menu opens the same picker from the shell (ui/shell frame/sidebar/SnoozePicker.tsx), so a page is snoozed the same
// way from either side. It goes through the sidebar's own command, which says what happened and offers Undo.
import { SNOOZE_FORM_WIDTH, SnoozeForm } from "@mini/kit";
import { mayWait } from "../core/snoozeChange";
import { handleSidebarCommand } from "../sidebar";
import { snoozeAsked } from "../snoozeRuns";
import { tabs } from "../state";
import { Popup, titleOf } from "./common";

export function SnoozeAsk({ onError }: { onError: (e: unknown) => void }) {
  const ask = snoozeAsked.value;
  const tab = ask && tabs.value.tabs.find((t) => t.id === ask.tabId);
  if (!tab) return null;
  const close = () => { snoozeAsked.value = null; };
  const snooze = (how: Record<string, unknown>) => { close(); void handleSidebarCommand("sidebar.snooze", { id: tab.id, ...how }).catch(onError); };
  return (
    <Popup label={`Snooze ${titleOf(tab)} until`} role="dialog" x={ask.x ?? innerWidth} y={ask.y ?? 8} width={SNOOZE_FORM_WIDTH} onClose={close}>
      <SnoozeForm key={tab.id} from={{ until: tab.snoozedUntil, repeat: tab.snoozeRepeat, change: tab.snoozeChange }} canRepeat={!tab.private && !tab.agent} onClose={close}
        onSnooze={(until, repeat) => snooze({ until, ...(repeat !== undefined ? { repeat } : {}) })}
        {...(mayWait(tab) ? { onChange: (latest: number | null) => snooze({ change: true, ...(latest === null ? {} : { until: latest }) }) } : {})} />
    </Popup>
  );
}
