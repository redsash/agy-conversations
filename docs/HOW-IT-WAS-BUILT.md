# How `agy-conversations` Was Built

> **TL;DR:** **~45–60 minutes of active time** across 4 short bursts over 12 calendar days (Dec 18–31, 2026) produced the initial standalone release (**10,258 lines**), and follow-up Dec 31 polish passes brought the codebase to **13,859 lines of tested code** — a zero-dependency Python 3 CLI + localhost REST server, a Svelte 5 + TypeScript SPA, hermetic unit/integration tests, and GitHub Actions CI.
>
> Out of the original 20-minute burst, **10 minutes went into answering 4 architecture questions**. The working ~8,600-line v1 was built immediately afterward in **~8–9 minutes**.

---

## The First Session (As-Is)

This started inside a personal `dotfiles` repo on the evening of **December 18, 2026** as a single open-ended prompt. The prompt and Q&A below are preserved verbatim from the original session transcript.

### Initial Prompt (`2026-12-18 22:26:51`)

> I want to create a script (under ./ai/) called agy-conversations that is an improvement over `agy conversations list --limit 0 --sort age` because the default conversations list is inadequate. I have conversations all over my machine and in a lot of different project directories, and it's difficult to manage. It's especially difficult when I return after some time. It's not easy to remember where a conversation happened, what was done, how many turns in, what if anything was remaining, how many tokens it was using, how much usage (we do have agy-usage script, but that's a bit different), a what's next, or many what's nexts. Some conversations can even turn into a whole network graph of conversations. 
>
> I dont need a full blown jira or trello. But some kind of conversation management would help.  Some conversations need to be branched or handed off to new agents with either fresh context, or a different model. Or they're just experiments or temporary ideas that need to get fleshed out. This would be beyond a single orchestrator in single conversation/session.  
>
> This might be more than single script too. Not sure.

### Clarifying Questions & Answers (`22:27:46` → `22:38:10`, 10m 23s)

Before writing code, the agent asked 4 architecture questions. Answering them locked in the entire shape of the tool.

**Q1:** *What interface fits how you want to use this day to day?*
- `(Recommended) CLI subcommands with rich terminal tables/tree + --json (and optional fzf interactive picker)`
- `Full-screen terminal TUI (interactive navigation, filtering, graph view)`
- `CLI + lightweight local web UI (for visual network graph & dashboard)`

> **Answer:** `CLI + a SPA web UI (I prefer Svelte 5 SPA static UI, find skills that will help create a high value, low fluff, no slop UI with great UX/DX).`

**Q2:** *How should 'what was done / what is remaining / what is next' be populated?*
- `(Recommended) Instant transcript heuristics + editable next-steps/status + optional on-demand AI digest (cached per session mtime)`
- `Purely local & deterministic (transcript heuristics + manual notes/next-steps, no LLM calls)`
- `AI-first: automatically summarize conversations with a fast model whenever they change`

> **Answer:** `A combination of all`

**Q3:** *Where should your conversation graph, statuses, next steps, and cached digests be stored?*
- `(Recommended) Single user-level store (~/.gemini/config/agy-conversations/) — keeps repos clean and works across all projects`
- `Human-editable Markdown files with YAML frontmatter (e.g., ~/.gemini/config/agy-conversations/ or a custom notes dir)`
- `Store state inside each project directory (e.g., .agy-conversations.json)`

> **Answer:** `(Recommended) Single user-level store (~/.gemini/config/agy-conversations/) — keeps repos clean and works across all projects`

**Q4:** *How should we structure the scope and packaging?*
- `(Recommended) One cohesive CLI (ai/agy-conversations) with subcommands (list, show, graph, next, handoff, digest, resume)`
- `Start lean: build rich list + show + search + resume first, then add graph & handoff in a follow-up`
- `Split into multiple small scripts under ai/ (e.g., agy-conversations, agy-handoff, agy-graph)`

> **Answer:** `(Recommended) One cohesive CLI (ai/agy-conversations) with subcommands (list, show, graph, next, handoff, digest, resume)`

### The Build Burst (`22:38:10` → `22:46:53`, ~8.5 min)

Immediately after those 4 answers, the agent:

1. **Pulled Svelte 5 & UI craft skills** — `sveltejs/ai-tools@svelte-code-writer`, `ejirocodes/agent-skills@svelte5-best-practices`, `vercel-labs/agent-skills@web-design-guidelines`, and `pbakaus/impeccable@impeccable` (reading only Markdown design guidelines without executing third-party scripts).
2. **Kept packaging clean** — placed the UI in `tools/agy-conversations-ui/` outside `ai/` so GNU Stow (`make stow`) only linked the CLI executable into `~/.local/bin/`.
3. **Built the v1 stack** via a planner + fast-worker model split:
   - **3,479-line** zero-dependency Python 3 CLI + localhost REST server (`ThreadingHTTPServer` bound to `127.0.0.1:4410` with `Host`/`Origin` validation), aggregating CLI + desktop `conversation_summaries.db` read-only (`?mode=ro`), orphaned `brain/<id>/` dirs, and `annotations/*.pbtxt`.
   - **Svelte 5 static SPA** using runes, TypeScript, and Vite: `SessionsView`, `InspectorDrawer`, `GraphView` (interactive SVG DAG with pan/zoom, dragging, Connect mode), `NextQueueView`, `HandoffModal`, authored inline SVG icons (`Icons.svelte`), keyboard navigation, URL state sync, and light/dark theme toggle.
   - **460-line** unit and integration test suite (`tests/test_agy_conversations.py`) covering multi-DB merging, caching, graph auto-discovery, CLI mutations, and live localhost HTTP API round-trips.
4. **Verified before finishing** — `svelte-check` (0 errors, 0 warnings), `vite build` (`320ms`), and `22/22` tests passing (including catching and fixing a real `argparse` bug along the way).

### Next-Morning Follow-Up (`2026-12-19 09:35:51` → `09:38:48`, ~3 min)

> I updated some outdated dependencies in the svelte app.  Let's commit and push this initial version. There's good things in here to build upon.

The agent asked one quick question about splitting the new tool into its own commit separate from unrelated `dotfiles` work, verified checks again (`27/27` tests, `0` PII findings), and pushed the initial version (`7b473b8` in `dotfiles`).

---

## Full Effort & Timeline Breakdown

| Phase | Dates | Active Time | Prompts / Tool Calls | Scope Delivered |
| --- | --- | ---: | --- | --- |
| **1. Initial v1 build** (`7b473b8`) | Dec 18–19 | **~23 min** *(10m Q&A + ~8.5m build + 3m commit)* | 2 prompts / 106 tools | 3,479-line CLI + REST server, 460-line tests, full Svelte 5 SPA (~8.6K LOC excl. lockfile) |
| **2. `engineering-log` integration** (`3bad3d5`) | Dec 23–27 | **~24 min** *(shared w/ hook work)* | 6 prompts / 177 tools *(combined)* | +766 lines CLI/API, +636 lines UI, +313 lines tests, `CACHE_VERSION = 2` automation filtering |
| **3. Svelte 5 dep bump & deprecation fixes** (`1ceb6c5`, `cd47d04`) | Dec 31 | **~8 min** | — | Upgraded `svelte`/`svelte-check`, migrated `class:` and `@const` deprecations across 6 components |
| **4. Standalone repo extraction** (`6f05059`, `86b5c25`) | Dec 31 | **~4 min** | 1 prompt (+ 3 Q&A choices) / 62 tools | Extracted to public `redsash/agy-conversations`, added `Makefile`, `README.md`, GitHub Actions CI, PII audit, symlink migration |
| **5. Transcript Markdown, 25/75 UI layout & auto-build** (`dca5d25`, `fb3e0f8`) | Dec 31 | — | 2 commits | Full UUIDs in `list` output (wide/narrow/`--compact`); +207 lines CLI/API (`CACHE_VERSION = 3` multiline summary cache, on-demand `load_full_turns()`, SHA-256 `ui/dist/.build-hash` auto-rebuild, `--no-build`, removed `serve` alias); +577 lines UI (`markdown.ts` 292-line renderer, 25/75 split + compact list, default project grouping + grouped `j`/`k` nav, persistent `Truncate` toggle); +168 lines tests |
| **6. `eng_log` discovery, layered graph & UI polish** (`36f84d2`, `1f1538d`) | Dec 31 | — | 2 commits | Expanded `engineering-log` script discovery across `agy` skill/plugin install paths (+437 lines CLI, +193 lines tests); upgraded Graph view to a deterministic Sugiyama-style layered layout (`graphLayout.ts` 1,006 lines + `graphLayout.test.ts` 183 lines) with cluster frames, persisted node/cluster drag coordinates (`PATCH /api/graph/layout`), priority filter/sort/group controls, and a draggable split inspector |

### Current Codebase Footprint

Excluding `pnpm-lock.yaml` and repo config/docs: **13,859 lines**

- `bin/agy-conversations` — **4,898 lines** (zero-dependency Python 3 CLI + local HTTP API server)
- `ui/src/` — **7,792 lines** (Svelte 5 + TypeScript + CSS workbench, including the 292-line zero-dependency Markdown renderer and 1,006-line layered graph layout engine)
- `tests/test_agy_conversations.py` — **1,169 lines** (hermetic CLI + live HTTP API integration tests)

### Model & Token Profile

Across the 3 recorded agent sessions (`v1`, `engineering-log` integration, and standalone extraction):

- **~30M raw tokens** processed, with **86.5%–88.5% prompt cache hit rates** keeping marginal inference overhead low.
- Every session used a **two-model split**: a stronger planning/orchestration model paired with a faster execution worker.

---

## What Actually Went Wrong Along the Way

It wasn't a flawless straight line — here are the real snags hit and how they were resolved:

1. **Skill lookup mismatch & supply-chain caution**
   - Installing `frontend-design` failed with `[SKILLS_NO_MATCHING_SKILLS] No matching skills found for: frontend-design` because the repo exposed `impeccable`.
   - Security scanner alerts fired on the skill package, so the agent read only its Markdown design guidelines and did **not** execute any bundled scripts.
2. **`pnpm` build-script block**
   - `pnpm install` failed twice with `ERR_PNPM_IGNORED_BUILDS: Ignored build scripts: esbuild@0.25.12` until `allowBuilds: { esbuild: true }` was explicitly added to `pnpm-workspace.yaml`. That config carried cleanly into the standalone repo and CI.
3. **Python `argparse` dash-token parsing bug**
   - `agy-conversations tag <id> -backend` failed with exit code `2` because `argparse` treated `-backend` as an unrecognized option flag.
   - Caught immediately by `test_status_tag_next_link_search_and_handoff` before the first commit and fixed by inserting `--` before tag tokens in `main()`.
4. **Symlinked pricing lookup during repo extraction**
   - Moving the script out of `dotfiles` broke `Path(__file__).resolve().parent / "agy-usage-pricing.json"` because `.resolve()` follows the `~/.local/bin/agy-conversations` symlink into the standalone repo.
   - Fixed by also checking the unresolved `Path(__file__).parent` and `~/.local/bin/agy-usage-pricing.json`, while keeping tests hermetic via overridden `HOME`.
5. **Preventing untracked file leakage when going public**
   - `tools/agy-conversations-ui/` contained an untracked `.dir_bash_history` alongside `node_modules/` and `dist/`. Copying exclusively via `git ls-files` excluded all untracked artifacts before the public repo was created, confirmed by a PII/secret scan with 0 findings.
6. **Slim overview cache vs. full Markdown transcripts**
   - The overview cache (`metrics-v1.json`) originally flattened whitespace and truncated turns to 600 characters, which broke Markdown structure and clipped long replies.
   - Fixed by bumping `CACHE_VERSION = 3` with multiline-safe truncation (`truncate_multiline`) for overview summaries while streaming full untruncated turns on demand from `transcript_full.jsonl` inside `conv_detail_json()`.
7. **Stale `ui/dist` bundles after `git pull`**
   - Because `ui/dist/` is gitignored and mtime-only checks break across git checkouts, launching `agy-conversations ui` could silently serve an outdated frontend.
   - Fixed via SHA-256 content hashing over UI config and source files stored in `ui/dist/.build-hash` (with mtime fallback) and automatic `pnpm` rebuilds on launch.
8. **Svelte 5 scoped CSS and safe `{@html}` Markdown rendering**
   - Rendering Markdown via `{@html renderMarkdown(...)}` required `:global(...)` selectors inside Svelte's scoped `<style>` blocks and escaping all raw HTML before link/emphasis transforms so transcript text cannot inject markup.

---

## Key Takeaways

- **High-leverage time goes into problem framing and constraints, not typing.** Spending 10 minutes answering 4 targeted architecture questions enabled an ~8.5-minute end-to-end v1 build with minimal rework.
- **Explicitly invoke craft & framework skills to prevent generic UI slop.** Asking for Svelte 5 best practices and a low-fluff UI design skill produced a calm, keyboard-driven workbench instead of boilerplate dashboard cards.
- **Two-model orchestration + high prompt cache hit rates make multi-file loops practical.** Pairing a strong planner with a fast executor kept turnaround tight while ~87% cache reads kept effective token overhead low.
- **Zero-dependency stdlib + fast hermetic tests compound across iterations.** A ~2-second `unittest` suite with overridden `HOME` and live localhost HTTP round-trips caught real bugs in v1 and made later integrations, framework migrations, and repo extraction safe.
- **Keep a candid engineering log.** Capturing real dead ends and exact error signatures turns session history into reusable guardrails instead of polished hindsight.
