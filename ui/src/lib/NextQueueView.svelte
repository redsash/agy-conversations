<script lang="ts">
  import Icons from './Icons.svelte';
  import type { EngLogThreadEntry, NextQueueEntry } from './types';

  interface Props {
    entries: NextQueueEntry[];
    engLogThreads?: EngLogThreadEntry[];
    projects: string[];
    onSelectConversation: (id: string) => void;
    onToggleDone: (convId: string, itemId: string, done: boolean) => Promise<void>;
    onAcceptSuggested: (convId: string, text: string) => Promise<void>;
    onHandoffItem: (convId: string, itemId: string, text: string) => void;
    onTrackEngLogThread?: (convId: string, text: string) => Promise<void>;
    onCloseEngLogThread?: (entryId: string, text: string) => Promise<void>;
  }

  let {
    entries,
    engLogThreads = [],
    projects,
    onSelectConversation,
    onToggleDone,
    onAcceptSuggested,
    onHandoffItem,
    onTrackEngLogThread,
    onCloseEngLogThread
  }: Props = $props();

  let projectFilter = $state('');
  let showSuggested = $state(true);
  let showEngThreads = $state(true);

  let tracked = $derived(
    entries.filter((e) => !e.suggested && (!projectFilter || e.project_name === projectFilter))
  );

  let suggested = $derived(
    entries.filter((e) => e.suggested && (!projectFilter || e.project_name === projectFilter))
  );

  let filteredEngThreads = $derived(
    engLogThreads.filter((t) => !projectFilter || t.project_name === projectFilter)
  );

  let trackedByProject = $derived.by(() => {
    const map = new Map<string, NextQueueEntry[]>();
    for (const entry of tracked) {
      const list = map.get(entry.project_name);
      if (list) list.push(entry);
      else map.set(entry.project_name, [entry]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  });
</script>

<section class="queue-shell" aria-label="Next steps queue">
  <div class="queue-toolbar">
    <div class="toolbar-left">
      <h2 class="section-heading">Next Queue</h2>
      <span class="badge-count">{tracked.length} open</span>
      {#if suggested.length > 0}
        <span class="badge-count muted">{suggested.length} suggested</span>
      {/if}
    </div>
    <div class="toolbar-right">
      <label class="sr-only" for="queue-proj-filter">Filter by project</label>
      <select id="queue-proj-filter" class="select" bind:value={projectFilter}>
        <option value="">All projects</option>
        {#each projects as p (p)}
          <option value={p}>{p}</option>
        {/each}
      </select>
      <button
        type="button"
        class={['chip', showSuggested && 'active']}
        onclick={() => (showSuggested = !showSuggested)}
      >
        <Icons name="spark" size={12} />
        AI suggested
      </button>
      {#if engLogThreads.length > 0}
        <button
          type="button"
          class={['chip', showEngThreads && 'active']}
          onclick={() => (showEngThreads = !showEngThreads)}
        >
          <Icons name="book" size={12} />
          Eng Log ({filteredEngThreads.length})
        </button>
      {/if}
    </div>
  </div>

  <div class="queue-body">
    {#if tracked.length === 0 && (!showSuggested || suggested.length === 0) && (!showEngThreads || filteredEngThreads.length === 0)}
      <div class="empty-state">
        <p class="empty-title">Your next queue is clear.</p>
        <p class="empty-hint">
          Select any conversation to add a next item, or run a digest to surface suggested follow-ups.
        </p>
      </div>
    {/if}

    {#each trackedByProject as [project, items] (project)}
      <div class="project-group">
        <div class="project-header">
          <Icons name="folder" size={13} />
          <span>{project}</span>
          <span class="muted tabular">{items.length}</span>
        </div>
        <ul class="item-list">
          {#each items as entry (`${entry.conversation_id}:${entry.item.id}`)}
            <li class="queue-item">
              <button
                type="button"
                class="check-btn"
                aria-label="Mark complete: {entry.item.text}"
                onclick={() => onToggleDone(entry.conversation_id, entry.item.id, true)}
              >
                <span class="checkbox-box"></span>
              </button>
              <div class="item-main">
                <p class="item-text">{entry.item.text}</p>
                <div class="item-meta">
                  <button
                    type="button"
                    class="link-inline"
                    onclick={() => onSelectConversation(entry.conversation_id)}
                  >
                    <span class="mono">{entry.short_id}</span>
                    <span>{entry.conversation_title}</span>
                  </button>
                  <span class="status-pill status-{entry.status}">
                    <span class="status-dot"></span>
                    {entry.status}
                  </span>
                </div>
              </div>
              <div class="item-actions">
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => onHandoffItem(entry.conversation_id, entry.item.id, entry.item.text)}
                >
                  <Icons name="handoff" size={12} />
                  Handoff
                </button>
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/each}

    {#if showSuggested && suggested.length > 0}
      <div class="project-group">
        <div class="project-header suggested-header">
          <Icons name="spark" size={13} />
          <span>Suggested by AI Digest</span>
          <span class="muted tabular">{suggested.length}</span>
        </div>
        <ul class="item-list">
          {#each suggested as entry (`sug:${entry.conversation_id}:${entry.item.id}`)}
            <li class="queue-item suggested">
              <div class="sug-icon" aria-hidden="true">
                <Icons name="spark" size={12} />
              </div>
              <div class="item-main">
                <p class="item-text">{entry.item.text}</p>
                <div class="item-meta">
                  <button
                    type="button"
                    class="link-inline"
                    onclick={() => onSelectConversation(entry.conversation_id)}
                  >
                    <span class="mono">{entry.short_id}</span>
                    <span>{entry.conversation_title}</span>
                  </button>
                  <span class="muted">{entry.project_name}</span>
                </div>
              </div>
              <div class="item-actions">
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => onAcceptSuggested(entry.conversation_id, entry.item.text)}
                >
                  <Icons name="plus" size={12} />
                  Track
                </button>
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if showEngThreads && filteredEngThreads.length > 0}
      <div class="project-group">
        <div class="project-header">
          <Icons name="book" size={13} />
          <span>Engineering Log Open Threads</span>
          <span class="muted tabular">{filteredEngThreads.length}</span>
        </div>
        <ul class="item-list">
          {#each filteredEngThreads as th (`eng:${th.entry_id}:${th.text}`)}
            <li class="queue-item">
              <div class="sug-icon" aria-hidden="true">
                <Icons name="book" size={12} />
              </div>
              <div class="item-main">
                <p class="item-text">{th.text}</p>
                <div class="item-meta">
                  {#if th.conversation_id}
                    <button
                      type="button"
                      class="link-inline"
                      onclick={() => onSelectConversation(th.conversation_id)}
                    >
                      <span class="mono">{th.short_id}</span>
                      <span>{th.entry_title}</span>
                    </button>
                  {:else}
                    <span class="mono muted">{th.entry_id}</span>
                    <span class="muted">{th.entry_title}</span>
                  {/if}
                  <span class="muted">{th.project_name}</span>
                  {#if th.stale}
                    <span class="stale-pill">stale {th.age_days}d</span>
                  {:else}
                    <span class="muted tabular">{th.age_days}d</span>
                  {/if}
                </div>
              </div>
              <div class="item-actions eng-row-actions">
                {#if th.conversation_id && onTrackEngLogThread}
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => onTrackEngLogThread(th.conversation_id, th.text)}
                  >
                    <Icons name="plus" size={12} />
                    Track
                  </button>
                {/if}
                {#if onCloseEngLogThread}
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => onCloseEngLogThread(th.entry_id, th.text)}
                  >
                    Close
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</section>

<style>
  .queue-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    overflow: hidden;
    container-type: inline-size;
    container-name: queue;
  }

  .queue-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 18px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }

  .toolbar-left,
  .toolbar-right {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .section-heading {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
  }

  .queue-body {
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    max-width: 860px;
    width: 100%;
  }

  .project-group {
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--surface);
    overflow: hidden;
  }

  .project-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 14px;
    background: var(--surface-raised);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .suggested-header {
    color: var(--accent-text);
  }

  .item-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .queue-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 11px 14px;
    border-bottom: 1px solid var(--border);
  }

  .queue-item:last-child {
    border-bottom: 0;
  }

  .queue-item:hover {
    background: var(--hover);
  }

  .check-btn {
    padding: 2px;
    margin: 0;
    border: 0;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .checkbox-box {
    width: 15px;
    height: 15px;
    border-radius: 4px;
    border: 1.5px solid var(--border-strong);
    display: block;
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .check-btn:hover .checkbox-box {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .sug-icon {
    color: var(--accent-text);
    padding-top: 3px;
    flex-shrink: 0;
  }

  .item-main {
    flex: 1;
    min-width: 0;
  }

  .item-text {
    margin: 0;
    font-size: 13px;
    color: var(--text);
    line-height: 1.45;
  }

  .item-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
    font-size: 11.5px;
  }

  .link-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    text-align: left;
  }

  .link-inline:hover {
    color: var(--accent-text);
  }

  .link-inline .mono {
    color: var(--accent-text);
    font-size: 11px;
  }

  .item-actions {
    flex-shrink: 0;
  }

  .eng-row-actions {
    display: flex;
    gap: 6px;
  }

  .stale-pill {
    font-size: 10px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    color: var(--warning);
    border: 1px solid color-mix(in srgb, var(--warning) 40%, transparent);
    background: color-mix(in srgb, var(--warning) 10%, transparent);
  }

  .muted {
    color: var(--text-muted);
  }

  .empty-state {
    padding: 60px 20px;
    text-align: center;
  }

  .empty-title {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 500;
  }

  .empty-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  @container queue (max-width: 460px) {
    .queue-toolbar {
      padding: 8px 12px;
      gap: 8px;
    }
    .queue-body {
      padding: 12px;
      gap: 12px;
    }
    .queue-item {
      flex-wrap: wrap;
      padding: 10px 12px;
      gap: 8px;
    }
    .item-actions {
      width: 100%;
      padding-left: 24px;
    }
  }
</style>
