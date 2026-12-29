// A made app's page: what it may do, in the words of the install review, and whether what people put in it is shared with everyone who has it.
import { Icon, LinkButton } from "@mini/kit";
import { capabilityInfo } from "../../common/capabilities";
import { hereWords } from "../../common/hereWords";
import { askedCapabilities } from "../logic";
import { keepsRecords } from "../shareModel";
import type { PartProps } from "./parts";

/** What fits beside the app; the rest is one press away, in its details. */
const MOST = 4;

export function About({ app, scope, onDetails }: PartProps) {
  const manifest = (app.member.app?.manifest ?? (app.entry as { manifest?: unknown }).manifest) as Parameters<typeof keepsRecords>[0];
  const shares = keepsRecords(manifest), asks = askedCapabilities(app.entry);
  const more = (asks?.length ?? 0) - MOST;
  // An app shared with a project still shares its records with the whole workspace (shareModel.ts), so that is the name to say.
  return (
    <section class="made-part" aria-labelledby="made-about-h">
      <h2 id="made-about-h">About this app</h2>
      <ul class="made-facts">
        <li><Icon name={shares ? "users" : "lock"} size={16} /><span>{shares ? `Can share its records with everyone in ${scope.label.workspace} who has it.` : "What you put in it stays yours."}</span></li>
        {asks?.length === 0 && <li><Icon name="shield" size={16} /><span>It asks for no access.</span></li>}
        {asks?.slice(0, MOST).map((c) => { const i = capabilityInfo(c.id, c); return <li key={c.id}><Icon name="check" size={16} /><span>{hereWords(i.sentence)}</span></li>; })}
      </ul>
      <LinkButton size="sm" onClick={onDetails}>{more > 0 ? `${more} more, and its versions` : "All its details"}</LinkButton>
    </section>
  );
}
