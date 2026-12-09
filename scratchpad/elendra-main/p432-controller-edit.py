import sys
s=sys.stdin.read()
old='  private binding: { id: string } | undefined;'
assert s.count(old)==1
s=s.replace(old,old+'\n  private preparingProjectDraft: AgentSession | undefined;',1)
old='  /** Put a chat under a real project: its runs, its memory and the calls it makes use that project\'s context. Null: none. */'
assert s.count(old)==1
s=s.replace(old,'''  /** Explicitly scope the currently unsent new chat. Binding preserves its composer and attachment owner. */
  async prepareCurrentProjectDraft(): Promise<boolean> {
    const scope = activeHandoffScope(this.mini.context);
    if (!scope || this.openId() || this.state.session.running || this.state.failedSend || this.preparingProjectDraft) return false;
    const session = this.session;
    if (this.starting.has(session) || this.pending.includes(session)) return false;
    const nav = this.navSeq, revision = this.draftRevision(undefined), attachments = this.state.attachments;
    const reviewedProject = this.mini.context.project;
    const key = JSON.stringify(scope);
    const current = () => !this.disposed && this.navSeq === nav && !this.openId() && this.draftSession === session
      && this.draftRevision(undefined) === revision && this.state.attachments === attachments
      && this.mini.context.project === reviewedProject && !session.snapshot.running && !session.snapshot.queue.length
      && JSON.stringify(activeHandoffScope(this.mini.context)) === key;
    this.preparingProjectDraft = session;
    try {
      const me = await this.mini.portal.request<{ orgs?: Array<{ id: string; workspaces?: Array<{ id: string; projects?: Array<{ id: string; name: string }> }> }> }>(scope.account, "GET", "/me");
      if (!current()) return false;
      const workspace = scope.workspace.split("/").at(-1);
      const project = me?.orgs?.find(o => o.id === scope.org)?.workspaces?.find(w => w.id === workspace)?.projects?.find(p => p.id === scope.project);
      if (!project?.name?.trim()) {
        this.note("This project is not available. Your draft is still private.");
        return false;
      }
      const now = Date.now(), id = partId("conv");
      await this.store.saveConversation({
        id, title: "New chat", createdAt: now, updatedAt: now, items: [], history: [],
        project: project.name.slice(0, 40), projectId: reviewedProject, projectWorkspace: scope.workspace,
      });
      if (!current()) return false;
      this.claimFor(session, id);
      session.open(id);
      return true;
    } catch {
      if (current()) this.note("Could not prepare this project chat. Your draft was not sent.");
      return false;
    } finally {
      if (this.preparingProjectDraft === session) this.preparingProjectDraft = undefined;
    }
  }

'''+old,1)
old='''    const t = text.trim();
    if (!t) return;
    if (!opts.literal && /^\\/schedule'''
replacement='''    const t = text.trim();
    if (!t) return;
    if (!this.openId() && this.preparingProjectDraft && this.preparingProjectDraft === this.draftSession) {
      this.note("Wait for the project chat to be ready before sending.");
      return false;
    }
    if (!opts.literal && /^\\/schedule'''
assert s.count(old)==1
s=s.replace(old,replacement,1)
sys.stdout.write(s)
