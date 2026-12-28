// A made app's page: who looks after it, and the way to hand it over or retire it for whoever may (KeepLine.tsx). Nothing where the Portal
// cannot say, and nothing where it is only the person the page names at the top already.
import { contexts } from "../../../state/store";
import { KeepBanner, KeeperValue } from "../KeepLine";
import { keepPlace, mayKeep, useKeeping } from "../keepModel";
import type { PartProps } from "./parts";

export function Keeper({ app }: PartProps) {
  const at = keepPlace(contexts.value, app.entry), keeping = useKeeping(at);
  if (!at || !keeping || ((keeping.owner.here || app.retired) && !mayKeep(keeping))) return null;
  return (
    <section class="made-part" aria-labelledby="made-keeper-h">
      <h2 id="made-keeper-h">Looked after by</h2>
      <KeeperValue at={at} keeping={keeping} />
      {!app.retired && <KeepBanner at={at} keeping={keeping} installed={app.entry.installed} />}
    </section>
  );
}

/** Over a retired app's page: who retired it, and what to use now. */
export function RetiredNote({ app }: Pick<PartProps, "app">) {
  const at = keepPlace(contexts.value, app.entry), keeping = useKeeping(at);
  return at && keeping ? <KeepBanner at={at} keeping={keeping} installed={!!app.member.app} /> : null;
}
