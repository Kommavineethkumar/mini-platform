import { Inspector } from "./Inspector";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useEdgeCue } from "./edgeCue";
import { Field, Icon, Segmented, Select, Toolbar, ToolbarButton } from "@mini/kit";
import { CopyButton } from "./CopyButton";
import {
  applyVisual,
  block,
  BLOCKS,
  generatedFiles,
  uniqueId,
  visualOf,
  type InstalledAction,
  type VisualBlock,
  type VisualProject,
} from "../core/visual";
import type { Draft } from "../core/types";
import type { Store, ProjectInfo } from "../core/persist";
import { draftOf } from "../core/blueprints";
import { suggestId } from "../core/validate";
import { StudioPour } from "./StudioPour";

export function VisualStudio({
  draft,
  set,
  store,
  actions = [],
  onPreview,
  pour = false,
}: {
  draft: Draft;
  set(d: Draft): void;
  store: Store;
  actions?: InstalledAction[];
  onPreview(): void;
  /** Pour (Labs): the hovering Add menu at the top of the canvas (StudioPour.tsx); off by default. */
  pour?: boolean;
}) {
  const visual = useMemo(() => visualOf(draft), [draft]);
  const [selected, select] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [error, setError] = useState("");
  // What just happened on the canvas, for a person who hears the page instead of seeing it.
  const [said, setSaid] = useState("");
  const [prompt, setPrompt] = useState("");
  const [pan, setPan] = useState(false);
  // BLD-06: the generated code beside the canvas, and which of its files is shown.
  const [showCode, setShowCode] = useState(false);
  const [codeFile, setCodeFile] = useState(0);
  const drag = useRef<string | null>(null);
  /** A block is picked up. It carries its id: the web view on Linux ends a drag that carries nothing, so its drop never comes. */
  const hold = (e: DragEvent, id: string) => {
    drag.current = id;
    e.dataTransfer?.setData("text/mini-block-id", id);
  };
  const viewport = useRef<HTMLDivElement>(null);
  const center = useRef<HTMLDivElement>(null);
  const panCleanup = useRef<() => void>(() => {});
  useEdgeCue(viewport);
  useEffect(() => () => panCleanup.current(), []);
  // The list is read at once when the project changes. A rename is read once, after App's 400 ms save pause (a read waits for
  // queued saves and includes the renamed entry), instead of once per key.
  const readFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => void store.projects().then((list) => { if (live) setProjects(list); });
    const now = readFor.current === undefined || readFor.current !== (draft.projectId ?? "");
    readFor.current = draft.projectId ?? "";
    if (now) { read(); return () => { live = false; }; }
    const t = setTimeout(read, 450);
    return () => { live = false; clearTimeout(t); };
  }, [draft.projectId, draft.name]);
  const change = (patch: Partial<VisualProject>) =>
    set(applyVisual(draft, { ...visual, ...patch }));
  const current = visual.blocks.find((b) => b.id === selected);
  const update = (patch: Partial<VisualBlock>) =>
    change({
      blocks: visual.blocks.map((b) =>
        b.id === selected ? { ...b, ...patch } : b,
      ),
    });
  /** Adds a block at the end, or at `to`: what stands there moves down. */
  const add = (kind: (typeof BLOCKS)[number], to = visual.blocks.length) => {
    const next = block(kind);
    change({ blocks: [...visual.blocks.slice(0, to), next, ...visual.blocks.slice(to)] });
    select(next.id);
    setSaid(`${kind} added, ${to + 1} of ${visual.blocks.length + 1}`);
  };
  /** What is let go on the block at `to` takes its place: a block of the page moves there, a new one is added there. */
  const dropOn = (e: DragEvent, to: number) => {
    e.stopPropagation();
    e.preventDefault();
    const id = drag.current, kind = e.dataTransfer?.getData("text/mini-block");
    const found = BLOCKS.find((b) => b === kind);
    drag.current = null;
    if (id) move(id, to);
    else if (found) add(found, to);
  };
  // Moving a block takes it out of the page and puts it back, and the keyboard is lost on the way: it goes back to where it was.
  // A removed block hands it to the block that took its place.
  const moved = useRef<Element | null>(null);
  const removed = useRef(-1);
  const order = visual.blocks.map((b) => b.id).join("\n");
  useLayoutEffect(() => {
    const at = moved.current;
    moved.current = null;
    if (at instanceof HTMLElement && at !== document.body && at.isConnected) at.focus({ preventScroll: true });
    const gone = removed.current;
    removed.current = -1;
    if (gone < 0) return;
    const left = center.current?.querySelectorAll<HTMLElement>(".canvas-block") ?? [];
    (left[Math.min(gone, left.length - 1)] ?? document.querySelector<HTMLElement>(".block-grid button"))?.focus();
  }, [order]);
  const move = (id: string, to: number) => {
    const next = [...visual.blocks];
    const from = next.findIndex((b) => b.id === id);
    if (from < 0) return;
    const [item] = next.splice(from, 1);
    next.splice(Math.max(0, to), 0, item);
    moved.current = document.activeElement;
    change({ blocks: next });
    setSaid(`${item!.kind} is now ${next.indexOf(item!) + 1} of ${next.length}`);
  };
  const start = (intent: VisualProject["intent"]) => {
    const next =
      intent === "app"
        ? draft
        : {
            ...draftOf("botpack"),
            name: draft.name,
            id: draft.id,
            projectId: draft.projectId,
          };
    const blocks =
      intent === "bot"
        ? [block("Trigger"), block("AI Step"), block("Handoff")]
        : visual.blocks;
    set(applyVisual(next, { ...visual, intent, blocks }));
    select(null);
  };
  const newProject = async () => {
    try {
      await store.save(draft);
      const next = await store.create("Untitled project");
      set(next);
      select(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const openProject = async (id: string) => {
    try {
      await store.save(draft);
      set(await store.project(id));
      select(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section class="visual-studio" aria-label="Visual studio">
      <div class="studio-projects">
        <Select
          ariaLabel="Project"
          width={220}
          value={draft.projectId ?? `legacy:${draft.blueprint}`}
          options={[
            { value: draft.projectId ?? `legacy:${draft.blueprint}`, label: draft.name.trim() || "Untitled app" },
            ...projects
              .filter((p) => p.id !== (draft.projectId ?? `legacy:${draft.blueprint}`))
              .map((p) => ({ value: p.id, label: p.name.trim() || "Untitled app" })),
          ]}
          onChange={(id) => void openProject(id)}
        />
        <button type="button" class="btn" onClick={() => void newProject()}>
          New project
        </button>
        <Field
          ariaLabel="Project name"
          placeholder="Project name"
          width={260}
          value={draft.name}
          onInput={(name) => {
            set({
              ...draft,
              name,
              ...(!draft.visual && !draft.projectId
                ? { id: suggestId({ name, publisherId: draft.publisherId }) }
                : {}),
            });
          }}
        />
      </div>
      <div class="intent-start" aria-label="What do you want to make?">
        {(
          [
            ["app", "Build an app", "Screens, dashboards and widgets"],
            ["skill", "Teach a skill", "Inputs, instructions and examples"],
            ["bot", "Create a bot", "Persona, triggers and handoffs"],
          ] as const
        ).map(([intent, title, sub]) => (
          <button type="button"
            key={intent}
            aria-pressed={visual.intent === intent}
            onClick={() => start(intent)}
          >
            <b>{title}</b>
            <small>{sub}</small>
          </button>
        ))}
      </div>
      <form
        class="studio-helper"
        onSubmit={(e) => {
          e.preventDefault();
          const title = prompt.trim().slice(0, 40);
          if (!title) return;
          const next = {
            ...draft,
            name: title,
            id: draft.projectId
              ? draft.id
              : suggestId({ name: title, publisherId: draft.publisherId }),
            description: prompt.slice(0, 300),
          };
          set(
            applyVisual(next, {
              ...visual,
              instructions: prompt,
              blocks: visual.blocks.map((b, i) =>
                i === 0 ? { ...b, text: title } : b,
              ),
            }),
          );
        }}
      >
        <div>
          <Field
            label="Describe it in your own words"
            width="100%"
            value={prompt}
            onInput={setPrompt}
            placeholder="A weekly team dashboard with goals and a check-in button"
          />
          <button class="btn" type="submit" disabled={!prompt.trim()}>
            Use this idea
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      <p class="sr" role="status" aria-live="polite">{said}</p>
      <p class="sr" id="studio-block-keys">Press Enter to choose this block. Press Alt with the up or down arrow to move it.</p>
      <div class="studio-panes">
        <aside class="studio-left" aria-label="Layers and blocks">
          <h3>Templates</h3>
          {["Team dashboard", "Personal tracker", "Welcome screen"].map(
            (title, i) => (
              <button type="button"
                class="studio-layer"
                onClick={() => {
                  const blocks = [
                    block("Hero"),
                    block(i === 0 ? "Metric" : i === 1 ? "List" : "Card"),
                    block("Button"),
                  ];
                  blocks[0].text = title;
                  change({ blocks });
                  setSaid(`${title} is on the canvas, ${blocks.length} blocks`);
                }}
              >
                <Icon name="grid" size={14} />
                {title}
              </button>
            ),
          )}
          <h3>Blocks</h3>
          <div class="block-grid">
            {BLOCKS.map((kind) => (
              <button type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer?.setData("text/mini-block", kind);
                  drag.current = null;
                }}
                onClick={() => add(kind)}
              >
                {kind}
              </button>
            ))}
          </div>
          <h3>Project layers</h3>
          <ol class="layer-tree">
            {visual.blocks.map((b, i) => (
              <li key={b.id}>
                <button type="button"
                  draggable
                  aria-pressed={selected === b.id}
                  onDragStart={(e) => hold(e, b.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => dropOn(e, i)}
                  onClick={() => select(b.id)}
                >
                  {i + 1}. {b.kind}{b.text.trim() && b.text.trim() !== b.kind ? ` · ${b.text.slice(0, 24)}` : ""}
                </button>
              </li>
            ))}
          </ol>
        </aside>
        <div ref={center} class={pour && visual.intent !== "skill" ? "studio-center pour-host" : "studio-center"}>
          {pour && visual.intent !== "skill" && (
            <StudioPour intent={visual.intent} blocks={visual.blocks} selected={selected} root={center} add={add}
              pourBack={(b) => { const next = { ...b, id: uniqueId() }; change({ blocks: [...visual.blocks, next] }); select(next.id); }}
              dragging={() => drag.current !== null}
              takeDrag={() => { const id = drag.current; drag.current = null; return visual.blocks.find((b) => b.id === id) ?? null; }} />
          )}
          <Toolbar roving={false} class="canvas-toolbar">
            <b>
              {visual.intent === "bot"
                ? "Flow canvas"
                : visual.intent === "skill"
                  ? "Skill steps"
                  : draft.surfaces.includes("widget")
                    ? "Widget canvas"
                    : "App screen"}
            </b>
            <span class="grow" />
            <ToolbarButton kind="plain" onClick={() => setPan(!pan)} pressed={pan}>
              Pan
            </ToolbarButton>
            <ToolbarButton kind="plain" onClick={() => setShowCode(!showCode)} pressed={showCode}>
              Code
            </ToolbarButton>
            <span class="canvas-zoom">
              <ToolbarButton
                kind="plain"
                label="Zoom out"
                title="Zoom out"
                onClick={() => setZoom(Math.max(25, zoom - 10))}
              >
                <Icon name="minus" size={12} />
              </ToolbarButton>
              <ToolbarButton kind="plain" onClick={() => setZoom(100)}>
                {zoom}%
              </ToolbarButton>
              <ToolbarButton
                kind="plain"
                label="Zoom in"
                title="Zoom in"
                onClick={() => setZoom(Math.min(200, zoom + 10))}
              >
                <Icon name="plus" size={12} />
              </ToolbarButton>
            </span>
            <ToolbarButton
              kind="primary"
              onClick={() => {
                if (!draft.visual) set(applyVisual(draft, visual));
                onPreview();
              }}
            >
              Live preview
            </ToolbarButton>
          </Toolbar>
          {/* biome-ignore lint/a11y/useSemanticElements: a test pins the region role on this div; the label names it */}
          <div
            class={`canvas-viewport${pan ? " panning" : ""}`}
            ref={viewport}
            role="region"
            aria-label="Canvas, scrolls sideways"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard-scrollable region must be focusable so the canvas can be scrolled sideways without a pointer
            tabIndex={0}
            onPointerDown={(e) => {
              if (!pan || !viewport.current) return;
              panCleanup.current();
              const el = viewport.current;
              const x = e.clientX,
                y = e.clientY,
                left = el.scrollLeft,
                top = el.scrollTop;
              el.setPointerCapture(e.pointerId);
              const move = (event: PointerEvent) => {
                el.scrollLeft = left - (event.clientX - x);
                el.scrollTop = top - (event.clientY - y);
              };
              el.addEventListener("pointermove", move);
              const finish = () => {
                el.removeEventListener("pointermove", move);
                el.removeEventListener("pointerup", finish);
                el.removeEventListener("pointercancel", finish);
                el.removeEventListener("lostpointercapture", finish);
              };
              panCleanup.current = finish;
              el.addEventListener("pointerup", finish);
              el.addEventListener("pointercancel", finish);
              el.addEventListener("lostpointercapture", finish);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const kind = e.dataTransfer?.getData("text/mini-block");
              const found = BLOCKS.find((b) => b === kind);
              if (found) add(found);
            }}
          >
            {visual.intent === "skill" ? (
              <div class="skill-steps">
                {(
                  [
                    ["inputs", "Inputs", "What will the skill need?"],
                    [
                      "instructions",
                      "Instructions",
                      "What should it do, step by step?",
                    ],
                    [
                      "examples",
                      "Examples",
                      "Show a useful input and expected answer.",
                    ],
                  ] as const
                ).map(([key, title, hint], i) => (
                  <label>
                    <span>
                      {i + 1} / {title}
                    </span>
                    <textarea
                      class="inp"
                      aria-label={title}
                      placeholder={hint}
                      value={visual[key]}
                      onInput={(e) => change({ [key]: e.currentTarget.value })}
                    />
                  </label>
                ))}
              </div>
            ) : (
              <div
                class={`artboard${visual.intent === "bot" ? " flow-canvas" : ""}`}
                style={{
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: "top left",
                }}
                aria-label="Artboard"
              >
                {visual.intent === "bot" && (
                  <svg
                    class="flow-wires"
                    width="100%"
                    height={visual.blocks.length * 128}
                    aria-label="Flow connections"
                  >
                    {visual.blocks.slice(1).map((b, i) => (
                      <path
                        key={b.id}
                        d={`M 220 ${i * 128 + 92} C 220 ${i * 128 + 120},220 ${i * 128 + 120},220 ${i * 128 + 140}`}
                        fill="none"
                        stroke="#8b80ef"
                        stroke-width="3"
                      />
                    ))}
                  </svg>
                )}
                {visual.blocks.map((b, i) => (
                  <div
                    key={b.id}
                    tabIndex={0}
                    role="group"
                    aria-label={`${b.kind}: ${b.text}`}
                    aria-describedby="studio-block-keys"
                    class={`canvas-block kind-${b.kind.toLowerCase().replace(/ /g, "-")}${selected === b.id ? " selected" : ""}`}
                    style={{
                      padding: b.padding,
                      textAlign: b.align,
                      borderColor: selected === b.id ? b.color : undefined,
                    }}
                    draggable={!pan}
                    onDragStart={(e) => hold(e, b.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => dropOn(e, i)}
                    onClick={() => select(b.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") select(b.id);
                      if (e.altKey && e.key === "ArrowUp") move(b.id, i - 1);
                      if (e.altKey && e.key === "ArrowDown") move(b.id, i + 1);
                    }}
                  >
                    {visual.intent === "bot" && <small>{b.kind}</small>}
                    <span
                      contentEditable
                      role="textbox"
                      aria-label={`Edit ${b.kind} text`}
                      onBlur={(e) => {
                        const text = e.currentTarget.textContent ?? "";
                        change({
                          blocks: visual.blocks.map((item) =>
                            item.id === b.id ? { ...item, text } : item,
                          ),
                        });
                      }}
                    >
                      {b.text}
                    </span>
                    {b.kind === "Chart" && (
                      <div class="mini-chart">
                        {[40, 70, 55, 90].map((h) => (
                          <i style={{ height: h, background: b.color }} />
                        ))}
                      </div>
                    )}
                    {selected === b.id && (
                      <div class="selection-tools">
                        <button type="button"
                          aria-label="Move block up"
                          title="Move block up"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(b.id, i - 1);
                          }}
                        >
                          <Icon name="up" size={14} />
                        </button>
                        <button type="button"
                          aria-label="Move block down"
                          title="Move block down"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(b.id, i + 1);
                          }}
                        >
                          <Icon name="down" size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          {showCode && (
            <GeneratedCode
              draft={draft}
              visual={visual}
              index={codeFile}
              onIndex={setCodeFile}
              onEdit={() => {
                if (!draft.visual) set(applyVisual(draft, visual));
                onPreview();
              }}
            />
          )}
        </div>
        <Inspector
          draft={draft}
          visual={visual}
          current={current}
          actions={actions}
          update={update}
          change={change}
          onRemove={() => {
            removed.current = visual.blocks.findIndex((b) => b.id === selected);
            change({ blocks: visual.blocks.filter((b) => b.id !== selected) });
            if (current) setSaid(`${current.kind} removed`);
            select(null);
          }}
        />
      </div>
    </section>
  );
}

/** BLD-06: the code the canvas generates, read only and following every change on the canvas. */
function GeneratedCode({
  draft,
  visual,
  index,
  onIndex,
  onEdit,
}: {
  draft: Draft;
  visual: VisualProject;
  index: number;
  onIndex(i: number): void;
  onEdit(): void;
}) {
  const files = useMemo(() => generatedFiles(draft, visual), [draft, visual]);
  const at = Math.min(index, files.length - 1);
  const file = files[at] ?? { name: "", text: "" };
  return (
    <section class="studio-code" aria-label="Generated code">
      <div class="studio-code-bar">
        {files.length > 1 ? (
          <Segmented
            label="File"
            value={String(at)}
            onChange={(v) => onIndex(Number(v))}
            items={files.map((f, i) => ({ value: String(i), label: f.name }))}
          />
        ) : (
          <b class="mono">{file.name}</b>
        )}
        <span class="grow" />
        <CopyButton text={() => file.text} label={`Copy ${file.name}`} />
        <button type="button" class="btn sm" onClick={onEdit}>
          Edit as code
        </button>
      </div>
      <textarea
        class="code mono ro"
        readOnly
        wrap="off"
        spellcheck={false}
        aria-label={`${file.name}, generated, read only`}
        value={file.text}
      />
      <p class="muted small">
        Generated from the canvas: it changes as you arrange it. A change on the canvas writes these files again, so edits made in
        Code last until the next one.
      </p>
    </section>
  );
}
