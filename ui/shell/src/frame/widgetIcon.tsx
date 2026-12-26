// The icon beside a widget's name. It is its app's, so a person sees where a card comes from. Platform tools is not an app anyone
// opens: its widgets are Mini's own (Reminders, Timers, World clock), and the same icon on each told them nothing apart.
import * as MINI from "@mini/types/appIds";
import { AppIcon, Icon, type IconName } from "@mini/kit";
import { api } from "../api/client";

const OWN: Readonly<Record<string, IconName>> = { [`${MINI.platform}/reminders`]: "bell", [`${MINI.platform}/timers`]: "clock", [`${MINI.platform}/clock`]: "globe" };
export const ownWidgetIcon = (app: string, widget: string): IconName | undefined => OWN[`${app}/${widget}`];

export function WidgetIcon({ app, widget, size }: { app: string; widget: string; size: number }) {
  const own = ownWidgetIcon(app, widget);
  return own ? <Icon name={own} size={size} /> : <AppIcon src={api.iconUrl(app)} size={size} fallback="box" />;
}
