import { useEffect, useMemo, useState } from "preact/hooks";
import { Select } from "@mini/kit";
import type { Session, Tool } from "../core/session";
import { errorText } from "@mini/moldscript";
import type { ViewSpec } from "../core/views";
import type { SurfaceProps } from "../services";
import { TryOut } from "../core/together";
import { MoldTalk } from "./MoldTalk";
import { Together } from "./Together";
import { ViewHost } from "./ViewHost";

/**
 * The saved view applied to one of the playground's variables that it fits. `talk`: Moldable by talking (Labs) is on, so a
 * request box under the preview proposes changes to this view, against the value previewed here.
 */
export function ToolPreview({ tool, session, inspect, talk }: { tool: Tool; session: Session; inspect: SurfaceProps["inspect"]; talk?: boolean }) {
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState("");
  /** Where the view's own `when` stopped, for a view that fits nothing: a slip in it would else look like a view with no value to show. */
  const [slip, setSlip] = useState<{ name: string; error: string }>();
  const [shown, setShown] = useState<{ spec: ViewSpec } | { error: string }>();
  const together = session.togetherOf(tool.id), trial = useMemo(() => new TryOut(), [together]);
  const def = () => session.views.list().find((d) => d.id === `tool:${tool.id}`);

  useEffect(() => {
    const d = def();
    const values = session.variables();
    let stopped: typeof slip;
    const fits = d ? Object.keys(values).filter((k) => { try { return d.when(values[k]); } catch (e) { stopped ??= { name: k, error: errorText(e) }; return false; } }) : [];
    setNames(fits);
    setSlip(stopped);
    setName((now) => (fits.includes(now) ? now : fits[0] ?? ""));
  }, [tool]);

  useEffect(() => {
    const d = def();
    let live = true;
    setShown(undefined);
    if (!d || !name) return;
    Promise.resolve().then(() => d.build(session.variables()[name]))
      .then((spec) => { if (live) setShown({ spec }); }, (e: unknown) => { if (live) setShown({ error: errorText(e) }); });
    return () => { live = false; };
  }, [tool, name]);

  if (!tool.enabled) return <p class="sf-muted">Turn the view on to preview it.</p>;
  if (together) {
    return (
      <section class="sf-preview" aria-label="Preview">
        <p class="sf-muted">Try it here. Only you see this, and it is not kept.</p>
        <Together script={together} place={trial} where="try" title={tool.title} onInspect={inspect} />
      </section>
    );
  }
  if (!names.length && slip) return <p role="alert" class="sf-error">No variable in Play fits this view. Its <code>when</code> failed for {slip.name}: {slip.error}.</p>;
  if (!names.length) return <p class="sf-muted">No variable in Play fits this view. Run a script that creates one, then come back.</p>;
  return (
    <section class="sf-preview" aria-label="Preview">
      {names.length > 1
        ? <Select label="Preview with" value={name} options={names.map((n) => ({ value: n, label: n }))} onChange={setName} hint="Shows the saved view." />
        : <p class="sf-muted">Shows {name} from Play.</p>}
      {shown && ("error" in shown ? <p role="alert" class="sf-error">This view failed: {shown.error}.</p> : <ViewHost spec={shown.spec} onInspect={inspect} />)}
      {talk && <MoldTalk tool={tool} session={session} spec={shown && "spec" in shown ? shown.spec : undefined} plain={shown && "spec" in shown ? session.plainOf(shown.spec) : undefined} />}
    </section>
  );
}
