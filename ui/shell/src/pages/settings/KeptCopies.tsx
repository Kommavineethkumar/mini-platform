// Settings, Privacy and data, Backup and restore: the copies Mini kept of saved snippets, rooms and layouts it could not read
// (state/keptCopies.ts). The row is there only while there is a copy.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { bringBackCopy, copyAsFile, deleteCopy, type KeptCopy, keptCopies } from "../../state/keptCopies";
import { activeWorkspaceId, contexts, toast } from "../../state/store";
import { workspaceName } from "../common/scopes";
import { ConfirmDialog } from "../common/ui";
import { downloadText } from "../onboarding/Recovery";
import { Setting, useWanted } from "./SettingsUi";

/** Rooms belong to a workspace: said when it is not the one that is open. */
function nameOf(c: KeptCopy): string {
  if (c.workspace === undefined || c.workspace === (activeWorkspaceId.value || "default")) return c.what;
  const name = workspaceName(contexts.value ?? undefined, c.workspace);
  return name && name !== c.workspace ? `${c.what} in ${name}` : `${c.what} in another workspace`;
}
/** A copy that an earlier version made has no date. */
const keptOn = (c: KeptCopy): string => (c.at === undefined ? "" : `Kept on ${new Date(c.at).toLocaleDateString(undefined, { dateStyle: "long" })}. `);

export function KeptCopies() {
  // Read again with every drawing: a link to the row may come just after the copy was made.
  const copies = keptCopies(), [open, setOpen] = useState(false);
  useWanted("backup-kept");
  const [error, setError] = useState<string | undefined>(), [said, setSaid] = useState(""), [asked, setAsked] = useState<KeptCopy | undefined>();
  const show = () => { setSaid(""); setError(undefined); setOpen(true); };
  /** Runs one step, says how it went and shows what is left. */
  const step = (work: () => string) => {
    setError(undefined);
    setSaid("");
    try {
      const message = work();
      if (keptCopies().length) setSaid(message); else { setOpen(false); toast(message, { icon: "check" }); }
    } catch (e) { setError((e as Error).message); }
  };
  const save = (c: KeptCopy) => step(() => { const f = copyAsFile(c.id); downloadText(f.name, f.text, "application/json"); return `Saved ${f.name}.`; });
  if (!copies.length) return null;
  return (
    <>
      <Setting id="backup-kept" title="Kept copies" sub="Saved things that Mini could not read. Look at them, or bring them back."
        control={<Button onClick={show}>See copies</Button>} />
      {open && (
        <Dialog title="Kept copies" sub="Mini could not read all of these, so it kept them as they were." width={460} onClose={() => setOpen(false)} footer={<Button kind="primary" onClick={() => setOpen(false)}>Done</Button>}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
            <ErrorNote error={error} />
            <div role="status" style={{ marginBottom: said ? undefined : "calc(-1 * var(--sp-4))" }}>{said}</div>
            {copies.map((c) => {
              const name = nameOf(c);
              return (
                <section key={c.id} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                  <div style={{ fontWeight: "var(--fw-medium)" }}>{name}</div>
                  <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{`${keptOn(c)}${c.says}`}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", paddingTop: "var(--sp-1)" }}>
                    {c.back > 0 ? <Button size="sm" label={`Bring back: ${name}`} onClick={() => step(() => bringBackCopy(c.id))}>Bring back</Button>
                      : <Button size="sm" label={`Save as a file: ${name}`} onClick={() => save(c)}>Save as a file</Button>}
                    <Button size="sm" kind="ghost" label={`Delete: ${name}`} onClick={() => setAsked(c)}>Delete</Button>
                  </div>
                </section>
              );
            })}
          </div>
        </Dialog>
      )}
      {asked && (
        <ConfirmDialog title="Delete this copy?" sub={`${nameOf(asked)}. ${keptOn(asked)}What Mini cannot read in it is then gone for good. What is in Mini now stays.`} confirm="Delete copy" danger onClose={() => setAsked(undefined)}
          onConfirm={() => { const c = asked; setAsked(undefined); step(() => { deleteCopy(c.id); return `Deleted the copy: ${nameOf(c)}.`; }); }} />
      )}
    </>
  );
}
