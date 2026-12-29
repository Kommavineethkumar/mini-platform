// Settings > Notifications > "What your team's apps send you": the choice for each app made with Mini that shares something with the
// team, or that something was chosen for before. The same choice as in the inbox and the app's menu (state/inboxApps.ts). Below it, the
// records of those apps that the person asked to hear about (state/recordFollows.ts), each with its way out.
import { useEffect, useState } from "preact/hooks";
import { Button, Select } from "@mini/kit";
import { inboxTeam } from "../../state/inbox";
import { appChoices, levelAt, setLevel, sharingApps, wireInboxApps } from "../../state/inboxApps";
import { APP_LEVELS } from "../../state/inboxAppsWords";
import { bare } from "../../state/inboxLogic";
import { appById } from "../../state/store";
import { followKey } from "../../state/recordFollowLogic";
import { follows, stopFollowing, wireFollowList } from "../../state/recordFollows";
import { AppIcon } from "../common/ui";
import { SettingGroup } from "./SettingsUi";

export function InboxApps() {
  const team = inboxTeam.value, [sharing, setSharing] = useState<readonly string[]>([]), [busy, setBusy] = useState("");
  useEffect(() => {
    wireInboxApps();
    let live = true;
    sharingApps().then((all) => { if (live) setSharing(all); }, () => {});
    return () => { live = false; };
  }, [appById.value]);
  if (!team) return null;
  const chosen = new Map(appChoices.value.filter((c) => c.account === team.account && bare(c.org) === bare(team.org)).map((c) => [c.app, c.name]));
  const rows = [...new Set([...sharing, ...chosen.keys()])].map((app) => ({ app, name: appById.value.get(app)?.manifest.name ?? chosen.get(app) ?? "An app", category: appById.value.get(app)?.manifest.category })).sort((a, b) => a.name.localeCompare(b.name));
  if (!rows.length) return null;
  return <>
    <SettingGroup id="inbox-apps" title="What your team's apps send you" sub={`To your inbox for ${team.orgName}, on this computer. Only you see these choices.`}>
      <div>
        {rows.map((r) => {
          const at = { account: team.account, org: team.org, app: r.app }, level = levelAt(at);
          return (
            <div key={r.app} class="set-row set-app-row" data-app={r.app}>
              <AppIcon appId={r.app} name={r.name} category={r.category} size={28} />
              <div class="tx"><div class="ti">{r.name}</div><div class="su">{APP_LEVELS.find((l) => l.id === level)?.sub}</div></div>
              <Select ariaLabel={`What ${r.name} sends you`} width={220} value={level} disabled={busy === r.app} options={APP_LEVELS.map((l) => ({ value: l.id, label: l.label }))}
                onChange={(to) => { setBusy(r.app); void setLevel({ ...at, name: r.name }, to).finally(() => setBusy("")); }} />
            </div>
          );
        })}
      </div>
    </SettingGroup>
    <FollowedRecords team={team} />
  </>;
}

/** The records a person hears about, or how to begin, below the apps those are in. */
function FollowedRecords({ team }: { team: { account: string; org: string } }) {
  useEffect(wireFollowList, []);
  const list = follows.value.list.filter((f) => f.account === team.account && bare(f.org) === bare(team.org));
  return (
    <SettingGroup id="inbox-records" title="Records you hear about" sub={list.length ? "What teammates change and say in these comes to your inbox. One you can no longer see leaves the list by itself. Only you see it." : "None yet. Open a record in one of these apps, then choose “Tell me what is new” in its comments or its menu."}>
      {list.length > 0 && <div>
        {list.map((f) => (
          <div key={followKey(f)} class="set-row set-app-row">
            <AppIcon appId={f.app} name={f.appName} category={appById.value.get(f.app)?.manifest.category} size={28} />
            <div class="tx"><div class="ti">{f.name}</div><div class="su">{f.appName}</div></div>
            <Button size="sm" label={`Stop telling me what is new in ${f.name}`} onClick={() => { void stopFollowing(f); }}>Stop</Button>
          </div>
        ))}
      </div>}
    </SettingGroup>
  );
}
