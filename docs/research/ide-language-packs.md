# IDE language packs: research and proposal

Scope: the developer IDE that decision D1 (`docs/DECISIONS.md`) asks for, built on the Editor app (`apps/editor`, CodeMirror 6 over `host.fs`). It closes the language gaps in `docs/research/apps/editor.md` (G4 find in files, G5 git, G9 language intelligence, G15 symbols, G16 format on save, G19 debugger).
Researched 2026-11-08. Research and proposal only: no code, config or test was changed, and nothing was committed.
"Measured" means read from a registry or artifact listing on the research date. "Unverified" means not checked here and needs a spike before anyone relies on it.

## 1. Summary

| Question | Proposal |
| --- | --- |
| What the core contains | Editor shell, tree, tabs, quick open, find in files, git status, task panel, diagnostics panel, and one generic LSP and DAP client. No language-specific code. Plain text, Markdown and JSON stay in core. |
| Unit of a pack | A `.minipkg` app with a `languagePack` block, installed the way engine packs are (`docs/CONTRACT.md` § 3.6). |
| Install | Triggered by a file type or a workspace marker. A banner shows the download size and licences. Nothing downloads without a yes. |
| Main transport gap | `host.service` only proxies HTTP and WebSocket to a TCP port (CONTRACT § 3.5). Most language servers speak stdio, so the contract needs a stdio mode or each pack needs a bridge. |
| Java download | Temurin 21 (207.9 MB) plus Eclipse JDT LS 1.63.0 (48.8 MB) when no JDK is installed. |
| First packs | Java, TypeScript/JavaScript, Rust, Python, Go. Java and TypeScript first. |

## 2. How the reference products package language support

| Product | Unit of packaging | When it loads | Language server | Debugger | Highlighting | Lesson for Mini |
| --- | --- | --- | --- | --- | --- | --- |
| VS Code | Extension (`package.json` plus code) | Activation events such as `onLanguage` and `workspaceContains`. Since 1.74, contributed languages, commands and views load without a matching event ([activation events](https://code.visualstudio.com/api/references/activation-events)). | The extension starts the server through an LSP client library (`vscode-languageclient`, MIT). | `contributes.debuggers`. Executable mode talks over stdin and stdout, server mode connects over TCP ([debugger guide](https://code.visualstudio.com/api/extension-guides/debugger-extension)). | TextMate JSON grammars, with LSP semantic tokens on top ([syntax guide](https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide)). | Declarative contributions plus lazy activation keep the core small. Copy this model. |
| Zed | Extension: `extension.toml` plus Rust compiled to `wasm32-wasip2` ([developing extensions](https://zed.dev/docs/extensions/developing-extensions)). | Per language, from `languages/<name>/config.toml` ([languages](https://zed.dev/docs/extensions/languages)). | `[language_servers.<name>]` in the manifest. The extension code returns the launch command and can download files, read GitHub releases and install npm packages ([zed_extension_api](https://docs.rs/zed_extension_api/latest/zed_extension_api/)). | Debugger extensions, also in Rust. | Tree-sitter grammars declared by git repository and revision, compiled with wasi-sdk. | Closest precedent: the extension fetches its server at run time in a sandbox. Mini cannot run plugin WASM today, so the same shape must be host-side. |
| JetBrains IntelliJ | Plugin (`plugin.xml`). | A server support provider in `lsp.xml` starts the server when a matching file opens ([LSP API](https://blog.jetbrains.com/platform/2025/09/the-lsp-api-is-now-available-to-all-intellij-idea-users-and-plugin-developers/)). | The LSP API is open to all IDEA users and plugin developers since 2025. The article says it is an addition, not a replacement for the native language API. | Native debugger APIs. | PSI (native). | LSP is a second path beside native PSI. Java in IntelliJ still uses native code. |
| JetBrains Fleet | Own plugin platform. | n/a | n/a | n/a | n/a | Discontinued: downloads ended on 22 December 2025 ([ITPro](https://www.itpro.com/software/development/jetbrains-is-mothballing-its-fleet-ide-service-heres-what-developers-need-to-know)). Do not design around it. |
| Neovim with mason.nvim (Apache-2.0) | Plugin plus package registries. | On demand per file type. | Mason installs language servers, debug adapters, linters and formatters into a `mason` folder in Neovim's data directory and links the executables into one `bin/` on PATH ([mason.nvim](https://github.com/mason-org/mason.nvim)). | Same install path. | Handled by a separate plugin (nvim-treesitter). | Install tools into a private folder and expose one bin folder. The README fetched here does not describe checksums or version pins (unverified). |
| Helix | Configuration only (`languages.toml`). A plugin system is not described in the pages read. | Per file type. | `[language-server.<name>]` with command, args and config. A language lists its servers in priority order ([languages guide](https://docs.helix-editor.com/languages.html)). | Not verified in this pass. | `[[grammar]]` entries with a git source and revision. `hx --grammar fetch` and `hx --grammar build` build them. | Data, not code, describes a language. This is the right model for the pack manifest. |

Adopt: VS Code's declarative contributions and lazy activation; Zed's runtime download, but host-side and verified by hash; Mason's private install folder; Helix's data-only language definitions.

## 3. Protocol basics

| Protocol | What it is | What Mini needs | Notes |
| --- | --- | --- | --- |
| Language Server Protocol | JSON-RPC 2.0 messages. Each message has a Content-Length header and a body. The 3.17 specification is the page read here; the same page lists 3.18 as newer ([LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/)). | A client that starts the server, sends `initialize`, and then `didOpen` and `didChange`. Features in order of value: diagnostics, completion, hover, definition, references, rename, formatting, code actions, workspace symbols. | Covers G9, G15 and G16 in the editor gap list. Client capabilities are negotiated at initialize, so an older pack can use a newer server. |
| Debug Adapter Protocol | Request, response and event messages. Responses name the request they answer and carry a success flag ([DAP](https://microsoft.github.io/debug-adapter-protocol/specification)). | Start with `initialize`, then `launch` or `attach`, `setBreakpoints`, `configurationDone`. Then handle `stopped` and `output` events, and use `stackTrace`, `continue` and `next`. | Covers G19. Java's debug bundle returns a TCP port when a session starts, which fits `host.service`. debugpy can also listen on TCP (not checked here). |
| Tree-sitter | Incremental parser. Grammars are C sources built to native code or to WebAssembly. | Highlighting, folds and an outline, computed in a worker. | `web-tree-sitter` (MIT, 0.27.2, 4.7 MB unpacked on npm) runs the WebAssembly grammars in a browser. |
| Lezer (CodeMirror) | Incremental parsers packaged for npm, used by CodeMirror language packages. | Highlighting inside the webview with no WebAssembly step. | `@lezer/java` (MIT, 1.1.5, 0.22 MB unpacked) exists for Java. Check each other language before choosing. |
| TextMate | Regular-expression grammars in JSON. | Not needed. | VS Code uses them; Mini does not need them. |

## 4. Highlighting: where the grammar comes from

- Core: keep CodeMirror 6 (MIT) as the editor, as `apps/editor/src/lang.ts` already does, loading each language as its own chunk.
- Pack: a pack may bring a Lezer parser (for Java, `@lezer/java`) or a tree-sitter WebAssembly grammar with a sha256 in its manifest. Zed builds its grammars the same way with wasi-sdk.
- Highlighting never waits for the language server. The server only adds semantic information (symbols, types, diagnostics) when it is ready.
- Move `@codemirror/lang-javascript` and other per-language packages out of the core build once the TypeScript pack ships. The Editor's built output is 824 KB on disk: a 469 KB main chunk, which includes the CodeMirror core, and language chunks of 45 to 85 KB each.

## 5. Java specifics

| Component | Role | Licence | Size (measured) | Requirement |
| --- | --- | --- | --- | --- |
| Eclipse JDT LS 1.63.0 | Language server | EPL-2.0 ([repo](https://github.com/eclipse-jdtls/eclipse.jdt.ls)) | 48.8 MB tar.gz; the `repository` folder next to it is 133.5 MB ([milestones](https://download.eclipse.org/jdtls/milestones/1.63.0/)) | JDK 21 or newer at run time |
| java-debug (microsoft/java-debug) | Debug adapter, loaded as a bundle into JDT LS | EPL-1.0 ([repo](https://github.com/microsoft/java-debug)) | Not measured | Runs inside JDT LS. Starting a session returns a TCP port. |
| vscode-java-debug | VS Code's glue around java-debug | MIT ([repo](https://github.com/microsoft/vscode-java-debug)) | Not measured | Not needed. Mini needs its own DAP client, so take the bundle, not this extension. |
| Temurin 21.0.13+9, linux x64 | JDK when none is found | GPLv2 with Classpath Exception (third-party summary; confirm with Adoptium) | 207.9 MB tar.gz ([Adoptium API](https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse)) | Provides the runtime for JDT LS, Gradle and Maven |
| google-java-format | Formatter | Apache-2.0 (npm metadata) | Not measured | JDK |
| Gradle | Build and test tasks | Apache-2.0 (unverified here) | Not measured | Prefer the project's `./gradlew`. The Gradle docs describe the Tooling API for tools that embed Gradle ([integration](https://docs.gradle.org/current/userguide/third_party_integration.html)). |
| Maven | Build and test tasks | Apache-2.0 (unverified here) | Not measured | Prefer `./mvnw` |

Notes on the Java pack:

- JDT LS in direct launch needs a `-configuration` folder and a `-data` folder. The data folder must differ for each workspace. The sample launch uses `-Xmx1G`. The bundled `bin/jdtls` wrapper needs Python 3.9, so Mini should not depend on it.
- The launcher jar name contains a version, so the pack needs a small resolver step, or the host must expand a glob. Neither is in the contract today.
- JDK detection order: `JAVA_HOME`; then `java` on PATH, if its major version is 21 or newer; then `/usr/libexec/java_home` on macOS; then the Windows registry. If none fits, download Temurin from the Adoptium API. The API returns the binary's sha256 and size, which the host checks before unpacking.
- A task that streams build output should use `host.pty`. `host.process` is bounded in output and time (CONTRACT § 3), so it suits short checks only.
- Gradle and Maven wrappers are project code. Running them runs project build scripts. See the trust rule in § 10.

## 6. Download sizes and licences of the first servers

| Language | Component | Licence | Download or package size | Runtime needed | Source of the figure |
| --- | --- | --- | --- | --- | --- |
| Java | Eclipse JDT LS 1.63.0 | EPL-2.0 | 48.8 MB tar.gz | JDK 21+ | download.eclipse.org listing |
| Java | Temurin JDK 21 (linux x64) | GPLv2 + Classpath Exception | 207.9 MB tar.gz | none | Adoptium API |
| TypeScript and JavaScript | typescript-language-server 6.0.3 | Apache-2.0 | 2.4 MB unpacked (npm) | Node.js | npm registry |
| TypeScript and JavaScript | typescript 7.0.2 (compiler the server uses) | Apache-2.0 | 2.5 MB unpacked (npm); platform binaries not measured | Node.js | npm registry |
| TypeScript and JavaScript | vtsls 0.3.0 (alternative server) | MIT | 37.6 KB unpacked (wrapper; needs a TypeScript install) | Node.js | npm registry |
| TypeScript and JavaScript | Prettier 3.9.10 (formatter) | MIT | 9.96 MB unpacked | Node.js | npm registry |
| TypeScript and JavaScript | Biome 2.6.6 (formatter and linter) | MIT OR Apache-2.0 | 1.09 MB unpacked, plus a native binary per platform | none | npm registry |
| Rust | rust-analyzer (release 2026-11-02) | MIT OR Apache-2.0 | 14.6 MB gz (linux x64); 13.6 MB (macOS arm64); 17.2 MB zip (windows x64) | none for the server; a Rust toolchain for builds | GitHub release assets ([release](https://github.com/rust-lang/rust-analyzer/releases/tag/2026-11-02)) |
| Rust | CodeLLDB (debugger) | MIT ([repo](https://github.com/vadimcn/codelldb)) | Not measured | LLDB (bundling unverified) | repo |
| Python | basedpyright 1.40.2 | MIT ([PyPI](https://pypi.org/project/basedpyright/)) | 13.7 MB wheel | Python 3.10+ | PyPI |
| Python | Pyright 1.1.414 (alternative) | MIT | 19.5 MB unpacked | Node.js | npm registry |
| Python | Ruff 0.17.4 (lint and format) | MIT ([PyPI](https://pypi.org/project/ruff/)) | 10.6 MB wheel | none | PyPI |
| Python | debugpy 1.8.22 (debugger) | MIT ([PyPI](https://pypi.org/project/debugpy/)) | Not measured | Python 3.10+ | PyPI |
| Go | gopls | BSD-3-Clause ([pkg.go.dev](https://pkg.go.dev/golang.org/x/tools/gopls)) | Built from source with `go install` | Go toolchain | pkg.go.dev |
| Go | Delve (`dlv dap`) | MIT ([pkg.go.dev](https://pkg.go.dev/github.com/go-delve/delve)) | Built from source | Go toolchain | pkg.go.dev |
| Core | CodeMirror 6 (view 6.43.15, state 6.7.6) | MIT | 1.26 MB and 0.44 MB unpacked | none | npm registry |

Sizes are download or package sizes, not installed sizes. Installed sizes of a JDK and of Node.js were not measured.

## 7. What the core contains

| Area | In core | Reason | Reference |
| --- | --- | --- | --- |
| Editor | CodeMirror 6 with the current base extensions | Already in the Editor app | Editor bundle 824 KB on disk; Mini release binary 16.1 MB (`target/release/mini` on this machine) |
| Shell | Tree, tabs, quick open, find in files, go to line | G3, G4 in the editor gap list | No language code |
| Git | Status and diff through a `git` entry in a `host.process` allowlist | G5 | Install review text needed |
| Language client | One LSP client and one DAP client. Diagnostics, completion and hover UI. | G9 | Generic: no language names in core |
| Tasks | Panel that lists tasks from packs and runs them in `host.pty` | Build and test | Each pack declares its tasks |
| Format on save | Calls the formatter a pack declares | G16 | `host.process` allowlist |
| Plain text, Markdown, JSON | In core | Small; used by notes and agents | Existing Lezer and CodeMirror packages |
| Agent access | Actions `editor.diagnostics.v1` and `editor.symbols.v1` (read-only) | Agents need what the IDE knows | Side effect `none` |

## 8. Language-pack manifest

| Field | Type | Purpose |
| --- | --- | --- |
| `languages` | list | Language ids, file suffixes, first-line patterns and aliases |
| `activation` | list | `fileTypes`, `workspaceContains` (for example `pom.xml`, `build.gradle`, `Cargo.toml`) |
| `grammar` | object | Lezer package name, or a tree-sitter wasm path with sha256 and size |
| `lsp` | object | Server id, launch command and arguments, `initializationOptions`, transport (`stdio` or `tcp`), readiness check |
| `dap` | object | Adapter type, launch and attach templates, transport, and the request that starts a session |
| `format` | object | Command, arguments and whether input comes on stdin |
| `tasks` | list | Name, command, detection rule, and whether output streams |
| `runtimes` | list | Required runtime and minimum version (for example `jdk >= 21`); the host finds or installs it |
| `artifacts` | object | Per platform: URL, sha256, size, entry path, archive type. Keyed like the engine pack's `artifacts` (CONTRACT § 3.6). |
| `icons`, `snippets` | paths | File icon theme and snippet set |
| `capabilities` | list | `host.service` commands, `host.process` commands, `host.fs` roots (`${workspace}`), `host.pty` |
| `settings` | list | Per-pack settings, for example JVM heap size |
| `minHost` | string | Lowest host version |

Example for the Java pack (fields abridged):

```json
{
  "schema": "mini.app/v1",
  "id": "dev.mini.lang.java",
  "version": "1.0.0",
  "category": "developer",
  "languagePack": {
    "languages": [{ "id": "java", "suffixes": [".java"] }],
    "activation": { "fileTypes": ["java"], "workspaceContains": ["pom.xml", "build.gradle", "build.gradle.kts"] },
    "runtimes": [{ "id": "jdk", "minVersion": 21 }],
    "lsp": {
      "id": "jdtls",
      "transport": "tcp",
      "command": "${dataDir}/jdtls/bin/java",
      "args": ["-Xmx1G", "-configuration", "${dataDir}/jdtls/config", "-data", "${dataDir}/workspaces/${workspaceHash}"],
      "readyTimeoutMs": 60000
    },
    "dap": { "type": "java", "transport": "tcp", "startRequest": "vscode.java.startDebugSession" },
    "format": { "command": "google-java-format", "args": ["-"], "stdin": true },
    "tasks": [
      { "id": "test", "command": "./gradlew", "args": ["test"], "detect": "build.gradle", "stream": true },
      { "id": "test-mvn", "command": "./mvnw", "args": ["test"], "detect": "pom.xml", "stream": true }
    ],
    "artifacts": {
      "linux64": { "url": "https://download.eclipse.org/jdtls/milestones/1.63.0/jdt-language-server-1.63.0-202610191322.tar.gz", "sha256": "<pinned>", "size": 51200000, "entry": "bin/jdtls" }
    }
  },
  "capabilities": [{ "id": "host.service", "commands": ["${dataDir}/jdtls/bin/java", "${dataDir}/jdk/bin/java"] }]
}
```

Notes on the manifest:

- The command for the server is the JDK's `java` inside `${dataDir}`, so the pack never depends on a system path. The `${dataDir}` placeholder works in `host.service` commands (CONTRACT § 3.5). `${workspaceHash}` is a new placeholder this proposal would add.
- The `<pinned>` hash and the size in the example are placeholders. A real pack pins them from the artifact's own checksum file (JDT LS ships a `.sha256` file next to the tarball).
- Versions in the artifact URL are pinned by the pack's release, not by the server's latest release.

## 9. Install on open

1. A file opens, or a workspace is opened with a marker file. The host matches the pack's `activation` rule.
2. If the pack is not installed, a banner appears: "Install Java support? Needs a JDK 21 (208 MB) and the Java language server (49 MB). Licences: EPL-2.0, GPLv2 with Classpath Exception." Choices: Install, Not now, Never for this workspace.
3. The host checks `runtimes` first (JDK found or not). It downloads only what is missing.
4. Each artifact streams to a `.part` file and resumes. The host checks size and sha256, then unpacks with confined paths, as CONTRACT § 3.6 requires for engine packs.
5. The server starts when the first matching file is active. It stops after 5 minutes without a matching file (the engine-pack idle rule).
6. A failed step leaves the previous version in place and shows the error with a Retry action.

| State | Shown as | Next |
| --- | --- | --- |
| Not installed | Banner on first match | Install, Not now, Never |
| Downloading or verifying | Progress in the status bar and the pack's row in Settings | Cancel keeps the `.part` file |
| Ready | Status bar item: language server state | Start on first match |
| Failed | Error with the reason | Retry, Remove |
| Disabled | Pack row in Settings | Enable |

## 10. Sandboxing and trust

| What runs | Mechanism | Limits | Note |
| --- | --- | --- | --- |
| Language server | `host.service` `start` with a command from the pack's allowlist | At most 4 helpers per app and 16 in all; children get only `PATH HOME USER LOGNAME LANG LC_ALL LC_CTYPE TMPDIR XDG_RUNTIME_DIR DISPLAY WAYLAND_DISPLAY FONTCONFIG_PATH` (CONTRACT § 3.5) | Needs a readiness port (`${port}`); most servers have no TCP mode, so see § 13 |
| Debug adapter | `host.service` as above | Same | TCP fits the contract as written |
| Formatter and checks | `host.process` allowlist | Bounded output and timeout | stdin and stdout only |
| Build and test tasks | `host.pty` for streaming, `host.process` for short runs | Output and time limits | Runs project code |
| Artifact download | The host, not pack code | sha256 and size from the pack; confined unpack; at most 4 GB | Same rules as engine packs |
| Network | None for the pack. Downloads are the host's job. | No `net.fetch` in packs | Keeps the pack's permission list short |

Workspace trust. Language servers and build tools run code from the project: JDT LS imports Gradle and Maven projects, which run build scripts, and proc-macros and build scripts run in Rust. Before any server or task starts in a workspace the person has not trusted, show a trust prompt, as VS Code does. Trust is stored per workspace in kv.

Pack integrity. Until packs are signed (CONTRACT § 1, `signature.json`), the sha256 in each pack and the artifact hashes from the upstream checksum files are the only check. Say so in the install review.

## 11. Versioning and updates

| Topic | Rule |
| --- | --- |
| Pack version | Semver in the manifest; `minHost` for host features |
| Server version | Pinned in each pack release. Upgrading a server means a new pack version. |
| Artifacts | Each artifact has its own sha256 and size. A new version downloads beside the old one. The switch happens after verification; the old version is removed after the switch (as engine packs do). |
| Protocol | LSP and DAP capabilities are negotiated at start, so a server newer than the client still works for the features both know |
| Runtimes | The pack states a minimum (JDK 21). A runtime that is too old triggers the install prompt, not a silent failure. |
| Checks for updates | Through the portal or the built-in catalog. Never automatic downloads: the person clicks Update. |
| Workspace settings | Read by the pack's settings schema. Unknown keys are kept, not dropped. |

## 12. First packs

| Pack | Language servers | Debugger | Formatter | Tasks | Runtime | Download |
| --- | --- | --- | --- | --- | --- | --- |
| Java | JDT LS 1.63.0 | java-debug (EPL-1.0) | google-java-format | Gradle wrapper, Maven wrapper | JDK 21 (shared with the JDK pack) | 257 MB with no JDK (49 + 208) |
| TypeScript and JavaScript | typescript-language-server (or vtsls) | js-debug (not checked in this pass) | Prettier or Biome | npm, pnpm, `npm test` | Node.js (not measured) | About 15 MB unpacked for the server, TypeScript and Prettier, plus Node.js |
| Rust | rust-analyzer | CodeLLDB (MIT) | rustfmt (from the toolchain) | `cargo build`, `cargo test` | rustup toolchain | 14.6 MB (linux x64) |
| Python | basedpyright (or Pyright) | debugpy (MIT) | Ruff | pytest | Python 3.10+ | 13.7 MB plus 10.6 MB for Ruff |
| Go | gopls (BSD-3-Clause) | Delve (MIT) | gofmt (from the toolchain) | `go test ./...` | Go toolchain | Built with `go install`; no download |

Order: Java first (the owner's stated need), then TypeScript and JavaScript (Mini's own code base), then Rust, Python and Go.

A separate JDK pack is better than folding the JDK into the Java pack. Gradle, Maven and the Java pack all use the same JDK, and the JDK's 208 MB should be downloaded once.

## 13. Open questions for the owner

| # | Question | Why it matters |
| --- | --- | --- |
| 1 | Add a stdio mode to `host.service` (for example a WebSocket bridge), or require every pack to bridge stdio itself? | Most language servers speak stdio only (LSP over TCP is the exception). This is a CONTRACT change. |
| 2 | Add a `rename` op to `host.fs`? | Atomic saves and safe re-indexing need rename. `host.fs` lists read, write, list, stat, mkdir, remove and watch only. |
| 3 | Ship a separate JDK pack? | Shared by Java, Gradle and Maven; one 208 MB download. |
| 4 | One Node.js runtime for TypeScript, Pyright and Prettier? | Node.js size was not measured. |
| 5 | Who approves a workspace before its servers run? | Trust model in § 10. |
| 6 | Should the IDE rely on a pack's output for agent actions (`editor.diagnostics.v1`)? | Agents then see what the IDE sees. Needs an action contract. |

## 14. Sources

- VS Code activation events: https://code.visualstudio.com/api/references/activation-events
- VS Code debugger extensions: https://code.visualstudio.com/api/extension-guides/debugger-extension
- VS Code syntax highlighting: https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide
- Zed extensions: https://zed.dev/docs/extensions/developing-extensions and https://zed.dev/docs/extensions/languages
- zed_extension_api: https://docs.rs/zed_extension_api/latest/zed_extension_api/
- IntelliJ LSP API: https://blog.jetbrains.com/platform/2025/09/the-lsp-api-is-now-available-to-all-intellij-idea-users-and-plugin-developers/
- Fleet discontinued: https://www.itpro.com/software/development/jetbrains-is-mothballing-its-fleet-ide-service-heres-what-developers-need-to-know
- mason.nvim: https://github.com/mason-org/mason.nvim
- Helix languages: https://docs.helix-editor.com/languages.html
- LSP 3.17: https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/
- DAP: https://microsoft.github.io/debug-adapter-protocol/specification
- Eclipse JDT LS: https://github.com/eclipse-jdtls/eclipse.jdt.ls and https://download.eclipse.org/jdtls/milestones/
- java-debug: https://github.com/microsoft/java-debug
- vscode-java-debug: https://github.com/microsoft/vscode-java-debug
- Adoptium API and Temurin: https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=linux&vendor=eclipse and https://adoptium.net/temurin/releases/
- Temurin licence (third-party summary): https://oraclejavalicensing.pages.dev/blog/adoptium-working-group-licensing/
- Gradle integration: https://docs.gradle.org/current/userguide/third_party_integration.html
- rust-analyzer: https://github.com/rust-lang/rust-analyzer and https://github.com/rust-lang/rust-analyzer/releases/tag/2026-11-02
- CodeLLDB: https://github.com/vadimcn/codelldb
- gopls: https://pkg.go.dev/golang.org/x/tools/gopls ; Delve: https://pkg.go.dev/github.com/go-delve/delve
- basedpyright: https://pypi.org/project/basedpyright/ ; Ruff: https://pypi.org/project/ruff/ ; debugpy: https://pypi.org/project/debugpy/
- Package sizes and licences for npm packages: the npm registry (`npm view`), read 2026-11-08.
- Repository: `docs/CONTRACT.md` §§ 1, 3, 3.5, 3.6; `docs/DECISIONS.md` D1; `docs/research/apps/editor.md`.
