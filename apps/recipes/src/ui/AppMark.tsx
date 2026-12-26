// The small sign of an app: its icon in Mini, or the picture of an app the person made.
import { AppIcon, Icon } from "@mini/kit";
import { APP_INFO, appInfo } from "../core";
import { madeIcon } from "./madeIcon";

export function AppMark({ app, icon, size }: { app: string; icon?: string; size: number }) {
  return !app || app.startsWith("dev.mini.") || APP_INFO[app] ? <Icon name={icon ?? appInfo(app).icon} size={size} /> : <AppIcon src={madeIcon(app)} size={size + 2} />;
}
