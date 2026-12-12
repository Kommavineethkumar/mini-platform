import { useRef } from "preact/hooks";
import { Button, Section, Toggle } from "@mini/kit";
import * as api from "../portal";
import { Note, run, useBusy } from "../kitx";
import { sharingChoiceText, sharingOf } from "../bots";
import { useSession } from "../session";
import { bare } from "../util";

/**
 * Whether colleagues see and give work to each other's bots (docs/design/company-and-federation.md § 2, Decisions). Off by
 * default: a person's bots are theirs alone. Owners and admins choose; "Use the portal's default" goes back to the operator's.
 */
export function BotSharing({ editable }: { editable: boolean }) {
  const s = useSession();
  const org = bare(s.org.id);
  const sharing = sharingOf(s.orgInfo);
  const [busy, wrap] = useBusy();
  const saving = useRef(false);
  if (!sharing) return null; // a portal from before bot sharing
  const save = async (choice: boolean | null) => {
    if (!editable || saving.current) return;
    saving.current = true;
    try {
      await wrap(() => run({ done: choice === null ? "Bot sharing follows the portal's default" : choice ? "Colleagues can give work to each other's bots" : "Each person's bots are theirs alone" }, () => api.patchOrg(org, { sharedBots: choice }), () => s.reloadOrg()));
    } finally { saving.current = false; }
  };
  return (
    <Section title="Bots" sub={sharingChoiceText(sharing)} right={editable && sharing.choice !== null ? <Button size="sm" kind="ghost" disabled={busy} onClick={() => save(null)}>Use the portal's default</Button> : undefined}>
      <div style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center" }}>
        <Toggle label="Colleagues can see and give work to each other's bots" on={sharing.on} disabled={!editable || busy} onChange={(x) => save(x)} />
        <span>Colleagues can see and give work to each other's bots</span>
      </div>
      <Note>{sharing.on
        ? "Each person decides in Bot Studio who sees their bot and whether work from colleagues starts on its own or waits for them."
        : "Off: a person's bots are offered to them alone, and another person's bot shows on a task as “a bot”. Tasks colleagues gave before stay, and wait for the bot's owner."}</Note>
    </Section>
  );
}
