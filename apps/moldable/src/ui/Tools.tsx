import { useEffect, useRef, useState } from "preact/hooks";
import { Empty, MenuItem, Toggle, useListMotion } from "@mini/kit";
import type { Tool } from "../core/session";
import { TOOL_TEMPLATES } from "../core/samples";
import type { SurfaceProps } from "../services";
import { ConfirmDialog } from "./ConfirmDialog";
import { MenuButton } from "./MenuButton";
import { useNav } from "./nav";
import { Panel } from "./Panel";
import { dropDraft, ToolEditor } from "./ToolEditor";
import "./surfaces.css";

function uniqueId(base: string, taken: string[]): string {
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

export function Tools(p: SurfaceProps) {
  const { session } = p.services;
  const [tools, setTools] = useState(() => session.listTools());
  const [selectedId, setSelectedId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  // Views made in this visit carry a small New badge until Moldable is reopened.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  useNav("tools", (r) => setSelectedId(r.toolId));
  useEffect(() => {
    const sync = () => setTools(session.listTools());
    sync();
    return session.onToolsChange(sync);
  }, [session]);

  const tool = tools.find((t) => t.id === selectedId) ?? tools[0];
  // A view that is made or deleted joins or leaves the list; one that got an error line under it makes room.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, tools.map((t) => t.id), { layout: tools.map((t) => (!t.enabled && t.error ? 1 : 0)).join("") });
  const create = async (base: string, title: string, source: string, changes?: Tool["changes"]) => {
    const id = uniqueId(base, session.listTools().map((t) => t.id));
    await session.saveTool({ id, title, source, enabled: true, ...(changes ? { changes } : {}) });
    setFresh((f) => new Set(f).add(id));
    setSelectedId(id);
  };
  const remove = (gone: Tool) => {
    setDeleting(false);
    setSelectedId(tools[tools.indexOf(gone) + 1]?.id ?? tools[tools.indexOf(gone) - 1]?.id);
    dropDraft(session, gone.id);
    session.removeTool(gone.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".sf-tool-title[aria-current='true']")?.focus());
  };
  // New view starts from a template. While there is no view yet the templates are the screen, so nothing hides behind a menu.
  const newView = (
    <MenuButton icon="plus" label="New view">
      {(close) => TOOL_TEMPLATES.map((t) => (
        <MenuItem key={t.id} sub={t.hint} onClick={() => { close(); void create(t.id, t.title, t.source); }}>{t.title}</MenuItem>
      ))}
    </MenuButton>
  );

  if (!tools.length) {
    return (
      <div ref={root} class="sf sf-tool-start">
        <Empty icon="puzzle" title="No views yet" sub="A view is a tab of your own in the inspector, for one kind of object. Start from one of these and change it." />
        <ul aria-label="Templates">
          {TOOL_TEMPLATES.map((t) => <li key={t.id}><button type="button" onClick={() => void create(t.id, t.title, t.source)}><b>{t.title}</b><span>{t.hint}</span></button></li>)}
        </ul>
      </div>
    );
  }

  return (
    <div ref={root} class="sf sf-tools">
      <aside class="sf-tool-list" aria-label="Views">
        {newView}
        <ul ref={list}>
          {tools.map((t) => (
            <li key={t.id} data-flip-key={t.id}>
              <div class="sf-tool-row">
                <Toggle on={t.enabled} label={`${t.title} is on`} onChange={(on) => void session.setToolEnabled(t.id, on)} />
                <button type="button" class="sf-tool-title" aria-current={t.id === tool?.id ? "true" : undefined} onClick={() => setSelectedId(t.id)}
                  title={t.enabled ? `Tab order: ${session.views.list().find((d) => d.id === `tool:${t.id}`)?.priority ?? 0}` : undefined}>{t.title}</button>
                {fresh.has(t.id) && <span class="sf-new">New</span>}
              </div>
              {!t.enabled && t.error && <p class="sf-error-text">View turned off after an error: {t.error}.</p>}
            </li>
          ))}
        </ul>
      </aside>
      <Panel id={tool?.id}>
        {tool && (
          <ToolEditor key={tool.id} tool={tool} session={session} inspect={p.inspect} talk={p.labs?.moldTalk === true}
            onDuplicate={() => void create(`${tool.id}-copy`, `${tool.title} copy`, tool.source, tool.changes)} onDelete={() => setDeleting(true)} />
        )}
      </Panel>
      {deleting && tool && <ConfirmDialog title="Delete this view?" message={`"${tool.title}" will no longer appear as a tab.`} confirm="Delete view" onConfirm={() => remove(tool)} onCancel={() => setDeleting(false)} />}
    </div>
  );
}
