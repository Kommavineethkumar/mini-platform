import sys
s=sys.stdin.read()
def swap(old,new):
    global s
    assert s.count(old)==1,old
    s=s.replace(old,new,1)
if sys.argv[1] == "controller":
    swap('import { activeHandoffScope } from "./handoffScope";','import { activeHandoffScope } from "./handoffScope";\nimport type { ProjectDraftReview } from "./ProjectDraftChoice";')
    swap('  private preparingProjectDraft: AgentSession | undefined;','  private preparingProjectDraft: AgentSession | undefined;\n  private projectDraftReviews = new WeakMap<ProjectDraftReview, () => boolean>();')
    swap('  /** Explicitly scope the currently unsent new chat. Binding preserves its composer and attachment owner. */\n  async prepareCurrentProjectDraft(): Promise<boolean> {','''  /** Review the named destination without creating a chat or changing the draft's owner. */
  async reviewCurrentProjectDraft(): Promise<ProjectDraftReview | undefined> {
    const scope = activeHandoffScope(this.mini.context);
    if (!scope || this.openId() || this.state.session.running || this.state.failedSend || this.preparingProjectDraft) return;
    const nav = this.navSeq, rev = this.draftRevision(undefined), attachments = this.state.attachments;
    const key = JSON.stringify(scope);
    const current = () => !this.disposed && nav === this.navSeq && !this.openId() && !this.state.session.running
      && this.draftRevision(undefined) === rev && this.state.attachments === attachments
      && JSON.stringify(activeHandoffScope(this.mini.context)) === key;
    const review = await this.projectDraftTarget(scope);
    if (!review || !current()) return;
    this.projectDraftReviews.set(review, current);
    return review;
  }

  private async projectDraftTarget(scope: NonNullable<ReturnType<typeof activeHandoffScope>>): Promise<ProjectDraftReview | undefined> {
    const me = await this.mini.portal.request<{
      user?: { id: string; name?: string };
      orgs?: Array<{ id: string; name?: string; workspaces?: Array<{ id: string; projects?: Array<{ id: string; name: string }> }> }>;
    }>(scope.account, "GET", "/me");
    const org = me?.orgs?.find(o => o.id === scope.org);
    const workspace = scope.workspace.split("/").at(-1);
    const project = org?.workspaces?.find(w => w.id === workspace)?.projects?.find(p => p.id === scope.project);
    if (!project?.name?.trim() || !me.user?.id) return;
    return Object.freeze({ account: me.user.name || scope.account, organisation: org?.name || scope.org,
      project: project.name, author: me.user.id });
  }

  /** Explicitly scope the currently unsent new chat. Binding preserves its composer and attachment owner. */
  async prepareCurrentProjectDraft(review: ProjectDraftReview): Promise<boolean> {
    const approved = this.projectDraftReviews.get(review);
    if (!approved?.()) return false;''')
    swap('    this.preparingProjectDraft = session;\n    try {\n      const me =', '    this.projectDraftReviews.delete(review);\n    this.preparingProjectDraft = session;\n    try {\n      const me =')
    start=s.index('      const me =',s.index('    this.projectDraftReviews.delete(review);'))
    end=s.index('      const now = Date.now()',start)
    s=s[:start]+'''      const target = await this.projectDraftTarget(scope);
      if (!current() || !approved()) return false;
      if (!target || JSON.stringify(target) !== JSON.stringify(review)) {
        this.note("The project or signed-in account changed. Review the destination again; your draft is still private.");
        return false;
      }
'''+s[end:]
    swap('project: project.name.slice(0, 40), projectId: reviewedProject,','project: review.project.slice(0, 40), projectId: reviewedProject,')
else:
    # Type-only Controller can import the review shape without adding a runtime cycle.
    marker='import type { Controller, UiState } from "./controller";'
    if marker not in s:
        marker=next(line for line in s.splitlines() if 'from "./controller";' in line)
    swap(marker,marker+'\nimport { ProjectDraftChoice } from "./ProjectDraftChoice";')
    swap('      <div class="composer-inner">','''      <div class="composer-inner">
        {!convId && !compact && !to && !running && !s.contextReview && c.mini?.context?.account && c.mini.context.project &&
          typeof c.reviewCurrentProjectDraft === "function" && <ProjectDraftChoice c={c} />}''')
sys.stdout.write(s)
