// Apps this place has retired, at the foot of the Library's Apps tab (docs/design/builder-share.md, "Who looks after an app"). They are
// out of the way, and anybody who needs the records in one can still add it.
import type { ContextsTree } from "@mini/types";
import { Button } from "@mini/kit";
import { catalogVersion } from "../../state";
import { keepChanged } from "../../state/keepApp";
import { useLoad } from "../common/hooks";
import { AppIcon } from "../common/ui";
import { openKeep } from "./KeepLine";
import { keepPlace, retiredHere } from "./keepModel";
import type { RichEntry } from "./logic";
import { contextKey } from "./savedCatalog";
import "./share.css";

export function RetiredApps({ tree, has, onGet }: { tree: ContextsTree | null | undefined; has: (id: string) => boolean; onGet: (e: RichEntry) => void }) {
  const gone = useLoad(() => retiredHere(tree), [tree?.active ? contextKey(tree.active) : "", catalogVersion.value, keepChanged.value]);
  const list = gone.data ?? [];
  if (!list.length) return null;
  return (
    <details class="set-disc lib-gone"><summary>Retired here ({list.length})</summary>
      <ul class="keep-gone">
        {list.map((e) => {
          const at = keepPlace(tree, e);
          return (
            <li key={e.packageId}>
              <AppIcon icon={e.icon} packId={e.packageId} name={e.name} category={e.category} size={28} />
              <span><b>{e.name}</b><span class="muted">{e.retiredBy} retired it{e.insteadName ? `. Use ${e.insteadName} instead.` : ""}</span></span>
              {at && <Button size="sm" kind="ghost" label={`About ${e.name}`} onClick={() => openKeep(at, e.name)}>Details</Button>}
              {!has(e.packageId) && <Button size="sm" label={`Add ${e.name} to see its records`} onClick={() => onGet(e)}>Add</Button>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
