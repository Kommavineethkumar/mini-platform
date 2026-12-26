// What a source's tools can do, one by one: each on or off, and the ones that are new or changed first, with what they said
// before. The words are their maker's, and the dialog says so.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Pill, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import { LongList } from "./LongList";
import { accessLine } from "./mcpAccess";
import { toolEffect, toolTitle, type McpServer, type McpTool } from "./mcpServersModel";

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function McpTools({ server, onChanged, onClose, toast }: { server: McpServer; onChanged: () => void; onClose: () => void; toast: (text: string) => void }) {
  const act = useAction();
  // The switch a person just moved stands where they put it while the host writes it down.
  const [moved, setMoved] = useState<Record<string, boolean>>({});
  const isOn = (t: McpTool) => moved[t.name] ?? t.on !== false;
  const waiting = server.tools.filter((t) => t.change && t.on !== false);
  const rest = server.tools.filter((t) => !waiting.includes(t));
  const set = async (t: McpTool, on: boolean) => {
    setMoved((m) => ({ ...m, [t.name]: on }));
    const r = await act.run(() => api.mcpTools(server.name, { tool: t.name, on }));
    if (r === undefined) setMoved((m) => ({ ...m, [t.name]: !on }));
    onChanged();
  };
  const agree = async () => {
    // Exactly what is on screen: one that changes again while this is open is not agreed to.
    const shown = waiting.filter(isOn);
    const r = await act.run(() => api.mcpTools(server.name, { agree: Object.fromEntries(shown.map((t) => [t.name, t.fp ?? ""])) }));
    onChanged();
    if (r === undefined) return;
    if ((r.agreed ?? 0) < shown.length) toast("Something changed again just now. Look once more.");
    else { toast(shown.length === 1 ? "Allowed 1 tool" : `Allowed ${shown.length} tools`); onClose(); }
  };
  const row = (t: McpTool) => (
    <div class="mcp-tool" key={t.name}>
      <div class="mcp-tool-tx">
        <div class="mcp-tool-n" title={t.name}>{toolTitle(t)}{t.change && <Pill kind="warn">{t.change === "new" ? "New" : "Changed"}</Pill>}</div>
        {t.change === "changed" && t.was ? (
          <dl class="mcp-tool-was">
            {t.was.title !== (t.title ?? t.name) && <><dt>Name before</dt><dd>{t.was.title}</dd></>}
            {t.was.description !== (t.description ?? "") && <><dt>Before</dt><dd>{t.was.description || "It said nothing"}</dd><dt>Now</dt><dd>{t.description || "It says nothing"}</dd></>}
            {t.was.description === (t.description ?? "") && t.description && <><dt>It says</dt><dd>{t.description}</dd></>}
            {!same(t.was.inputs, t.inputs ?? []) && <><dt>Asked for before</dt><dd>{t.was.inputs.join(", ") || "Nothing"}</dd><dt>Asks for now</dt><dd>{(t.inputs ?? []).join(", ") || "Nothing"}</dd></>}
            {t.was.title === (t.title ?? t.name) && t.was.description === (t.description ?? "") && same(t.was.inputs, t.inputs ?? []) && <><dt>What changed</dt><dd>How it describes what it takes</dd></>}
          </dl>
        ) : t.description && <div class="mcp-tool-d">{t.description}</div>}
        <div class="muted mcp-tool-e">{toolEffect(t)}</div>
      </div>
      <Toggle on={isOn(t)} label={toolTitle(t)} disabled={act.busy} onChange={(v) => void set(t, v)} />
    </div>
  );
  return (
    <Dialog title={`What ${server.name} can do`} sub={`In the words of whoever makes ${server.name}, not Mini's.`} width={560} onClose={onClose}
      footer={waiting.length ? <><Button onClick={onClose}>Not now</Button><Button kind="primary" disabled={act.busy || !waiting.some(isOn)} onClick={agree}>{waiting.length === 1 ? "Allow this change" : "Allow these changes"}</Button></> : <Button kind="primary" onClick={onClose}>Done</Button>}>
      <ErrorNote error={act.error} />
      {server.signIn?.state === "in" && <div class="mcp-in">Signed in at <b>{server.signIn.host}</b>{accessLine(server.signIn.scopes)}</div>}
      {waiting.length > 0 && (
        <section class="mcp-tools-new" aria-label="New and changed">
          <div class="mcp-tools-h">{waiting.length === 1 ? "This one is new or different, so the agent can't use it yet." : "These are new or different, so the agent can't use them yet. Turn off any you don't want."}</div>
          {waiting.map(row)}
        </section>
      )}
      {server.tools.length === 0
        ? <div class="muted" style={{ fontSize: "var(--fs-body)" }}>It offers no tools.</div>
        : rest.length > 0 && <LongList rows={rest} idOf={(t) => t.name} words={(t) => `${toolTitle(t)} ${t.name} ${t.description ?? ""}`} noun={["tool", "tools"]}>{row}</LongList>}
    </Dialog>
  );
}
