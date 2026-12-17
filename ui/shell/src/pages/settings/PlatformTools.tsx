// Settings › Connected agents › "What agents can do with Mini": one calm card that says whether the Platform tools app
// is here, what it lets agents do (plain words, behind one disclosure), and that Mini still asks first. Nothing is
// installed from here: the button opens the app in the Library, where the usual review and confirm happen.
import { Button } from "@mini/kit";
import { apps } from "../../state";
import { sameContext } from "../../state/contextSwitch";
import { activeContext, appInventoryRefresh } from "../../state/store";
import type { PageProps } from "../common/shell";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";
import { ASKS_FIRST, PLATFORM_APP_ID, platformAbilities, platformToolsState, platformToolsWords } from "./platformToolsModel";

/** Rows of this card a settings search or a link can land on; the list one opens its disclosure. */
export const ABILITIES_LIST_ROW = "agent-abilities-list";

export function PlatformTools({ navigate, row }: { navigate: PageProps["navigate"]; row?: string }) {
  const state = platformToolsState(apps.value);
  const context = activeContext.value;
  const inventory = appInventoryRefresh.value;
  const status = inventory && (inventory.context === context || sameContext(inventory.context, context)) ? inventory.kind : undefined;
  const words = platformToolsWords(state);
  const abilities = platformAbilities();
  const open = () => (state === "off" ? navigate("library", { appId: PLATFORM_APP_ID }) : navigate("library", { tab: "apps", show: PLATFORM_APP_ID }));
  return (
    <SettingGroup id="agent-abilities" title="What agents can do with Mini" data-testid="agent-abilities">
      <Setting id="platform-tools" title={status ? "Platform tools" : words.title}
        sub={status ? <span role="status">{status === "checking" ? "Checking whether Platform tools is installed…"
          : "Mini could not confirm whether Platform tools is installed. Check Installed apps in the Library."}</span> : words.sub}
        control={!status && words.button ? <Button kind="primary" onClick={open}>{words.button}</Button> : undefined} />
      {!status && state === "on" && <>
        <MoreOptions name="agent-abilities" summary="Show what agents can do" open={row === ABILITIES_LIST_ROW}>
          <ul data-setting="agent-abilities-list" data-testid="agent-abilities-list" style={{ margin: "var(--sp-2) 0 var(--sp-3)", paddingLeft: "var(--sp-4)", fontSize: "var(--fs-sm)" }}>
            {abilities.map((a) => <li key={a.id} title={a.exact} style={{ padding: "var(--sp-05) 0" }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{a.title}</b> <span class="muted">{a.sentence}</span></li>)}
          </ul>
        </MoreOptions>
        <Setting id="agent-abilities-rules" title="Mini asks first" sub={ASKS_FIRST}
          control={<Button onClick={() => navigate("settings", { section: "agent", row: "rules" })}>Open rules</Button>} />
      </>}
    </SettingGroup>
  );
}
