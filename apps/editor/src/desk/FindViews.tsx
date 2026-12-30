// The projects in the panels that find things (./finding): the project a row's file is in, and the choice of where a search looks.
import { Button, deskName, type DeskProject, ProjectSwatch, Segmented } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { type FindScope, inScope, scopeName } from "./finding";

/** How a row's own words say it, for the ones that spell out their name: ", in Shop". */
export const otherWords = (of: DeskProject | null | undefined): string => (of ? `, in ${of.name || "another project"}` : "");

/**
 * Another project's tile and, in quiet text, its name. In a narrow pane the name goes, whole, before the file's own is cut (desk.css);
 * what is read aloud stays. `children` takes the name's place.
 */
export const OfProject = ({ of, children }: { of: DeskProject | null | undefined; children?: ComponentChildren }) => (of ? (
  <span class="desk-of">
    <span class="sr-only">{otherWords(of)}</span>
    <span class="desk-of-t"><ProjectSwatch color={of.color || "var(--muted)"} /></span>
    {children ?? (of.name && <span class="desk-of-n" aria-hidden="true">{deskName(of)}</span>)}
  </span>
) : null);

/** "Shop" or "Everywhere". `onLook` comes after the choice: the keyboard goes back to the field, unless it is what chose. */
export function WhereToLook({ scope, disabled, onLook }: { scope: FindScope; disabled?: boolean; onLook(): void }) {
  return (
    <fieldset class="find-where" disabled={disabled}>
      <Segmented kind="choice" label="Where to look" value={scope.everywhere ? "all" : "project"} onChange={(v) => { scope.look(v === "all"); onLook(); }}
        items={[{ value: "project", label: <span class="find-where-n" title={`The folder ${scope.folder}`}>{scopeName(scope.project)}</span> }, { value: "all", label: "Everywhere" }]} />
    </fieldset>
  );
}

/** Nothing was found in the project: the way to look in the whole workspace, with what is there once that is known. */
export const LookEverywhere = ({ scope, found, onLook }: { scope: FindScope; found: string | null; onLook(): void }) => (
  <div class="find-else"><Button size="sm" onClick={() => { scope.look(true); onLook(); }}>Look everywhere</Button><span role="status">{found}</span></div>
);
export const nothingWords = (typed: string, scope: FindScope | null | undefined, matchCase = false, wholeWord = false, folder?: string, regex = false): string => `“${typed}”${folder ? ` in ${folder}` : scope && !scope.everywhere ? ` ${inScope(scope.project)}` : ""}${matchCase || wholeWord || regex ? ` with ${[matchCase && "Match case", wholeWord && "Whole word", regex && "Regex"].filter(Boolean).join(" and ")} on` : ""}.`;
