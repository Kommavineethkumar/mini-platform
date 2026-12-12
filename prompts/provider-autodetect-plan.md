# Plan: zero-setup provider detection (T3 Code style)

## Why providers don't show today
- Detection (`crates/mini-host/src/model_discovery.rs`) finds only local HTTP runtimes (Ollama :11434, LM Studio :1234, llama.cpp :8080) and 4 env vars (`OPENAI_/ANTHROPIC_/GEMINI_/GOOGLE_API_KEY`).
- Nothing looks for installed coding-agent CLIs (`claude`, `codex`, `gemini`, `opencode`, `cursor-agent`) or their sign-in state (`~/.claude`, `~/.codex/auth.json`, keychain).
- There is no login-shell env import. A GUI-launched Mini doesn't see keys or the PATH set in `.zshrc` (`~/.local/bin`, Homebrew, `~/.opencode/bin`).
- Nothing runs at startup. Onboarding auto-connects one item, once (`ui/shell/src/pages/onboarding/index.tsx:62`). Agent CLIs need a manual flow: register in Settings → Models → registry, then turn on "use for turns", then run the check that lists models.
- A local agent appears in the picker only if `allowTurns` is on and `status.models` is non-empty, and never while the vault is locked (`crates/mini-host/src/env.rs:67`).
- On this Mac: Claude Code (signed in; default profile plus 7 `~/.claude-*` profiles), Codex (signed in), OpenCode and Cursor Agent are installed. No API keys are in the env. The only saved provider is Ollama at `stellar:11434`, which is unreachable.

The host can already *run* the agents: Claude through stream-JSON (`claude_runtime.rs`), Codex through `app-server`, Gemini and OpenCode through ACP, and sign-in through `provider_login.rs`. The missing part is **detection and automatic registration**.

## Phase 1 — host detection (Rust, ≤5 files)
- `shell_env.rs` (new): on macOS/Linux, import PATH and known key vars from the user's login shell once at startup (`$SHELL -ilc env`, with a timeout). It merges values; it never overrides.
- `agent_detect.rs` (new): a table of known agents, each with binaries, extra install dirs, the launch registration (command/args, from what `acp_registration` / `provider_login` already support), sign-in evidence (auth file or keychain item, presence only, never read), and profile dirs (`~/.claude-*` → `CLAUDE_CONFIG_DIR`). Each result row is `installed | signedIn | needsSignIn | unsupported`.
- `model_discovery.rs`: more key vars (OpenRouter, Groq, Mistral, DeepSeek, xAI → `openai_compatible` with known base URLs).
- `api.rs`: `GET /models/providers/discover` also returns `agents: [...]`.
- `lib.rs`: wiring.
- Tests: a fake HOME and PATH with stub CLIs and auth files, covering each state, profile dirs, a missing shell, and a shell timeout.

## Phase 2 — automatic registration (host)
- At startup, and from a "Rescan" endpoint, register every signed-in agent that isn't registered yet (deduplicated by command, args and profile), then run `check()` in the background to fill models, then emit `models.changed`.
- Remember removals (a tombstone), so an agent the user deleted is never re-added.
- A locked vault: detected agents show as "locked" instead of disappearing.
- Tests: idempotent rescan, tombstones, and a check failure (still listed, with the reason).

## Phase 3 — UI
- Settings → Models: a "Detected on this Mac" list with a status chip, an on/off toggle, Sign in (an existing endpoint), and Rescan.
- Agent model picker: group by provider ("Claude Code · naga", "Codex", "Ollama"). An unreachable provider shows as disabled with its reason.
- Files: `Models.tsx`, `client.ts`, Agent `Composer.tsx` / `controller.ts`.

## Phase 4 — verification
- typecheck plus full suites, `cargo test -p mini-host`.
- A real host on a fresh profile on this Mac: Claude Code, Codex and OpenCode appear with models and no clicks. Model listing only; no paid turns unless you approve one.

## Decisions (user, answered)
1. Signed-in agents are **turned on automatically**. The user can turn each one off; a removal is remembered.
2. **All Claude profiles** become providers (`~/.claude` plus every `~/.claude-*` holding credentials), named "Claude Code · <suffix>".
3. Env API keys are **read live from the env**. Nothing is copied to the vault, and the provider disappears when the var is unset.
4. **Skip Cursor Agent** (no supported turn protocol).
