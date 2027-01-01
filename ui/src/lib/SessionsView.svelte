<script lang="ts">
  import { onMount } from 'svelte';
  import Icons from './Icons.svelte';
  import { contextPct, fmtTokens, fmtUsd } from './format';
  import type { ConversationStatus, ConversationSummary, EngLogStatus, Priority } from './types';

  interface Props {
    conversations: ConversationSummary[];
    projects: string[];
    selectedId: string | null;
    searchQuery: string;
    engLogAvailable?: boolean;
    onSelect: (id: string) => void;
  }

  let {
    conversations,
    projects,
    selectedId,
    searchQuery,
    engLogAvailable = false,
    onSelect
  }: Props = $props();

  type SortKey = 'age' | 'priority' | 'cost' | 'context' | 'turns' | 'title';
  type GroupKey = 'none' | 'project' | 'status' | 'priority';

  const PREFS_STORAGE_KEY = 'agy-conv-sessions-prefs-v1';
  const PRIORITY_OPTIONS: Priority[] = ['high', 'normal', 'low'];
  const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };
  const PRIORITY_GROUP_LABEL: Record<Priority, string> = {
    high: 'High priority',
    normal: 'Normal priority',
    low: 'Low priority'
  };

  let projectFilter = $state('');
  let statusFilter = $state<ConversationStatus | ''>('');
  let priorityFilter = $state<Priority | ''>('');
  let engLogFilter = $state<EngLogStatus | ''>('');
  let hasNextOnly = $state(false);
  let showArchived = $state(false);
  let showEmpty = $state(false);
  let sortBy = $state<SortKey>('age');
  let groupBy = $state<GroupKey>('project');

  onMount(() => {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{ sortBy: SortKey; groupBy: GroupKey }>;
      if (
        parsed.sortBy === 'age' ||
        parsed.sortBy === 'priority' ||
        parsed.sortBy === 'cost' ||
        parsed.sortBy === 'context' ||
        parsed.sortBy === 'turns' ||
        parsed.sortBy === 'title'
      ) {
        sortBy = parsed.sortBy;
      }
      if (
        parsed.groupBy === 'none' ||
        parsed.groupBy === 'project' ||
        parsed.groupBy === 'status' ||
        parsed.groupBy === 'priority'
      ) {
        groupBy = parsed.groupBy;
      }
    } catch {
      // ignore storage errors
    }
  });

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ sortBy, groupBy }));
    } catch {
      // ignore storage errors
    }
  }

  const ENG_LOG_OPTIONS: EngLogStatus[] = ['logged', 'queued', 'failed', 'appended', 'skipped', 'unlogged'];

  const STATUS_OPTIONS: ConversationStatus[] = [
    'running',
    'active',
    'waiting',
    'blocked',
    'experiment',
    'paused',
    'done',
    'archived'
  ];

  let filtered = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = conversations.filter((c) => {
      if (!showArchived && c.archived && statusFilter !== 'archived') return false;
      if (!showEmpty && c.is_empty && !c.notes && c.open_next_count === 0) return false;
      if (projectFilter && c.project_name !== projectFilter) return false;
      if (statusFilter && c.status !== statusFilter) return false;
      if (priorityFilter && (c.priority || 'normal') !== priorityFilter) return false;
      if (engLogFilter && (c.eng_log?.status ?? '') !== engLogFilter) return false;
      if (hasNextOnly && c.open_next_count === 0) return false;
      if (q) {
        const hay = `${c.id} ${c.title} ${c.project_name} ${c.workspace_display} ${c.tags.join(' ')} ${c.summary} ${c.notes} ${c.eng_log?.entry_id ?? ''} ${c.eng_log?.title ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'priority':
          return (
            (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) ||
            b.last_modified_ts - a.last_modified_ts
          );
        case 'cost':
          return b.est_cost_usd - a.est_cost_usd || b.last_modified_ts - a.last_modified_ts;
        case 'context':
          return b.last_context_tokens - a.last_context_tokens || b.last_modified_ts - a.last_modified_ts;
        case 'turns':
          return b.user_turns - a.user_turns || b.step_count - a.step_count;
        case 'title':
          return a.title.localeCompare(b.title);
        default:
          return b.last_modified_ts - a.last_modified_ts;
      }
    });
    return list;
  });

  let grouped = $derived.by(() => {
    if (groupBy === 'none') {
      return [{ label: '', items: filtered, cost: filtered.reduce((s, x) => s + x.est_cost_usd, 0) }];
    }
    const map = new Map<string, ConversationSummary[]>();
    for (const c of filtered) {
      const key =
        groupBy === 'project'
          ? c.project_name
          : groupBy === 'priority'
            ? c.priority || 'normal'
            : c.status;
      const bucket = map.get(key);
      if (bucket) bucket.push(c);
      else map.set(key, [c]);
    }
    const entries = [...map.entries()];
    if (groupBy === 'priority') {
      entries.sort(
        ([a], [b]) =>
          (PRIORITY_RANK[a as Priority] ?? 1) - (PRIORITY_RANK[b as Priority] ?? 1)
      );
    } else {
      entries.sort(([a], [b]) => a.localeCompare(b));
    }
    return entries.map(([key, items]) => ({
      label: groupBy === 'priority' ? (PRIORITY_GROUP_LABEL[key as Priority] ?? key) : key,
      items,
      cost: items.reduce((s, x) => s + x.est_cost_usd, 0)
    }));
  });

  function clearFilters() {
    projectFilter = '';
    statusFilter = '';
    priorityFilter = '';
    engLogFilter = '';
    hasNextOnly = false;
    showArchived = false;
    showEmpty = false;
  }

  let hasActiveFilters = $derived(
    Boolean(
      projectFilter ||
        statusFilter ||
        priorityFilter ||
        engLogFilter ||
        hasNextOnly ||
        showArchived ||
        showEmpty
    )
  );

  let visibleOrder = $derived(grouped.flatMap((g) => g.items));

  function handleKeyNav(event: KeyboardEvent) {
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (visibleOrder.length === 0) return;

    if (event.key === 'j' || event.key === 'ArrowDown') {
      event.preventDefault();
      const idx = visibleOrder.findIndex((c) => c.id === selectedId);
      const next = visibleOrder[Math.min(visibleOrder.length - 1, idx + 1)];
      if (next) onSelect(next.id);
    } else if (event.key === 'k' || event.key === 'ArrowUp') {
      event.preventDefault();
      const idx = visibleOrder.findIndex((c) => c.id === selectedId);
      const prevIdx = idx <= 0 ? 0 : idx - 1;
      const prev = visibleOrder[prevIdx];
      if (prev) onSelect(prev.id);
    }
  }
</script>

<svelte:window onkeydown={handleKeyNav} />

<section class="sessions-shell" aria-label="Conversations list">
  <div class="toolbar">
    <div class="filters-row">
      <label class="control-inline">
        <span class="sr-only">Filter by project</span>
        <select class="select" bind:value={projectFilter} name="project-filter">
          <option value="">All projects ({projects.length})</option>
          {#each projects as p (p)}
            <option value={p}>{p}</option>
          {/each}
        </select>
      </label>

      <label class="control-inline">
        <span class="sr-only">Filter by status</span>
        <select class="select" bind:value={statusFilter} name="status-filter">
          <option value="">All statuses</option>
          {#each STATUS_OPTIONS as st (st)}
            <option value={st}>{st}</option>
          {/each}
        </select>
      </label>

      <label class="control-inline">
        <span class="sr-only">Filter by priority</span>
        <select class="select" bind:value={priorityFilter} name="priority-filter">
          <option value="">All priorities</option>
          {#each PRIORITY_OPTIONS as pr (pr)}
            <option value={pr}>{pr}</option>
          {/each}
        </select>
      </label>

      {#if engLogAvailable}
        <label class="control-inline">
          <span class="sr-only">Filter by engineering-log status</span>
          <select class="select" bind:value={engLogFilter} name="eng-log-filter">
            <option value="">Eng log: all</option>
            {#each ENG_LOG_OPTIONS as els (els)}
              <option value={els}>{els}</option>
            {/each}
          </select>
        </label>
      {/if}

      <button
        type="button"
        class={['chip', hasNextOnly && 'active']}
        onclick={() => (hasNextOnly = !hasNextOnly)}
      >
        <Icons name="check-square" size={12} />
        Has next
      </button>

      <button
        type="button"
        class={['chip', showArchived && 'active']}
        onclick={() => (showArchived = !showArchived)}
      >
        Archived
      </button>

      <button
        type="button"
        class={['chip', showEmpty && 'active']}
        onclick={() => (showEmpty = !showEmpty)}
      >
        Empty
      </button>

      {#if hasActiveFilters}
        <button type="button" class="btn btn-ghost btn-sm" onclick={clearFilters}>
          Reset
        </button>
      {/if}
    </div>

    <div class="sort-row">
      <label class="control-label">
        <span>Group</span>
        <select class="select" bind:value={groupBy} name="group-by" onchange={savePrefs}>
          <option value="none">Flat</option>
          <option value="project">Project</option>
          <option value="status">Status</option>
          <option value="priority">Priority</option>
        </select>
      </label>

      <label class="control-label">
        <span>Sort</span>
        <select class="select" bind:value={sortBy} name="sort-by" onchange={savePrefs}>
          <option value="age">Recent</option>
          <option value="priority">Priority</option>
          <option value="cost">Cost</option>
          <option value="context">Context</option>
          <option value="turns">Turns</option>
          <option value="title">Title</option>
        </select>
      </label>
    </div>
  </div>

  <div class="table-scroll">
    {#if filtered.length === 0}
      <div class="empty-state">
        <p class="empty-title">No conversations match these filters.</p>
        <p class="empty-hint">Try clearing your search or toggling Archived/Empty sessions.</p>
        {#if hasActiveFilters}
          <button type="button" class="btn" onclick={clearFilters}>Reset filters</button>
        {/if}
      </div>
    {:else}
      {#each grouped as group (group.label || '__all')}
        {#if group.label}
          <div class="group-header">
            <span class="group-name">{group.label}</span>
            <span class="group-meta tabular">
              {group.items.length} · {fmtUsd(group.cost)}
            </span>
          </div>
        {/if}

        <table class="conv-table">
          <thead>
            <tr>
              <th class="col-title">Conversation</th>
              <th class="col-status">Status</th>
              <th class="col-priority">Priority</th>
              <th class="col-project">Project</th>
              <th class="col-num col-turns">Turns</th>
              <th class="col-ctx">Context</th>
              <th class="col-num col-cost">Cost</th>
              <th class="col-num col-next">Next</th>
              <th class="col-num col-age">Age</th>
            </tr>
          </thead>
          <tbody>
            {#each group.items as conv (conv.id)}
              {const pct = $derived(contextPct(conv.last_context_tokens))}
              {const isSel = $derived(conv.id === selectedId)}
              {const links = $derived(conv.in_degree + conv.out_degree)}
              <tr
                class={['conv-row', isSel && 'selected']}
                onclick={() => onSelect(conv.id)}
              >
                <td class="col-title">
                  <button
                    type="button"
                    class="row-btn"
                    onclick={(e) => {
                      e.stopPropagation();
                      onSelect(conv.id);
                    }}
                  >
                    <div class="title-line">
                      {#if conv.pinned}
                        <span class="pin-mark" title="Pinned">
                          <Icons name="pin" size={11} />
                        </span>
                      {/if}
                      <span class="conv-title truncate">{conv.title}</span>
                      {#if conv.priority !== 'normal'}
                        <span
                          class={['priority-pill', `prio-${conv.priority}`, 'inline-prio']}
                          title="Priority: {conv.priority}"
                        >
                          {conv.priority}
                        </span>
                      {/if}
                      {#if conv.digest_state === 'fresh'}
                        <span class="digest-mark fresh" title="Fresh AI digest">
                          <Icons name="spark" size={11} />
                        </span>
                      {/if}
                      {#if links > 0}
                        <span class="link-badge tabular" title="{links} graph link(s)">
                          <Icons name="link" size={10} />
                          {links}
                        </span>
                      {/if}
                      {#if conv.eng_log && conv.eng_log.status !== 'unlogged'}
                        <span
                          class="eng-badge eng-{conv.eng_log.status}"
                          title="engineering-log: {conv.eng_log.status}{conv.eng_log.entry_id ? ` (${conv.eng_log.entry_id})` : ''}"
                        >
                          {conv.eng_log.status}
                        </span>
                      {/if}
                    </div>
                    <div class="sub-line">
                      <span class="mono id-chip">{conv.short_id}</span>
                      {#if conv.summary}
                        <span class="truncate summary-snippet">{conv.summary}</span>
                      {:else if conv.git_branch}
                        <span class="mono branch-chip">{conv.git_branch}</span>
                      {/if}
                    </div>
                  </button>
                </td>
                <td class="col-status">
                  <span class="status-pill status-{conv.status}">
                    <span class="status-dot"></span>
                    {conv.status}
                  </span>
                </td>
                <td class="col-priority">
                  <span class="priority-pill prio-{conv.priority}">{conv.priority}</span>
                </td>
                <td class="col-project">
                  <span class="project-text truncate" title={conv.workspace_display || conv.project_name}>
                    {conv.project_name}
                  </span>
                </td>
                <td class="col-num col-turns tabular muted">
                  {#if conv.step_count}
                    {conv.user_turns}<span class="sep">/</span>{conv.step_count}
                  {:else}
                    —
                  {/if}
                </td>
                <td class="col-ctx">
                  {#if conv.last_context_tokens > 0}
                    <div class="ctx-cell">
                      <span
                        class={[
                          'tabular ctx-val',
                          conv.context_pressure === 'high'
                            ? 'ctx-high'
                            : conv.context_pressure === 'medium' && 'ctx-med',
                        ]}
                      >
                        {fmtTokens(conv.last_context_tokens)}
                      </span>
                      <div class="ctx-bar" aria-hidden="true">
                        <div
                          class={[
                            'ctx-fill',
                            conv.context_pressure === 'high'
                              ? 'high'
                              : conv.context_pressure === 'medium' && 'med',
                          ]}
                          style="width: {pct}%"
                        ></div>
                      </div>
                    </div>
                  {:else}
                    <span class="muted">—</span>
                  {/if}
                </td>
                <td class={['col-num col-cost tabular', !conv.est_cost_usd && 'muted']}>
                  {fmtUsd(conv.est_cost_usd)}
                </td>
                <td class="col-num col-next tabular">
                  {#if conv.open_next_count > 0}
                    <span class="next-pill">{conv.open_next_count}</span>
                  {:else}
                    <span class="muted">—</span>
                  {/if}
                </td>
                <td class="col-num col-age tabular muted">{conv.age}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/each}
    {/if}
  </div>
</section>

<style>
  .sessions-shell {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    overflow: hidden;
    container-type: inline-size;
    container-name: sessions;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }

  .filters-row,
  .sort-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .control-inline,
  .control-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .table-scroll {
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .group-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 14px;
    background: var(--surface-raised);
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    z-index: 2;
  }

  .group-name {
    font-weight: 600;
    font-size: 12px;
    color: var(--text);
  }

  .group-meta {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .conv-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .conv-table thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    padding: 7px 10px;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-muted);
    text-align: left;
    white-space: nowrap;
  }

  .conv-table thead th.col-num {
    text-align: right;
  }

  .col-title { width: auto; min-width: 0; }
  .col-status { width: 104px; }
  .col-priority { width: 74px; }
  .col-project { width: 132px; }
  .col-num { width: 64px; text-align: right; }
  .col-next { width: 56px; }
  .col-ctx { width: 92px; }

  .inline-prio {
    display: none;
  }

  .conv-row {
    border-bottom: 1px solid var(--border);
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .conv-row:hover {
    background: var(--hover);
  }

  .conv-row.selected {
    background: var(--selected);
  }

  .conv-row td {
    padding: 7px 10px;
    vertical-align: middle;
  }

  .row-btn {
    display: block;
    width: 100%;
    padding: 0;
    margin: 0;
    border: 0;
    background: transparent;
    text-align: left;
    min-width: 0;
  }

  .row-btn:focus-visible {
    outline-offset: 4px;
    border-radius: var(--radius-sm);
  }

  .title-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .conv-title {
    font-weight: 500;
    color: var(--text);
    font-size: 12.5px;
  }

  .pin-mark {
    color: var(--accent);
    display: inline-flex;
  }

  .digest-mark.fresh {
    color: var(--st-active);
    display: inline-flex;
  }

  .link-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 16px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    border: 1px solid var(--border);
    font-size: 10px;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .eng-badge {
    display: inline-flex;
    align-items: center;
    height: 16px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    font-size: 9.5px;
    font-weight: 500;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .eng-badge.eng-logged,
  .eng-badge.eng-appended {
    color: var(--st-active);
    border-color: color-mix(in srgb, var(--st-active) 35%, transparent);
    background: color-mix(in srgb, var(--st-active) 10%, transparent);
  }

  .eng-badge.eng-queued {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);
    background: color-mix(in srgb, var(--warning) 10%, transparent);
  }

  .eng-badge.eng-failed {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }

  .sub-line {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
    min-width: 0;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .id-chip {
    font-size: 10.5px;
    color: var(--accent-text);
    flex-shrink: 0;
  }

  .branch-chip {
    font-size: 10.5px;
    color: var(--text-secondary);
  }

  .summary-snippet {
    min-width: 0;
  }

  .project-text {
    display: block;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .muted {
    color: var(--text-muted);
  }

  .sep {
    margin: 0 1px;
    opacity: 0.5;
  }

  .ctx-cell {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .ctx-val {
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .ctx-val.ctx-med { color: var(--st-waiting); }
  .ctx-val.ctx-high { color: var(--st-blocked); font-weight: 600; }

  .ctx-bar {
    height: 3px;
    border-radius: 2px;
    background: var(--border);
    overflow: hidden;
  }

  .ctx-fill {
    height: 100%;
    background: var(--st-active);
    border-radius: 2px;
  }

  .ctx-fill.med { background: var(--st-waiting); }
  .ctx-fill.high { background: var(--st-blocked); }

  .next-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    height: 18px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--warning) 16%, transparent);
    color: var(--warning);
    font-size: 11px;
    font-weight: 600;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 64px 20px;
    text-align: center;
  }

  .empty-title {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    color: var(--text);
  }

  .empty-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  @container sessions (max-width: 859px) {
    .col-project,
    .col-ctx,
    .col-turns {
      display: none;
    }
  }

  @container sessions (max-width: 559px) {
    .toolbar {
      padding: 6px 10px;
      gap: 6px;
    }
    .col-status,
    .col-priority,
    .col-cost,
    .col-next,
    .col-age {
      display: none;
    }
    .inline-prio {
      display: inline-flex;
    }
  }
</style>
