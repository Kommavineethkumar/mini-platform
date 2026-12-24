// Say no to cookie notices (Labs, `labsNotices`, off by default; docs/design/cookie-notices.md): the small part that is always there.
// What does the work is notices.ts, which loads only once the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { LeftWhy } from "./core/noticeText";
import { settings } from "./state";

export const noticesOn = computed(() => settings.value.labsNotices === true);

/** What became of the notice on a tab's page. In memory only; `mark` shows the hand beside the address until the page changes. */
export interface NoticeResult { site: string; load: string; at: number; said: "no" | "left"; why?: LeftWhy; mark: boolean }
export const noticeResults = signal<Record<string, NoticeResult>>({});

/** Whether the hand shows for a tab. */
export const noticeMark = (tabId: string | undefined): boolean => {
  const r = noticesOn.value && tabId ? noticeResults.value[tabId] : undefined;
  return !!r?.mark && r.said === "no";
};

export function watchNotices(): () => void {
  return effect(() => {
    if (noticesOn.value) void import("./notices").then((m) => { if (noticesOn.peek()) m.startNotices(); }).catch(() => {});
  });
}
