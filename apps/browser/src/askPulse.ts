// Labs, Ask from where it asked, round thirteen: which tabs have a permission card waiting for the person, as the sentence the
// sidebar row carries (core/askPulse.ts). Nothing with the switch off. sidebar.ts publishes it; pages.ts puts it on the owner
// record, so another Browser view that publishes the same tab says the same.
import { computed } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { askingByTab } from "./core/askPulse";
import { prompts } from "./live";
import { tabs } from "./state";

let last: Record<string, string> = {};
/** Tab id to "news.example is asking to use your camera", for tabs whose card waits. The same object while nothing changed. */
export const askingLines = computed<Record<string, string>>(() => {
  const next = askWhereOn.value ? askingByTab(prompts.value, tabs.value.tabs) : {};
  const a = Object.keys(next), b = Object.keys(last);
  if (a.length === b.length && a.every((k) => last[k] === next[k])) return last;
  last = next;
  return last;
});
