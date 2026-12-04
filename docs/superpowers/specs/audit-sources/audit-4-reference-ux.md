# Reference UX audit: how "custom bot" products present a bot (to the user and the maker)

Research date: 2026-11-23. Method: official help/docs fetched directly where possible; web-search summaries and third-party write-ups otherwise. Every claim is tagged **[P]** primary source, **[S]** secondary/third-party, **[U]** unverified or from memory/inference. I did not see screenshots of any product; layout descriptions are from text sources, so a design team should capture screenshots themselves before copying anything pixel-level.

## 0. Read this first: the landscape has shifted

1. **ChatGPT custom GPTs are being retired.** OpenAI's own help page says: "We're planning to retire custom GPTs and help creators move their workflows to plugins." New GPT creation and publishing are unavailable on personal accounts (Free/Go/Plus/Pro); Enterprise creation ended 2026-10-26; standard retirement is scheduled 2026-12-11 (FedRAMP/deferred: 2027-02-28); after migration the original GPT is read-only. [P] https://help.openai.com/en/articles/8554397-creating-a-custom-gpt and FAQ https://help.openai.com/en/articles/20001519. So GPTs are best treated as a **reference for a mature, now-frozen pattern**, not a living product to track. Plugins replace them (reusable instructions + reference files + connected apps) [P, one sentence only; plugin UX not researched].
2. **Grok's animated companions were reportedly retired** (announced 2026-07-24, tab removed from 2026-09-01) and Grok never had user-created companions. Only third-party sources say this ([S] https://aicompanionguides.com/blog/grok-companion-mode-2026-update/, plus a search summary of several similar blogs); I found no xAI primary page. Treat as **likely but unverified**.
3. **Grok's "custom bot" product is "Grok Bot"** (reported launch 2026-08-11): assignable always-on "AI teammates" with messaging, approvals, connectors and routines; beta, gated to SuperGrok Heavy / top Cursor tiers. All [S] (eesel.ai, toolradar.com, digitalapplied.com, aitoolsreview.co.uk, kompozy.io via search); primary pages x.ai/bot and docs.x.ai/grok-bot were **not fetched** → details unverified. Separately [S] reports Grok "Custom Agents" (max four, separate instructions, 4,000-char instructions; basenor.com, uniflow.kr) and Automations (2026-07-16). Unverified.
4. The product team's engine (triggers, schedules, handoffs, per-bot memory, run history, test bench) is closer to **Grok Bot / OpenClaw / nightly-labs OpenBot** than to GPTs. Those are the better references for "managing" and "activity"; GPTs/Character.AI/Poe are better for "profile", "creation" and "first contact".

## 1. "Open bot": what it might be

- **OpenClaw** (github.com/openclaw/openclaw, MIT, ~395k stars, active today) is a real, notable multi-agent assistant with a web Control UI. [P] repo metadata via GitHub API; docs https://docs.openclaw.ai/cli/agents and https://clawdhub.mintlify.app/web/control-ui. Whether it was previously called Clawdbot/Moltbot: I searched for it but did not confirm from a source → unverified.
- **nightly-labs/openbot** ("A local-first desktop workspace for persistent AI teammates. Run Codex, Claude, …", ~10k stars). Directly comparable to the team's product (desktop, persistent bots). README badge shows **PolyForm Noncommercial** licence → do not copy code. [P] GitHub API + https://raw.githubusercontent.com/nightly-labs/openbot/main/README.md (README shows: prompt-driven creation and editing on desktop/mobile, editable instructions, avatar and section review, per-agent control monitor with automatic compaction, FIFO message queue with pause/resume/cancel — I read only the first ~2k characters; no screenshots reviewed).
- **CopilotKit/OpenBot** ("open, self-hostable alternative to closed AI bots", ~13k stars). [P] GitHub API; README skimmed only.
- Others named "OpenBot" are unrelated (ob-f/OpenBot = smartphone robots).
- Verdict: no single canonical "Open bot". Most likely meaning is still OpenAI's GPTs; OpenClaw is the notable named product. If the owner meant "open source bot UI", OpenClaw and nightly-labs/openbot are the two to look at. **Ask the owner** which one.

## 2. Per-product findings

### 2.1 ChatGPT custom GPTs (frozen but best documented)
- **Entry**: Explore GPTs in the sidebar or chatgpt.com/gpts → Create. Builder offers "Conversational builder" (describe it, ChatGPT drafts) or "Configuration view" (edit fields). Web only; mobile can use but not create. [P] help page above.
- **Fields** (Configure): Name ("what users see in search results, the GPT Store, shared links, and at the top of the chat"), Description (shown in previews and Store listings), Conversation starters, Instructions, Knowledge (max 20 files, 512 MB each), Recommended model, Capabilities (web search, image generation, canvas, code interpreter, apps), Actions (apps and actions are mutually exclusive). [P]
- **Preview**: "built-in Preview to test prompts, check tone and accuracy" before saving. Side-by-side placement is described by third parties (Jisc guide, Coursera) rather than the current help page [S] https://nationalcentreforai.jiscinvolve.org/wp/2023/11/30/gpts-how-to-guide/ ; the text search returned no statement that the Create tab and preview run simultaneously beyond that [U on exact current layout].
- **Drafts and versions**: changes auto-save to a draft; Create/Update publishes; version history (••• menu) lets you restore earlier versions; restoring may require re-authenticating actions. Edit via My GPTs → Edit GPT, or from the GPT's own menu while chatting. ••• menu: copy link, version history, delete; duplicate only if eligible to create. [P]
- **Avatar**: the builder auto-generated a DALL·E profile picture (known from launch coverage; not re-confirmed on the current help page) [U/S].
- **Store**: launched Jan 2024; tabs reported as Top Picks, DALL·E, Writing, Productivity, Research & Analysis, Programming, Education, Lifestyle; featured picks refresh weekly; community leaderboard / trending [P] https://openai.com/index/introducing-the-gpt-store/ (page text confirms featured weekly, trending, categories such as DALL·E, writing, research, programming, education, lifestyle). Listing requires "Everyone" sharing plus verified builder profile [P same page].
- **Profile/About page** (2024 update): 1–5 star average with count, category, conversation count, conversation starters, builder's social links and other GPTs; written feedback goes privately to the builder via "Send feedback" in the dropdown under the name [S] https://www.maginative.com/article/openai-adds-ratings-and-rich-profiles-to/ , https://venturebeat.com/ai/openai-updates-gpt-store-with-ratings-and-expanded-builder-profiles , https://www.testingcatalog.com/gpt-stores-major-update-rolls-out-social-links-enhanced-about-pages-and-5-star-ratings/ (summaries only).
- **@-mention**: typing "@" in the composer opens a picker of GPTs you've used before; one GPT at a time; reply is shaped by the chosen GPT inside the existing thread, preserving context [S] https://www.makeuseof.com/how-to-use-gpt-mentions-in-chatgpt-conversation/ , https://www.tomsguide.com/ai/chatgpt-just-got-a-big-upgrade-now-you-can-mention-custom-chatbots . Community bug threads say it broke after a ~mid-2026 UI update and was reportedly restored [S] https://community.openai.com/t/custom-gpts-no-longer-appear-via-mention-after-ui-update-this-breaks-context-preserving-workflows/1384684 . No OpenAI help page found.
- **First contact**: conversation starters shown on open [P]; GPT name at the top of chat [P]. Composer changes: I found no source on how the composer changes [U].
- **Best at**: conversational builder + config duality, versioning, starters, the @-mention handoff.

### 2.2 Grok
- Companions (Ani, Rudi, Valentine, etc.): 3D animated characters, lip-synced voice, outfit controls, affection meter; pre-made only, no creator tools [S] https://aicompanionguides.com/blog/grok-companion-mode-2026-update/ ; reported retired Sept 2026 [S, unverified]. Useful as the "living avatar with state" precedent but it is a character-companion product, not a utility-bot product.
- Custom instructions exist on x.ai [P: x.ai/grok confirms only existence per search summary]. Personas dropdown reportedly removed in the 2026 Custom Agents rollout [S, unverified].
- Voice mode: voice library list (since 2026-08-08), ~29 voices [S felloai.com] – nothing on orb visuals [U].
- Grok Bot: see section 0.3. UX details (roster, approvals, routines) not verified from a primary source.
- **Best at**: nothing I can verify for the team to copy now. The "assign a teammate real work, get approvals" framing is the idea to watch.

### 2.3 OpenClaw (candidate for "Open bot")
- **Agents home (/agents)**: a roster of cards, each showing identity, model, current work status, last activity and a preview of its main chat; "Open chat" opens the agent's main session; working agents sorted first, then most recently active; "Manage agents" → /settings/agents; "New agent". [P] https://clawdhub.mintlify.app/web/control-ui
- **Team mode** (off by default): sidebar sessions grouped under collapsible agent headers in stable roster order; click an agent's avatar/name to open its main chat; a "+" New conversation menu lists agents with avatars and names; each group has its own "+". [P] same page.
- **Identity model**: `identity` = name, theme, emoji, avatar; avatar may be a workspace-relative path (local files ≤ 2 MB), http(s) URL or data URI; falls back to `IDENTITY.md`. [P] https://docs.openclaw.ai/cli/agents . Good precedent for "emoji or picture override".
- **Known bugs worth learning from**: all agents rendered under the global assistant name/avatar in chat (#25677); letter initials shown instead of configured avatar on the Agents page (#22689, closed not planned). [P] https://github.com/openclaw/openclaw/issues/25677 , https://github.com/openclaw/openclaw/issues/22689 . Lesson: identity must be resolved in **every** surface (header, message gutter, tab, notification, mixed lists).
- UI stack is Vite + Lit [P].

### 2.4 Poe
- Create: "Create a bot" button in the left sidebar → form. Fields: bot name (unique handle, 4–20 chars, letters/numbers/periods/underscores), optional profile picture, description (shown on the bot's profile page), base bot, prompt, "prompt visible from bot profile" toggle, knowledge base (uploads), optional intro/greeting message, suggested replies, Markdown-rendering and temperature options. [P] https://creator.poe.com/docs/prompt-bots/how-to-create-a-prompt-bot (I read the first ~3.8k characters; I did not see the screenshots).
- Pattern worth stealing: **one explicit "is the prompt public" switch** on the profile. Poe is a form, not a conversational builder.
- Bot profile page contents beyond description: not verified here [U].

### 2.5 Character.AI
- Identity trio for the discovery card: name, avatar, tagline; description saved for the profile page; chat header repeats tagline; avatar shown on every message, profile and card; tags drive browse. [S via search summary of Creator Guide (support.character.ai, updated 2026-06-17); the page itself returned HTTP 403 to my fetch → unverified directly] https://support.character.ai/hc/en-us/articles/50608794517915-1-Welcome-to-the-Creator-Guide
- **Greeting**: first line the user sees; if blank the user speaks first; creator's username sits next to it because the system didn't generate it; the older docs cap it at 500 chars (newer blog says 4,096; conflict) [P for rule text] https://book.character.ai/character-guide/character-attributes/greeting
- Creation flow (June 2026 Quickstart, per a secondary site): name → avatar (upload or AI-generate) → voice → greeting → tags → visibility → optional detail [S, unverified].
- Field limits conflict between sources (name 3–20, tagline ≤50, description ≤500 per one; others differ) [S].
- **Best at**: identity-first creation (the smallest set of fields that makes a bot feel like someone) and greeting-as-first-message.

### 2.6 Gemini Gems
- Path: Settings → Gems → New Gem (official help) ; test prompt box on the right with nothing persisted until Save; "Use Gemini to re-write instructions" expands a one-line goal; recommended instruction frame persona/task/context/format; Knowledge files via "Add files". [P/S: the official page https://support.google.com/gemini/answer/15235603 was bot-blocked to my fetch; facts come from a search summary of it]
- Duplicate via ••• in the Gem manager, edit via pencil; web-only creation [S: computerworld.com]. Two-column editor/preview [S: tolky.to; unverified].
- **Best at**: lightweight "write one sentence, AI expands it" instruction helper.

### 2.7 Claude Projects, Pi
- Claude Projects: **not researched**; no source gathered. Omit or research separately.
- Pi (Inflection): not researched [U]. The ChatGPT voice orb is covered in §2.8.

### 2.8 Voice orbs (living avatar without a face)
- ChatGPT Advanced Voice: blue gradient blob that pulses/morphs; one amplitude-driven shape serves both listening and speaking (barge-in shows as the pulse tracking the user); colour as mode indicator (black = standard voice, blue = Advanced); exit = quick shrink-and-fade [S] https://interfacelineage.com/chatgpt-advanced-voice-mode , https://60fps.design/shots/chatgpt-voice-blob-gradient-interaction . Later moved voice into the chat stream (the full-screen orb dropped as default) [S: croma.com]. No documentation of a distinct "thinking" state [S gap].
- Generic orb state vocabularies: assistant-ui Orb presets idle/connecting/listening/speaking/muted https://www.assistant-ui.com/elements/orb ; a snippet using idle/listening/thinking/speaking ("breathes while idle, pulses while listening, dances while speaking") https://webdevpuneet.com/ui-snippets/voice-assistant-orb/ ; a Three.js PoC colour-coding listening/thinking/speaking https://github.com/aguscruiz/voiceorb ; VS Code moved to one persistent blue "connected" glow https://github.com/microsoft/vscode/pull/343315 . All [S].

## 3. Patterns by moment (what's seen/done, who does it best)

| # | Moment | Patterns observed | Best |
|---|---|---|---|
| 1 | Discovering | Store with category tabs + weekly featured + trending/leaderboard + search (GPT Store); tag-driven browse, card = avatar + name + tagline (Character.AI); roster of own agents sorted "working first, then most recent" with status + last-chat preview (OpenClaw) | Own bots: **OpenClaw roster**; public: **Character.AI card** |
| 2 | Profile | Avatar, name, description, creator, rating + count, conversation count, starters, builder's other bots (GPT About page); description kept off the card but on profile (C.AI); public/private prompt toggle (Poe) | **GPT About page** |
| 3 | Creating | Chat-to-draft **or** edit fields (GPTs); one-sentence → expanded instructions (Gems); minimal identity-first fields then optional detail (C.AI); auto-saved draft, explicit Update (GPTs); preview beside editor (GPTs/Gems, partly [S]) | **GPT dual builder**; **C.AI** for minimum fields |
| 4 | First contact | Starters (GPTs); greeting message with creator attribution, or user-speaks-first if blank (C.AI); intro message + suggested replies (Poe) | **C.AI greeting**, **GPT starters** |
| 5 | In conversation | Avatar on every message and in header (C.AI [S]); name at chat top (GPTs [P]); orb with amplitude-driven states (ChatGPT voice [S]); queue/pause/cancel and monitor (nightly-labs OpenBot [P README]); approvals (Grok Bot [S]) | **ChatGPT orb** (state), **OpenClaw** (multi-agent identity, after its bug fixes) |
| 6 | Switching / summoning | `@` picker, one bot per message, thread context preserved (GPTs [S]); agent switcher + grouped sidebar with per-agent "+" (OpenClaw [P]); recents via "My GPTs" | **OpenClaw sidebar** and **GPT @-mention** |
| 7 | Managing | Version history + restore, share, copy link, duplicate, delete in one ••• menu (GPTs [P]); migration treats latest *published* version only (GPTs [P]); duplicate in Gem manager (Gems [S]); "Manage agents" settings page separate from roster (OpenClaw [P]) | **GPTs** |
| 8 | Avatars | See §4 | – |

Gaps no product covered well (so a differentiator for the team): run history per bot, trigger/schedule visibility on the bot's own profile, handoff visualisation, a test bench integrated with the builder. OpenClaw's Control UI has pages for cron/automations/usage/sessions (index seen only, not studied) [P index].

## 4. Avatar craft (generative, state-driven, non-photographic)

Licences below were checked via the GitHub API licence field on 2026-11-23 [P] unless noted.

### 4.1 Libraries and techniques
| Option | What | Licence | Notes |
|---|---|---|---|
| DiceBear (dicebear/dicebear) | Seeded avatar styles → SVG; same seed gives identical output | Code MIT; **artwork licence varies per style** (MIT/CC0/CC-BY/free-commercial) [S] https://www.dicebear.com/guides/avatar-library-comparison/ | Mostly illustrated faces/characters; pick geometric styles and check each style's licence. Adds dependency weight. |
| boring-avatars | Six SVG styles (marble, beam, pixel, sunset, ring, bauhaus) from a name + palette; React component | MIT | React-only component; the geometry is simple enough to reimplement [S for styles list]. Last push 2026-06. |
| Jdenticon | Hash identicons, SVG/PNG/Canvas, dependency-free | MIT | Unmaintained since 2024-05 (stable); looks "technical". |
| paper-design/shaders | Zero-dependency canvas shaders incl. mesh gradients | **Apache-2.0** | WebGL; heavier; would give the ChatGPT-orb look. Active. Not evaluated in code. |
| three.js | WebGL 3D | MIT | Far too heavy for a 16px avatar. |
| Rive runtime (rive-wasm) | State machines for artist-made animations | MIT runtime (assets are yours) | Needs .riv assets plus WASM; excellent for state-driven but not "unique per bot". |
| lottie-web / dotlottie-web | Playback of After Effects animations | MIT | Same: artist-made, not procedural. |
| flubber | SVG path morphing | MIT, **unmaintained since 2022** | Only needed if you morph between arbitrary paths. |
| Hand-rolled SVG/CSS from a seeded hash | Hash(botId) → hue pair, blob/ring parameters, rotation; animate via CSS custom properties and transforms | yours | See below. |

(OpenClaw's own approach, by contrast: user-supplied emoji / image / data URI, with initials as a fallback [P].)

### 4.2 Recommendation for a Preact app without heavy dependencies [my judgement, U on exact visuals]
**Hand-rolled seeded SVG "orb"** (≈2–4 KB of code, no dependency): 
- Seed = bot id → 32-bit hash (FNV-1a or similar) → a small PRNG → pick 2–3 hues from a perceptually even palette (OKLCH, fixed lightness/chroma so every bot is legible in both themes), a blob phase, ring count, and a rotation offset.
- Render as one SVG: a circle clipped group of 2–3 blurred radial-gradient blobs plus a thin rim. At ≤24 px drop blur/extra blobs and render a flat two-tone disc (simplified level-of-detail so 16 px stays crisp).
- State = a `data-state` attribute driving CSS custom properties: *idle* slow breathe (scale 1→1.03, 6 s); *thinking* blobs orbit faster, hue shimmer; *working* steady rotation + a small progress arc; *needs attention* a single amber ring pulse (not a colour swap alone, so it survives colour-blind use); *error* one shake then a static red-tinted rim. Animate only `transform`/`opacity` (compositor-only); no JS per frame.
- Override: emoji or uploaded picture replaces the inner disc but **keeps the state ring**, so state remains visible for every bot (OpenClaw's emoji/avatar/URI precedent [P]).
- Why not shaders/Lottie/Rive: heavy, unique-per-bot requires procedural parameters, and 16 px lists with dozens of animated WebGL contexts are a battery/GPU risk. Why not DiceBear: face-like styles and per-style licence overhead; fine as fallback if the team wants human-ish characters. Reserve a canvas/WebGL hero orb (paper-design shaders, Apache-2.0) only for a voice mode or the bot profile hero, behind a lazy import [U on effort].

### 4.3 Reduced motion and accessibility
- `@media (prefers-reduced-motion: reduce)`: stop all loops; show state through static cues (ring thickness/colour, small glyph/badge, label). [U: standard practice, not from a researched source]
- WCAG 2.2 SC 2.2.2 Pause, Stop, Hide: moving content that starts automatically, lasts more than 5 s and is shown alongside other content needs a way to pause/stop/hide unless essential [P] https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html . A breathing idle avatar next to a chat qualifies → provide a global "reduce animation" setting (OS setting default + in-app override), and pause when the window is blurred.
- Decorative vs. informative: the avatar next to the name is redundant (`alt=""`/`aria-hidden`), but **state changes must be announced** through a polite live region ("Researcher is working", "Researcher needs your input") — don't rely on the animation. [U: recommendation]
- Never encode state by colour alone; keep contrast of the rim/ring ≥3:1 against the background (WCAG 1.4.11) [U on exact check].
- Don't animate every avatar in a long list: animate only the focused/active bot and those needing attention; others render static.
- Sizes: 16 (inline mention/chip), 24 (sidebar), 32–40 (message gutter), 64 (card), 128+ (profile/empty-chat hero). Gutter avatar is shown once per consecutive run of messages (pattern from chat apps; Character.AI shows avatar on every message [S]) [U].

## 5. Patterns worth adopting (summary)
1. Dual builder: describe-to-draft **and** direct field editing over the same state (GPTs).
2. Live preview/test pane beside the editor, nothing persisted until saved (Gems/GPTs); wire the team's test bench into it.
3. Draft auto-save + explicit publish + version history/restore (GPTs).
4. Identity trio (avatar, name, tagline) as the minimum viable bot; extra detail is optional (Character.AI).
5. Greeting as the bot's first message, attributed to its author; blank = user speaks first (Character.AI).
6. Conversation starters shown on the empty chat (GPTs).
7. One-line goal → AI-expanded instructions (Gems).
8. Own-bot roster ordered "working first, then recent", with status, last activity, and last-chat preview (OpenClaw).
9. Sidebar grouped by bot with per-bot "+", and a New-conversation bot picker showing avatars (OpenClaw).
10. `@`-mention to summon/hand off a bot inside a thread, one at a time (GPTs).
11. Single ••• menu for copy link, versions, duplicate, delete (GPTs).
12. Explicit prompt-visibility toggle on public bots (Poe).
13. Orb/avatar where one amplitude/energy variable drives listening and speaking; state ring survives emoji/picture overrides (ChatGPT voice [S] + OpenClaw identity override [P]).

## 6. Unverified / not done
- No screenshots seen; all layouts are text-derived.
- Character.AI Creator Guide pages returned 403; relied on search summary and the older Character Book.
- Gemini help page blocked; relied on a search summary of it.
- Grok companion retirement, Grok Bot and Custom Agents: third-party only.
- Claude Projects, Pi, and Poe's bot profile page not researched; "OpenClaw formerly Clawdbot/Moltbot" not confirmed.
- ChatGPT orb exact colours/timings/thinking state: no source.
- Licence of artwork for individual DiceBear styles must be checked per style; paper-design/shaders suitability not tested.
- GPT Store details (tabs, ratings) are 2024-era and may have changed; with retirement under way the Store may be going away.
