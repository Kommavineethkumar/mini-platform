import type { Tab } from "../core/types";
import { servesTab, usable, type EngineInfo } from "../engines/model";
import { engineBusy } from "../engines/registry";
import { pages } from "../pages";
import { tabs } from "../state";

export type EngineTabContext = Pick<Tab, "id" | "url" | "private" | "agent" | "control" | "profile" | "openedAt">;

const profileUnavailable = "Not for this profile.";
export const profileUnconfirmed = "Not confirmed for this tab.";

export function currentEngineTab(reviewed: EngineTabContext) {
  const current = tabs.value.tabs.find(tab => tab.id === reviewed.id);
  if (current?.url === reviewed.url && current.openedAt === reviewed.openedAt && current.profile === reviewed.profile &&
      current.private === reviewed.private && current.agent === reviewed.agent && current.control === reviewed.control) return current;
}

/** Only a ready single-profile engine can have a separate-profile issue. */
export function profileIssue(engine: EngineInfo, current: EngineTabContext | undefined) {
  if (engine.features?.profiles !== false || !engine.installed || !usable(engine) || engineBusy(engine) || engine.startError) return;
  if (!current) return profileUnconfirmed;
  if (servesTab(engine, current)) return;
  const page = pages.value[current.id];
  return page?.wvId && page.engine && !page.elsewhere && !page.failed && !page.starting ? profileUnavailable : profileUnconfirmed;
}
