// Settings, Privacy and data: what teammates see of this window in "Who is here" (state/peopleHere.ts). Shown only with a team account
// connected, since nobody else is ever told. The same choice stands at the foot of the list in the top bar.
import { useEffect } from "preact/hooks";
import { Toggle } from "@mini/kit";
import { loadShowOpen, setShowOpen, showOpen } from "../../state/peopleHere";
import { contexts } from "../../state/store";
import { Setting, SettingGroup } from "./SettingsUi";

export function TeamSection() {
  const connected = (contexts.value?.accounts.length ?? 0) > 0;
  useEffect(() => { if (connected) void loadShowOpen(); }, [connected]);
  if (!connected) return null;
  return (
    <SettingGroup id="team-sees">
      <Setting id="show-open-to-team" title="Show teammates what I have open"
        sub="The app in front of you, the name of what is open in it when your team shares it, and what time it is for you. Off, they only see that you are online."
        help="Mini sends this only in a team workspace or project, while its window is on your screen. File names, links and private apps are never sent, and where you are is not kept. When you change something your team shares, your name is kept in its list of what changed; off, it is not. When you ask teammates to join you, they learn of that one item even with this off. What time it is for you comes from this computer's time zone. It tells roughly where you are, stays with your team while you are offline, and is taken back when you turn this off. A status you set is shown until it ends or you clear it, also with this off. Files shows who opened a file that your team shares, also with this off."
        control={<Toggle label="Show teammates what I have open" on={showOpen.value !== false} onChange={setShowOpen} />} />
    </SettingGroup>
  );
}
