// The branch in the status bar (Labs, `labsBranches`): a press opens the menu, which loads with it. With Review and commit on
// too, the changed files beside it are a button of their own.
import { useRef } from "preact/hooks";
import { formatShortcut, Icon } from "@mini/kit";
import { COMMIT_KEY } from "../commit/BranchCount";
import { branchWord, countWord } from "../commit/model";
import { type CommitView, useCommitState } from "../commit/useCommit";
import { lazyModule } from "../lazy";
import { rowState } from "./model";
import { BRANCH_KEY, type Branches } from "./useBranches";
import { useRepoState } from "./useRepoLook";

const LazyBranchMenu = lazyModule(() => import("./BranchMenu").then((m) => m.BranchMenu));

function ChangedCount({ view }: { view: CommitView }) {
  const s = useCommitState(view.host);
  if (s.seen !== "repo") return null;
  const n = s.stale ? "not checked" : countWord(s.changes, s.doing, s.total) || "no changes";
  return <button type="button" class="sb ed-branch ed-branch-changed" aria-label={`${n}. Review and commit`} aria-expanded={view.open} title={`Review and commit (${formatShortcut(COMMIT_KEY)})`} onClick={() => (view.open ? view.leave() : view.show())}><span>{n}</span></button>;
}

export function BranchItem({ branches: b, back }: { branches: Branches; back(): void }) {
  const s = useRepoState(b.look), button = useRef<HTMLButtonElement>(null);
  const shut = s.seen === "shut" && s.shut?.kind === "access";
  if (s.seen !== "repo" && !shut) return null;
  const name = shut ? "git" : branchWord(s), more = shut ? "not allowed" : rowState({ name, ref: name, place: "open", subject: "", at: 0, send: s.ahead, get: s.behind });
  const r = b.open ? button.current?.getBoundingClientRect() : undefined;
  // The menu gives the focus back to what opened it as it goes; the text takes it after that.
  const close = (toText?: boolean) => { b.close(); if (toText) setTimeout(back); else button.current?.focus(); };
  return (
    <span class="ed-branch-both">
      <button ref={button} type="button" class="sb ed-branch" aria-haspopup="dialog" aria-expanded={b.open} aria-label={`${shut ? "git is not allowed here" : s.branch ? `Branch ${name}` : "No branch"}${more && !shut ? `, ${more}` : ""}. Branches`} title={`${shut ? "See why" : more ? `${name}: ${more}` : "Switch branches"} (${formatShortcut(BRANCH_KEY)})`} onClick={() => (b.open ? b.close() : b.show())}>
        <Icon name="branch" size={12} /><span class="ed-branch-n">{name}</span>{shut && <span class="ed-branch-c">, not allowed</span>}
      </button>
      {b.commits.on && !shut && <ChangedCount view={b.commits} />}
      {b.open && <LazyBranchMenu branches={b} x={r?.left ?? 8} y={(r?.top ?? window.innerHeight) - 6} onClose={close} />}
    </span>
  );
}
