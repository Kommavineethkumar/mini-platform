// What a person sees of the desks (./useDesks): the project's name in front of the tabs, and on a tab whose file is in another
// project that project's tile, with its name in words.
import { deskName, type DeskProject, ProjectChip, ProjectSwatch, type ProjectDesk } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { DeskId } from "./model";
import "./desk.css";

const inWords = (p: DeskProject): string => (p.name ? `In ${p.name}` : "In a project");

/** The row of tabs with the project's name in front of it, which stays when no file is open. Without a project, the tabs alone. */
export function DeskRow({ word, openIn, children }: { word: ProjectDesk | null; openIn: (desk: DeskId) => string; children: ComponentChildren }) {
  if (!word?.projects.length) return <>{children}</>;
  return (
    <div class="desk-row" data-mini-region="tabs" data-mini-region-label="Open files">
      <ProjectChip desk={word} openIn={openIn} />
      {children}
    </div>
  );
}

export const withProject = (title: string, of: DeskProject | null): string => (of ? `${title} · ${inWords(of)}` : title);
/** The tile goes before the file's own icon, away from the dot of unsaved edits; the words after its name. */
export const TabTile = ({ of }: { of: DeskProject | null }) => (of ? <ProjectSwatch color={of.color || "var(--muted)"} /> : null);
export const TabWords = ({ of }: { of: DeskProject | null }) => (of ? <span class="sr-only">, {inWords(of)}</span> : null);

/** The heading of the screen with no file open. */
export const nothingOpenIn = (p: DeskProject): string => `No files open in ${p.name ? deskName(p) : "this project"}`;
