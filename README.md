# agy-conversations

Conversation manager, relationship graph, handoff engine, and local Svelte 5 workbench UI for the Antigravity CLI (`agy`).

> Curious how this utility was built (original prompt, design Q&A, timeline, snags, and takeaways)? See [docs/HOW-IT-WAS-BUILT.md](docs/HOW-IT-WAS-BUILT.md).

## Features

- **Zero-dependency Python CLI** (`bin/agy-conversations`) that inspects Antigravity CLI and Desktop conversation histories, token/cost estimates, context pressure, and tracked next steps, printing full copy-pasteable conversation UUIDs across wide, narrow, and `--compact` `list` layouts.
- **Relationship graph & handoffs** across conversations (`handoff`, `branch`, `relates`, `blocks`, `spawned`, `supersedes`) with terminal, Graphviz DOT, and Mermaid output.
- **AI digests & [`engineering-log`](https://github.com/redsash/skills-enzebot) integration** for cached session summaries, suggested next actions, distillation queuing, and closing open threads.
- **Local-only Svelte 5 workbench UI** (`ui/`) served on `127.0.0.1` with project/status/priority-grouped sessions, a resizable split inspector with full untruncated Markdown transcript rendering, next queue, interactive Sugiyama-style relationship graph with persistent node/cluster dragging, handoff modal, and automatic stale-bundle rebuilds on launch.

## Requirements

- Python 3.10+
- Antigravity `agy` CLI (required for `digest`, `handoff --launch`, `branch --launch`, `resume`, and `distill`)
- Node.js and `pnpm` (required only to build or develop `ui/`)
- Optional: the [`engineering-log` skill from `redsash/skills-enzebot`](https://github.com/redsash/skills-enzebot) (`npx skills add redsash/skills-enzebot`) for `log-queue`, `distill`, and `close-thread`

## Quick Start

```bash
git clone git@github.com:redsash/agy-conversations.git
cd agy-conversations

# Symlink bin/agy-conversations into ~/.local/bin
make install

# Optional: pre-build the Svelte 5 static UI bundle explicitly
# (otherwise `agy-conversations ui` auto-builds it if missing or stale)
make ui-build

# Run the CLI and launch the local web workbench
agy-conversations
agy-conversations ui
```

By default `make install` links into `~/.local/bin`; override with `make install PREFIX=/path/to/prefix` or `BINDIR=/path/to/bin`.

## CLI Commands

- `list` — List conversations with full conversation IDs, workspace, cost, turns, next steps, and links (default command).
- `show <id>` — Show the full dossier for a conversation.
- `search <query>` — Search across transcripts, notes, tags, and digests.
- `graph [id]` — Render the conversation relationship graph (ASCII, `--dot`, or `--mermaid`).
- `status <id> <status>` — Set status, priority, summary, or manual note.
- `tag <id> <+tag|-tag ...>` — Add or remove tags.
- `next [list|add|done|undone|rm|accept]` — Manage tracked next steps across conversations.
- `link` / `unlink` — Create or remove manual relationship edges.
- `digest [id]` — Generate cached AI digests via `agy -p`.
- `handoff` / `branch` — Build or launch a linked fresh-context handoff or exploratory branch.
- `log-queue` / `distill` / `close-thread` — Integrate with `engineering-log` capture and distillation.
- `resume <id>` — Resume a conversation in its original workspace.
- `ui` — Start the local-only Svelte 5 web workbench (`--port 4410` by default, `--no-open` to skip opening a browser; auto-builds `ui/dist` if missing or stale, use `--no-build` to skip).

Run `agy-conversations <command> --help` for full flags.

## Web Workbench UI

- **Resizable split layout & priority/project controls** — Sessions default to grouping by project and support filtering, sorting, and grouping by priority (`high`/`normal`/`low`), with sort and group preferences persisted in `localStorage`. Selecting a conversation switches the list into compact mode alongside a draggable split inspector whose per-tab widths persist in `localStorage` (double-click the splitter to reset). Keyboard navigation (`j`/`k` and Up/Down) follows the visible grouped order.
- **Layered relationship graph & persistent layout** — The Graph view uses a deterministic Sugiyama-style layered layout per connected component packed into a 2D shelf, wraps linked components in draggable cluster frames, and groups unlinked sessions by project below. Node and cluster positions persist to the store via `PATCH /api/graph/layout` (with a `Reset layout` action), while pan, zoom, and filters persist in `localStorage`.
- **Full Markdown chat turns** — Opening a conversation streams full untruncated user and assistant turns on demand from `transcript_full.jsonl` (keeping the overview metrics cache slim) and renders them with a zero-dependency HTML-escaping Markdown renderer ([`ui/src/lib/markdown.ts`](ui/src/lib/markdown.ts)) supporting fenced code blocks, tables, lists and task lists, blockquotes, safe `http`/`https`/`mailto` links, and `file://` path pills. `Show turns` controls appear both in the inspector header and inline, alongside a `Truncate` toggle persisted in `localStorage` for collapsing tall turn cards.
- **Automatic stale-bundle rebuilds** — `agy-conversations ui` hashes UI config and source files (SHA-256 stored in `ui/dist/.build-hash`, with mtime fallback) and automatically runs `pnpm install --frozen-lockfile` and `pnpm build` when `ui/dist` is missing or stale. The check is skipped when `--no-build` or `AGY_CONVERSATIONS_UI_DIR` is set; if `pnpm` is unavailable or a rebuild fails, it falls back to serving an existing bundle with a warning.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `AGY_CONVERSATIONS_HOME` | Override state directory (default: `~/.gemini/config/agy-conversations`) |
| `AGY_CONVERSATIONS_UI_DIR` | Override built UI static directory (default: `ui/dist` relative to the repo; also skips the automatic `ui/dist` rebuild check) |
| `AGY_USAGE_PRICING` | Override path to `agy-usage-pricing.json` rate table (also checks adjacent script dir, repo root, `~/.local/bin/`, and `~/.gemini/config/`) |
| `XDG_CACHE_HOME` | Override cache directory for metrics cache (default: `~/.cache`) |
| `ENGINEERING_LOG_DIR` | Optional override for `engineering-log` directory |
| `ENGINEERING_LOG_SCRIPT` | Optional override for `eng_log.py` path |

## Development

```bash
make lint      # Check Python syntax
make test      # Run unit and integration tests
make ui-build  # Install UI dependencies (frozen lockfile) and build ui/dist
make ui-check  # Run svelte-check
make ui-dev    # Start the Vite dev server (proxies /api to 127.0.0.1:4410)
make check     # Run lint, test, ui-build, and ui-check
```
