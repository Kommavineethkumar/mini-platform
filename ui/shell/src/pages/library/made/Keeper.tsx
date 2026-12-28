// A made app's page: who looks after it, and the way to hand it over or retire it for whoever may (KeepLine.tsx). Nothing where the Portal
// cannot say.
import { contexts } from "../../../state/store";
import { KeepBanner, KeeperValue } from "../KeepLine";
import { keepPlace, useKeeping } from "../keepModel";
import type { PartProps } from "./parts";

export function Keeper({ app }: PartProps) {
  const at = keepPlace(contexts.value, app.entry), keeping = useKeeping(at);
  if (!at || !keeping) return null;
  return (
    <section class="made-part" aria-labelledby="made-keeper-h">
      <h2 id="made-keeper-h">Looked after by</h2>
      <KeeperValue at={at} keeping={keeping} />
      <KeepBanner at={at} keeping={keeping} installed={app.entry.installed} />
    </section>
  );
}
