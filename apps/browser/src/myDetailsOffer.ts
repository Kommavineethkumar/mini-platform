// "Fill in with my details" (myDetails.ts): when the menu offers it. The page is looked at once, as the person opens
// the More menu; nothing watches it while they browse. What reads the form loads on that first look.
import { signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { returnsEvalValues } from "./engines/model";
import { capturePageActionSource, isCurrentPageActionSource } from "./integrations";
import { engineInfoOfTab, evalIn, pages } from "./pages";

type FormTab = Pick<Tab, "id" | "url" | "agent">;

/** Whether the tab's page may be looked at for a form: a web page of the person's own, open, in an engine that answers scripts. */
function canLook(tab: FormTab | null | undefined): tab is FormTab {
  if (!tab || tab.agent || !isWebUrl(tab.url)) return false;
  const page = pages.peek()[tab.id];
  return !(page?.failed || page?.elsewhere || page?.askEngine || page?.starting || page?.loading) && returnsEvalValues(engineInfoOfTab(tab.id));
}

/** The last page found to have a form for these details: its tab, address and load. */
export const formFound = signal<{ tabId: string; url: string; wvId?: string; load?: number } | null>(null);

/** Look once, as the menu opens. A page that says nothing offers nothing. */
export async function lookForForm(tab: FormTab | null | undefined): Promise<void> {
  if (!canLook(tab)) { formFound.value = null; return; }
  const source = capturePageActionSource(tab.id);
  const [{ hasDetailFields, readPageForm }, { readFormScript }] = await Promise.all([import("./core/formFields"), import("./core/formFillScript")]);
  const form = readPageForm(await evalIn<unknown>(tab.id, readFormScript()).catch(() => null));
  if (!source || !isCurrentPageActionSource(source)) return;
  formFound.value = hasDetailFields(form) ? { tabId: tab.id, url: tab.url, wvId: source.wvId, load: source.loadCompletion } : null;
}

/** Whether the menu shows the row for this tab: a form was found on the very page it shows now. */
export function offersFill(tab: FormTab | null | undefined, page: { wvId?: string; loading?: boolean; loadCompletion?: number } | undefined): boolean {
  const f = formFound.value;
  return !!f && !!tab && !tab.agent && !page?.loading && f.tabId === tab.id && f.url === tab.url && f.wvId === page?.wvId && f.load === page?.loadCompletion;
}
