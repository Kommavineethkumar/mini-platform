// Settings › Appearance › Per-app looks (docs/design/quick-style/DESIGN.md): the apps that keep their own accent or contrast,
// each with a Reset, and Reset all. They are set from the Look panel's "This app" while the app is focused. An entry for an app
// that is not installed here (removed, or installed only in another workspace) is listed as such and does nothing until it is.
import { Button, formatShortcut } from "@mini/kit";
import { ACCENTS } from "../../state/appearance";
import { appLooks, resetAllAppLooks, resetAppLook, type AppLook } from "../../state/appLooks";
import { apps } from "../../state/store";
import { Setting, SettingGroup } from "./SettingsUi";

function describe(l: AppLook): string {
  const parts: string[] = [];
  if (l.accent) parts.push(`Accent ${ACCENTS.find((a) => a.id === l.accent)?.label ?? l.accent}`);
  if (l.contrast) parts.push(`Increase contrast ${l.contrast === "more" ? "on" : "System"}`);
  return parts.join(" · ");
}

export function AppLooksSettings() {
  const entries = Object.entries(appLooks.value);
  const installed = apps.value;
  return (
    <SettingGroup title="Per-app looks">
      <Setting id="app-looks" title="Per-app looks"
        sub={entries.length ? `${entries.length} ${entries.length === 1 ? "app keeps" : "apps keep"} their own look.` : "No app has its own look."}
        help={`Give one app its own accent colour or contrast: focus the app, open the Look panel (${formatShortcut("Mod+Shift+L")}) and use "This app". Mini's own sidebar, top bar and settings keep the global look, and websites in the Browser are not changed.`}
        control={<Button onClick={resetAllAppLooks} disabled={!entries.length}>Reset all</Button>} />
      {entries.map(([id, look]) => {
        const app = installed.find((a) => a.id === id);
        const name = app?.manifest?.name || id;
        return (
          <Setting key={id} id={`app-look-${id}`} title={name} sub={app ? describe(look) : `${describe(look)} · Not installed here`}
            control={<Button onClick={() => resetAppLook(id)} label={`Reset the look of ${name}`}>Reset</Button>} />
        );
      })}
    </SettingGroup>
  );
}
