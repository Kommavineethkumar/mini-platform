// The head of the file list in a project with a folder here (./treeHome): the project's name where "Files" stands, and the way to every
// file and back. And what stands in the list when the project's folder is not there.
import { Button, ProjectSwatch } from "@mini/kit";
import type { TreeLists } from "./useTreeHome";

export function TreeHomeHead({ list }: { list: TreeLists }) {
  const { home, words } = list;
  if (!home.project) return <span class="grow">Files</span>;
  return (<>
    {home.root ? <span class="grow tree-home"><ProjectSwatch color={home.project.color || "var(--muted)"} /><span class="tree-home-n" title={`The folder ${home.folder}`}>{words.head}</span></span> : <span class="grow">{words.head}</span>}
    {/* One control on the screen: when the folder is missing the list itself has it. */}
    {list.gone === null && <Button kind="ghost" size="sm" class="tree-other" label={words.title} title={words.title} onClick={list.other}><span class="tree-other-n">{words.go}</span></Button>}
  </>);
}

/** The project's folder can't be listed. Nothing is made and nothing else is shown by itself. */
export const TreeHomeGone = ({ list, onRetry }: { list: TreeLists; onRetry(folder: string): void }) => (
  <div class="tree tree-gone">
    <div class="tree-note">
      <p role="status"><b>{list.home.folder}</b> {list.gone}</p>
      <Button size="sm" class="tree-other" onClick={list.other}>{list.words.title}</Button>
      <Button size="sm" kind="ghost" label={`Retry reading ${list.home.folder}`} onClick={() => onRetry(list.home.folder)}>Retry</Button>
    </div>
  </div>
);
