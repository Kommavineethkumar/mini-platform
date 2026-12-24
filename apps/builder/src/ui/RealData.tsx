// "Use my data" (Labs, docs/design/builder-real-preview.md): the line under an app that reads the person's other apps. It is
// Builder's own and stands outside the app's page, so only a press of the person's reaches it.
import { Button, Icon } from "@mini/kit";
import { appList } from "../core/app/realPreview";

export function RealData({ on, apps, onToggle }: { on: boolean; apps: readonly string[]; onToggle: () => void }) {
  return (
    <div class="bd-real">
      <Icon name="db" size={13} />
      <span role="status">{on ? `This is your own data from ${appList(apps)}. It stays in this preview.` : "This is not your own data yet."}</span>
      <Button size="sm" onClick={onToggle} title={on ? undefined : `Read ${appList(apps)} for this preview. Nothing is saved or sent.`}>{on ? "Back to sample data" : "Use my data"}</Button>
    </div>
  );
}
