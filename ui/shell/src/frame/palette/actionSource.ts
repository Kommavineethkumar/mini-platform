// Where a palette action row comes from. An app's own actions need no label; an action that a package of another kind
// supplies (an Add-on, a service) carries that kind as a badge, so a plugin cannot pass its title off as an app's. The
// kind comes from the host's listing, never from the package's own words.
import type { AppKind } from "@mini/types";
import { KIND_LABEL } from "../../pages/library/logic";

/** "Add-on" (or the other kind's name) for an action whose package is not a plain app; null for an app's own action. */
export function actionSource(appId: string, apps: readonly { id: string; kind?: AppKind | null }[]): string | null {
  const kind = apps.find((a) => a.id === appId)?.kind;
  return kind && kind !== "app" ? KIND_LABEL[kind] : null;
}
