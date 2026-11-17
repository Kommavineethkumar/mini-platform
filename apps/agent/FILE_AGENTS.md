# File-defined agents

Create `.mini/agents/scout.md` in a project or workspace:

```markdown
---
name: scout
description: Locate code and report evidence
mode: read
maxSteps: 12
allowedActions: [files.*, editor.read.v1]
skills:
  - research
---
Find the code relevant to the task. Report file paths and evidence.
```

Ask the agent to delegate to `scout`. Loaded names and descriptions appear in the parent model's system prompt. Both `delegate` and `delegate_parallel` accept file role names. Parallel delegation still requires multiple read sources. These definitions do not create persistent bots or schedules.

For profile agents, set **Agent files** in Agent settings to a JSON string:

```json
[{"filename":"scout.md","content":"---\nname: scout\nmode: read\n---\nFind relevant code and report evidence."}]
```

Skills use the host's `<profile>/skills` folder through dedicated host operations. Those operations cannot read arbitrary profile agent files. The `agents` profile setting provides user-level definitions without adding a host capability or using workspace paths for profile data. UI and headless worker runs read the same setting.

The frontmatter supports `name`, `description`, `model`, `mode`, `maxSteps`, `allowedActions`, and `skills`. `name` is required, lowercase, and at most 64 characters using letters, digits, underscores, or hyphens. Built-in names and `custom` are reserved. `description` defaults to empty and is limited to 300 characters in the catalog. `model` uses the existing model key format, such as `provider::model`. `mode` is `read`, `ask`, or `full`. `maxSteps` is an integer from 1 to 50. The prompt body is required.

This parser supports plain or quoted scalar strings and inline or indented string lists. It rejects unknown and duplicate fields. It does not support full YAML constructs such as multiline scalars or anchors. Lists allow at most 32 nonempty strings, each at most 300 characters.

Project agents override profile agents of the same name. Project files load in filename order, and profile files follow their list order. Later definitions win within one source. Built-in roles stay reserved. Invalid files are skipped with a run notice. Fix the file before using that name. A missing project directory is optional.

Loading allows at most 64 Markdown files per source, 64 KiB per file, 256 KiB of combined file content, and five seconds for settings and project reads. Directory listings over 4,096 entries are rejected. Only direct Markdown filenames are accepted. The loader constructs paths under `.mini/agents` and uses `files.list.v1` with `editor.read.v1` or `files.read.v1`, including the run's project context and permission rules. It requires both a listing action and a reader for project agents.

Role permissions and step limits can only narrow the parent's limits. `allowedActions` follows the existing bot allowlist behavior: reads remain available, while writes must match both the parent's and role's lists. An empty list prevents writes. Role skills load through the existing bounded bot-skill prompt path. The role's model is a default that an explicit delegation model can override.

Run verification with:

```sh
pnpm --filter @mini-app/agent typecheck
pnpm --filter @mini-app/agent test
```
