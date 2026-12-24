// The film as an article: the same scenes, to read at one's own pace. Drawings stand still here, and what is said only to those who ask
// for more is a press away.
import type { Scene } from "@mini/boardkit";
import { Button } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { ownKeys } from "./BoardDock";
import { line, sections, type LiveFilm, type Telling } from "./film";
import type { Picture } from "./filmPicture";

export interface FilmArticleProps {
  film: Pick<LiveFilm, "title" | "scenes" | "active">;
  telling: Telling;
  pictures(s: Scene): Picture[];
  /** The scene that was showing: the article opens there. */
  at: string | undefined;
  watch(id: string): void;
  close(): void;
  /** Room at the end for the box. */
  foot: number;
}

export function FilmArticle({ film, telling, pictures, at, watch, close, foot }: FilmArticleProps) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = root.current, to = at && film.scenes[0]?.id !== at ? [...(el?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])].find((n) => n.dataset.scene === at) : null;
    if (el && to) el.scrollTop = to.offsetTop - 24;
    el?.focus({ preventScroll: true });
  }, []);
  return (
    <section ref={root} class="film-article" tabIndex={-1} aria-label="The board as an article" onWheel={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { ownKeys(e); if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); close(); } }}>
      <article style={{ paddingBottom: `${foot + 48}px` }}>
        <h1>{film.title}</h1>
        {sections(film.scenes).map((part) => (
          <section key={part.scenes[0].id}>
            {part.title && <h2>{part.title}</h2>}
            {part.scenes.map((s) => (
              <div key={s.id} data-scene={s.id}>
                <p>{line(s, telling)}{s.source && <> <span class="film-source">{s.source.url ? <a href={s.source.url} target="_blank" rel="noopener noreferrer">{s.source.name}</a> : s.source.name}</span></>}</p>
                {pictures(s).map((d) => <img key={d.key} class="film-figure" src={d.src} width={d.w} height={d.h} alt={d.words} />)}
                {s.more && !telling.deep && <details><summary>How it works underneath</summary><p>{s.more}</p></details>}
                {s.weighed && <details><summary>What else was considered</summary><p>{s.weighed}</p></details>}
                {s.show?.length ? <Button size="sm" kind="ghost" class="flush" onClick={() => watch(s.id)}>Show on the board</Button> : null}
              </div>
            ))}
          </section>
        ))}
        {film.active && <p class="film-more" role="status">The work goes on, and this grows with it.</p>}
      </article>
    </section>
  );
}
