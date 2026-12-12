import { Icon } from "@mini/kit";
import { identityOf, labelOf, storeOf, type Identity } from "../core/identity";
import type { Tab } from "../core/types";
import { newTabIdentity, profiles } from "../profileState";

const ICON: Record<Identity["kind"], string> = { personal: "user", project: "folder", agent: "agent", private: "eyeoff" };

/** The chip: this tab's identity. A new tab with nothing typed yet already shows where it will sign in. */
export function IdentityChip({ tab, onOpen, active }: { tab: Tab | undefined; onOpen: (el: Element) => void; active?: boolean }) {
  const id = tab ? identityOf(tab) : newTabIdentity.value;
  const l = labelOf(id, profiles.value);
  return (
    <button type="button" class={`chip id-chip id-${l.kind}${l.missing ? " id-missing" : ""}`} data-identity={storeOf(id)} aria-haspopup="dialog" aria-expanded={!!active}
      aria-label={`Profile: ${l.label}. ${l.detail} Profile options`} title={l.detail} onClick={(e) => onOpen(e.currentTarget as Element)}>
      <Icon name={ICON[l.kind]} size={12} /><span class="id-name">{l.label}</span>
    </button>
  );
}
