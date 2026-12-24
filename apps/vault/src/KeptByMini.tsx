// "Kept by Mini for itself": the vault items nobody saved, under the person's own list and folded. Each says what it is for.
// They can be read and not removed here: without them Mini could not open the person's own workspace.
import { Disclosure, Icon } from "@mini/kit";
import type { Item } from "./core";
import { minisWords } from "./minis";

export function KeptByMini({ items }: { items: Item[] }) {
  if (!items.length) return null;
  return <Disclosure id="vault-minis" title="Kept by Mini for itself" sub={`${items.length} ${items.length === 1 ? "sign-in" : "sign-ins"} Mini uses on this computer`}>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul class="minis-list" role="list" aria-label="Kept by Mini for itself">
      {items.map(item => {
        const words = minisWords(item);
        return <li key={item.id}>
          <span class="item-icon" aria-hidden="true"><Icon name="lock" size={15} /></span>
          <span class="item-text"><strong>{words.title}</strong><small>{words.sub}</small></span>
        </li>;
      })}
    </ul>
    <p class="transfer-note">You did not save these and never need them. Mini makes and changes them by itself.</p>
  </Disclosure>;
}
