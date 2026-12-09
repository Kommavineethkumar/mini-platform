import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Select, Toggle } from "@mini/kit";
import type { Tool } from "../core/session";
import { TOOL_TEMPLATES } from "../core/samples";
import type { SurfaceProps } from "../services";
import { ConfirmDialog } from "./ConfirmDialog";
import { useNav } from "./nav";
import { ToolEditor } from "./ToolEditor";
import "./surfaces.css";

const TEMPLATES = TOOL_TEMPLATES.map((t) => ({ value: t.id, label: t.title }));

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
  const [template, setTemplate] = useState(TOOL_TEMPLATES[0].id);
  const [deleting, setDeleting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useNav("tools", (r) => setSelectedId(r.toolId));
  useEffect(() => {
    const sync = () => setTools(session.listTools());
    sync();
    return session.onToolsChange(sync);
  }, [session]);

  const tool = tools.find((t) => t.id === selectedId) ?? tools[0];
  const create = async (base: string, title: string, source: string, changes?: Tool["changes"]) => {
    const id = uniqueId(base, session.listTools().map((t) => t.id));
    await session.saveTool({ id, title, source, enabled: true, ...(changes ? { changes } : {}) });
    setSelectedId(id);
  };
  const remove = (gone: Tool) => {
    setDeleting(false);
    setSelectedId(tools[tools.indexOf(gone) + 1]?.id ?? tools[tools.indexOf(gone) - 1]?.id);
    session.removeTool(gone.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".sf-tool-title[aria-current='true']")?.focus());
  };
  const picked = TOOL_TEMPLATES.find((t) => t.id === template)!;

  return (
    <div ref={root} class="sf sf-tools">
      <aside class="sf-tool-list" aria-label="Views">
        <p class="sf-muted">A view is a custom tab for a kind of object.</p>
        <Select label="From template" value={template} options={TEMPLATES} onChange={setTemplate} hint={picked.hint} />
        <Button kind="primary" icon="plus" onClick={() => void create(picked.id, picked.title, picked.source)}>New view</Button>
        {tools.length === 0 && <Empty icon="puzzle" title="No views yet. Start from a template." />}
        <ul>
          {tools.map((t) => (
            <li key={t.id}>
              <div class="sf-tool-row">
                <Toggle on={t.enabled} label={`${t.title} is on`} onChange={(on) => void session.setToolEnabled(t.id, on)} />
                <button type="button" class="sf-tool-title" aria-current={t.id === tool?.id ? "true" : undefined} onClick={() => setSelectedId(t.id)}>{t.title}</button>
                {t.enabled && <span class="sf-muted">Priority {session.views.list().find((d) => d.id === `tool:${t.id}`)?.priority ?? 0}</span>}
              </div>
              {!t.enabled && t.error && <p class="sf-error-text">View turned off after an error: {t.error}.</p>}
            </li>
          ))}
        </ul>
      </aside>
      <main class="sf-main">
        {tool && (
          <ToolEditor key={tool.id} tool={tool} session={session} inspect={p.inspect} talk={p.labs?.moldTalk === true}
            onDuplicate={() => void create(`${tool.id}-copy`, `${tool.title} copy`, tool.source, tool.changes)} onDelete={() => setDeleting(true)} />
        )}
      </main>
      {deleting && tool && <ConfirmDialog title="Delete this view?" message={`"${tool.title}" will no longer appear as a tab.`} confirm="Delete view" onConfirm={() => remove(tool)} onCancel={() => setDeleting(false)} />}
    </div>
  );
}
