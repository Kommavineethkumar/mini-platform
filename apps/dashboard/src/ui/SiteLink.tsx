// A link somebody else put on the Dashboard: it always says which site it opens, and opens it the way Quick links do.
import { Icon } from "@mini/kit";
import { siteShown } from "../core/teamLinks";
import type { Store } from "../store";
import { openLink } from "./builtins";

export function SiteLink({ store, url }: { store: Store; url: string }) {
  return (
    <button type="button" class="nt-link" title={url} aria-label={`Open ${siteShown(url)}`} onClick={() => void openLink(store, { url })}>
      <Icon name="globe" size={14} /><span dir="ltr">{siteShown(url)}</span>
    </button>
  );
}
