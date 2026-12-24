// Translate a page (Labs, the Browser's own switch `labsTranslate`, off by default; docs/design/translate-page.md): the small part
// the Browser always has. Everything else (pageTranslate.ts, ui/TranslateBar.tsx, the page script) loads the first time it is needed.
import { computed } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { settings } from "./state";

export const translateOn = computed(() => settings.value.labsTranslate === true);

/** A tab whose words may go to the person's model when they press Translate: a web page, never a private tab, never an Agent's. */
export const mayTranslate = (tab: Tab | null | undefined): tab is Tab => !!tab && !tab.private && !tab.agent && isWebUrl(tab.url);

/** "Translate page", from a menu or the command bar. */
export async function translateTab(tabId: string): Promise<void> {
  await (await import("./pageTranslate")).translateNow(tabId);
}
