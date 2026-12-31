<script lang="ts">
  import { onMount } from 'svelte';
  import Icons from './Icons.svelte';
  import { contextPct, fmtBytes, fmtDate, fmtTokens, fmtUsd } from './format';
  import { renderMarkdown } from './markdown';
  import type {
    ConversationDetail,
    ConversationStatus,
    ConversationSummary,
    EdgeKind,
    Priority
  } from './types';

  interface Props {
    detail: ConversationDetail | null;
    loading: boolean;
    allConversations: ConversationSummary[];
    onClose: () => void;
    onSelectConversation: (id: string) => void;
    onUpdateMeta: (
      id: string,
      patch: { status?: string | null; priority?: Priority; notes?: string; tags?: string[] }
    ) => Promise<void>;
    onAddNext: (id: string, text: string) => Promise<void>;
    onToggleNext: (id: string, itemId: string, done: boolean) => Promise<void>;
    onDeleteNext: (id: string, itemId: string) => Promise<void>;
    onAcceptSuggested: (id: string) => Promise<void>;
    onRunDigest: (id: string) => Promise<void>;
    onQueueEngLog: (id: string) => Promise<void>;
    onDistillEngLog: (id: string) => Promise<void>;
    onCloseEngLogThread: (entryId: string, text: string) => Promise<void>;
    onCreateLink: (from: string, to: string, kind: EdgeKind, label: string) => Promise<void>;
    onDeleteLink: (id: string) => Promise<void>;
    onOpenHandoff: (kind: 'handoff' | 'branch', focusNextId?: string, focusText?: string) => void;
    onNotify: (msg: string) => void;
  }

  let {
    detail,
    loading,
    allConversations,
    onClose,
    onSelectConversation,
    onUpdateMeta,
    onAddNext,
    onToggleNext,
    onDeleteNext,
    onAcceptSuggested,
    onRunDigest,
    onQueueEngLog,
    onDistillEngLog,
    onCloseEngLogThread,
    onCreateLink,
    onDeleteLink,
    onOpenHandoff,
    onNotify
  }: Props = $props();

  const STATUS_OPTIONS: ConversationStatus[] = [
    'active',
    'waiting',
    'paused',
    'experiment',
    'blocked',
    'done',
    'archived'
  ];
  const EDGE_KINDS: EdgeKind[] = ['handoff', 'branch', 'relates', 'blocks', 'spawned', 'supersedes'];
  const TRUNCATE_STORAGE_KEY = 'agy-conv-truncate-cards';

  let newNextText = $state('');
  let newTagText = $state('');
  let notesDraft = $state('');
  let notesDirty = $state(false);
  let notesSaveState = $state<'idle' | 'saving' | 'saved'>('idle');
  let digestRunning = $state(false);
  let engQueueBusy = $state(false);
  let engDistillBusy = $state(false);
  let addingLink = $state(false);
  let linkTargetId = $state('');
  let linkKind = $state<EdgeKind>('relates');
  let linkLabel = $state('');
  let showTranscript = $state(false);
  let truncateCards = $state(false);
  let lastLoadedId = $state('');

  onMount(() => {
    try {
      truncateCards = localStorage.getItem(TRUNCATE_STORAGE_KEY) === 'true';
    } catch {
      truncateCards = false;
    }
  });

  function toggleTruncateCards() {
    truncateCards = !truncateCards;
    try {
      localStorage.setItem(TRUNCATE_STORAGE_KEY, String(truncateCards));
    } catch {
      // ignore storage restrictions
    }
  }

  $effect(() => {
    if (detail && detail.id !== lastLoadedId) {
      lastLoadedId = detail.id;
      notesDraft = detail.notes || '';
      notesDirty = false;
      notesSaveState = 'idle';
      addingLink = false;
      linkTargetId = '';
      linkLabel = '';
      showTranscript = false;
    }
  });

  $effect(() => {
    if (!notesDirty || !detail) return;
    const convId = detail.id;
    const value = notesDraft;
    notesSaveState = 'saving';
    const timer = setTimeout(async () => {
      try {
        await onUpdateMeta(convId, { notes: value });
        notesDirty = false;
        notesSaveState = 'saved';
      } catch {
        notesSaveState = 'idle';
      }
    }, 600);
    return () => clearTimeout(timer);
  });

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`Copied ${label}`);
    } catch {
      onNotify(`Failed to copy ${label}`);
    }
  }

  async function submitNext(event: SubmitEvent) {
    event.preventDefault();
    if (!detail || !newNextText.trim()) return;
    const text = newNextText.trim();
    newNextText = '';
    await onAddNext(detail.id, text);
  }

  async function submitTag(event: SubmitEvent) {
    event.preventDefault();
    if (!detail || !newTagText.trim()) return;
    const tag = newTagText.trim();
    newTagText = '';
    if (detail.tags.includes(tag)) return;
    await onUpdateMeta(detail.id, { tags: [...detail.tags, tag] });
  }

  async function removeTag(tag: string) {
    if (!detail) return;
    await onUpdateMeta(detail.id, { tags: detail.tags.filter((t) => t !== tag) });
  }

  async function triggerDigest() {
    if (!detail || digestRunning) return;
    digestRunning = true;
    try {
      await onRunDigest(detail.id);
    } finally {
      digestRunning = false;
    }
  }

  async function triggerQueueEngLog() {
    if (!detail || engQueueBusy) return;
    engQueueBusy = true;
    try {
      await onQueueEngLog(detail.id);
    } finally {
      engQueueBusy = false;
    }
  }

  async function triggerDistillEngLog() {
    if (!detail || engDistillBusy) return;
    engDistillBusy = true;
    try {
      await onDistillEngLog(detail.id);
    } finally {
      engDistillBusy = false;
    }
  }

  async function submitLink(event: SubmitEvent) {
    event.preventDefault();
    if (!detail || !linkTargetId) return;
    await onCreateLink(detail.id, linkTargetId, linkKind, linkLabel.trim());
    addingLink = false;
    linkTargetId = '';
    linkLabel = '';
  }

  let linkCandidates = $derived(
    detail ? allConversations.filter((c) => c.id !== detail.id) : []
  );

  function convTitleById(id: string): string {
    return allConversations.find((c) => c.id === id)?.title ?? id.slice(0, 8);
  }

  let ctxPercent = $derived(detail ? contextPct(detail.last_context_tokens) : 0);
  let hasSuggestedNext = $derived(
    Boolean(detail?.digest?.suggested_next?.length)
  );
</script>

<aside class="inspector" aria-label="Conversation inspector">
  {#if loading && !detail}
    <div class="inspector-loading">Loading conversation…</div>
  {:else if !detail}
    <div class="inspector-empty">
      <p class="empty-title">Select a conversation</p>
      <p class="empty-hint">Use click or <kbd>j</kbd>/<kbd>k</kbd> to inspect context, next steps, and links.</p>
    </div>
  {:else}
    {#snippet turnControls()}
      <button
        type="button"
        class={['btn', 'btn-sm', showTranscript && 'is-active']}
        aria-pressed={showTranscript}
        onclick={() => (showTranscript = !showTranscript)}
      >
        <Icons name="list" size={12} />
        {showTranscript ? 'Hide turns' : `Show turns (${detail.recent_turns.length})`}
      </button>
      <button
        type="button"
        class={['btn', 'btn-sm', truncateCards && 'is-active']}
        aria-pressed={truncateCards}
        title={truncateCards ? 'Show full turn cards' : 'Truncate long turn cards'}
        onclick={toggleTruncateCards}
      >
        Truncate
      </button>
    {/snippet}

    <header class="inspector-header">
      <div class="header-top">
        <div class="id-row">
          <button
            type="button"
            class="copy-id mono"
            onclick={() => copyText(detail.id, 'conversation ID')}
            title="Copy full ID"
          >
            {detail.short_id}
            <Icons name="copy" size={11} />
          </button>
          {#each detail.origins as origin}
            <span class="origin-pill">{origin}</span>
          {/each}
        </div>
        <div class="header-actions">
          {#if detail.recent_turns.length > 0}
            {@render turnControls()}
          {/if}
          <button
            type="button"
            class="btn btn-ghost btn-icon btn-sm"
            aria-label="Close inspector"
            onclick={onClose}
          >
            <Icons name="x" size={14} />
          </button>
        </div>
      </div>

      <h2 class="conv-title">{detail.title}</h2>

      <div class="ws-line">
        <Icons name="folder" size={12} />
        <span class="mono truncate" title={detail.workspace_display || '(no workspace)'}>
          {detail.workspace_display || '(no workspace)'}
        </span>
        {#if detail.git_branch}
          <span class="branch-badge mono">{detail.git_branch}</span>
        {/if}
      </div>

      <div class="action-bar">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          onclick={() => copyText(detail.resume_command, 'resume command')}
        >
          <Icons name="copy" size={12} />
          Copy resume
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => onOpenHandoff('handoff')}
        >
          <Icons name="handoff" size={12} />
          Handoff
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => onOpenHandoff('branch')}
        >
          <Icons name="branch" size={12} />
          Branch
        </button>
        <button
          type="button"
          class="btn btn-sm"
          disabled={digestRunning}
          onclick={triggerDigest}
        >
          <Icons name="spark" size={12} />
          {digestRunning ? 'Digesting…' : detail.digest_state === 'fresh' ? 'Re-digest' : 'Digest'}
        </button>
      </div>
    </header>

    <div class="inspector-scroll">
      <!-- Status & Tags -->
      <section class="panel-section">
        <div class="meta-grid">
          <label class="field-pair">
            <span class="field-label">Status</span>
            <select
              class="select"
              value={detail.status_source === 'manual' ? detail.status : ''}
              onchange={(e) => {
                const v = (e.currentTarget as HTMLSelectElement).value;
                onUpdateMeta(detail.id, { status: v || null });
              }}
            >
              <option value="">auto ({detail.status})</option>
              {#each STATUS_OPTIONS as st}
                <option value={st}>{st}</option>
              {/each}
            </select>
          </label>
          <label class="field-pair">
            <span class="field-label">Priority</span>
            <select
              class="select"
              value={detail.priority}
              onchange={(e) => {
                const v = (e.currentTarget as HTMLSelectElement).value as Priority;
                onUpdateMeta(detail.id, { priority: v });
              }}
            >
              <option value="high">high</option>
              <option value="normal">normal</option>
              <option value="low">low</option>
            </select>
          </label>
        </div>

        <div class="tags-row">
          {#each detail.tags as tag (tag)}
            <span class="tag-pill">
              {tag}
              <button
                type="button"
                class="tag-remove"
                aria-label="Remove tag {tag}"
                onclick={() => removeTag(tag)}
              >
                <Icons name="x" size={10} />
              </button>
            </span>
          {/each}
          <form class="tag-form" onsubmit={submitTag}>
            <label class="sr-only" for="add-tag-input">Add tag</label>
            <input
              id="add-tag-input"
              class="input tag-input"
              bind:value={newTagText}
              placeholder="Add tag…"
              autocomplete="off"
              spellcheck="false"
            />
          </form>
        </div>
      </section>

      <!-- Telemetry -->
      <section class="panel-section">
        <div class="section-head">
          <h3 class="section-title">Telemetry</h3>
          <span class="muted tabular">{fmtDate(detail.last_modified_iso)}</span>
        </div>
        <dl class="stats-grid tabular">
          <div>
            <dt>Turns</dt>
            <dd>{detail.user_turns} user / {detail.step_count} steps</dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>{fmtUsd(detail.est_cost_usd)}</dd>
          </div>
          <div>
            <dt>Tokens</dt>
            <dd>{fmtTokens(detail.total_tokens)} ({detail.cache_hit_pct.toFixed(0)}% hit)</dd>
          </div>
          <div>
            <dt>Disk</dt>
            <dd>{fmtBytes(detail.disk_bytes)}</dd>
          </div>
        </dl>
        {#if detail.last_context_tokens > 0}
          <div class="ctx-meter">
            <div class="ctx-meter-top">
              <span>Context window</span>
              <span
                class={[
                  'tabular',
                  detail.context_pressure === 'high'
                    ? 'text-high'
                    : detail.context_pressure === 'medium' && 'text-med',
                ]}
              >
                {fmtTokens(detail.last_context_tokens)} / 250K
                {#if detail.context_pressure === 'high'}
                  · handoff recommended
                {/if}
              </span>
            </div>
            <div class="meter-track" aria-hidden="true">
              <div
                class={[
                  'meter-fill',
                  detail.context_pressure === 'high'
                    ? 'high'
                    : detail.context_pressure === 'medium' && 'med',
                ]}
                style="width: {ctxPercent}%"
              ></div>
            </div>
          </div>
        {/if}
        {#if Object.keys(detail.models_used).length > 0}
          <div class="models-row">
            {#each Object.entries(detail.models_used).sort((a, b) => b[1] - a[1]) as [model, count]}
              <span class="model-chip mono">{model} · {count}</span>
            {/each}
          </div>
        {/if}
      </section>

      <!-- Digest / Recap -->
      <section class="panel-section">
        <div class="section-head">
          <h3 class="section-title">Summary &amp; Status</h3>
          <span class="digest-state {detail.digest_state}">{detail.digest_state === 'none' ? 'heuristic' : `${detail.digest_state} digest`}</span>
        </div>

        {#if detail.digest}
          <p class="digest-oneliner">{detail.digest.one_liner}</p>
          {#if detail.digest.what_was_done.length > 0}
            <div class="recap-block">
              <div class="recap-label">What was done</div>
              <ul class="bullet-list">
                {#each detail.digest.what_was_done as line}
                  <li>{line}</li>
                {/each}
              </ul>
            </div>
          {/if}
          {#if detail.digest.whats_remaining.length > 0}
            <div class="recap-block">
              <div class="recap-label">Remaining</div>
              <ul class="bullet-list warn">
                {#each detail.digest.whats_remaining as line}
                  <li>{line}</li>
                {/each}
              </ul>
            </div>
          {/if}
        {:else}
          {#if detail.heuristic_done.length > 0}
            <ul class="bullet-list">
              {#each detail.heuristic_done as line}
                <li>{line}</li>
              {/each}
            </ul>
          {:else}
            <p class="muted">No summary yet. Click Digest to generate one.</p>
          {/if}
          {#if detail.heuristic_remaining.length > 0}
            <div class="recap-block">
              <div class="recap-label">Possible remaining</div>
              <ul class="bullet-list warn">
                {#each detail.heuristic_remaining as line}
                  <li>{line}</li>
                {/each}
              </ul>
            </div>
          {/if}
        {/if}

        {#if detail.artifacts.length > 0}
          <div class="artifacts-row">
            <span class="recap-label">Artifacts</span>
            <div class="chips-wrap">
              {#each detail.artifacts as art}
                <span class="artifact-chip mono">{art}</span>
              {/each}
            </div>
          </div>
        {/if}

        {#if detail.recent_turns.length > 0}
          <div class="turns-controls">
            {@render turnControls()}
          </div>
          {#if showTranscript}
            <div class="turns-list">
              {#each detail.recent_turns as turn, idx (idx)}
                <div class="turn-item {turn.role}">
                  <div class="turn-head">
                    <span class="turn-role">{turn.role === 'user' ? 'User' : 'Agent'}</span>
                    {#if turn.created_at}
                      <span class="turn-time tabular">{fmtDate(turn.created_at)}</span>
                    {/if}
                  </div>
                  <div class={['turn-markdown', truncateCards && 'is-truncated']}>
                    {@html renderMarkdown(turn.text)}
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      </section>

      <!-- Next Steps -->
      <section class="panel-section">
        <div class="section-head">
          <h3 class="section-title">What’s next ({detail.open_next_count} open)</h3>
          {#if hasSuggestedNext}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => onAcceptSuggested(detail.id)}
            >
              <Icons name="plus" size={11} />
              Accept AI
            </button>
          {/if}
        </div>

        {#if detail.next.length > 0}
          <ul class="next-list">
            {#each detail.next as item (item.id)}
              <li class={['next-row', item.done && 'done']}>
                <button
                  type="button"
                  class="check-toggle"
                  aria-label="{item.done ? 'Reopen' : 'Complete'} {item.text}"
                  onclick={() => onToggleNext(detail.id, item.id, !item.done)}
                >
                  {#if item.done}
                    <span class="box checked"><Icons name="check" size={10} /></span>
                  {:else}
                    <span class="box"></span>
                  {/if}
                </button>
                <span class="next-text">{item.text}</span>
                <div class="next-actions">
                  {#if !item.done}
                    <button
                      type="button"
                      class="btn btn-ghost btn-icon btn-sm"
                      title="Handoff this item"
                      aria-label="Handoff item: {item.text}"
                      onclick={() => onOpenHandoff('handoff', item.id, item.text)}
                    >
                      <Icons name="handoff" size={12} />
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn btn-ghost btn-icon btn-sm"
                    title="Delete item"
                    aria-label="Delete item: {item.text}"
                    onclick={() => onDeleteNext(detail.id, item.id)}
                  >
                    <Icons name="trash" size={12} />
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}

        <form class="add-next-form" onsubmit={submitNext}>
          <label class="sr-only" for="new-next-input">Add next step</label>
          <input
            id="new-next-input"
            class="input"
            bind:value={newNextText}
            placeholder="Add a next step…"
            autocomplete="off"
          />
          <button type="submit" class="btn btn-sm" disabled={!newNextText.trim()}>
            Add
          </button>
        </form>
      </section>

      <!-- Notes -->
      <section class="panel-section">
        <div class="section-head">
          <h3 class="section-title">Notes</h3>
          <span class="muted" aria-live="polite">
            {notesSaveState === 'saving' ? 'Saving…' : notesSaveState === 'saved' ? 'Saved' : ''}
          </span>
        </div>
        <label class="sr-only" for="conv-notes">Notes</label>
        <textarea
          id="conv-notes"
          class="textarea"
          bind:value={notesDraft}
          oninput={() => (notesDirty = true)}
          placeholder="Scratchpad notes, decisions, or context to remember…"
        ></textarea>
      </section>

      <!-- Engineering Log -->
      {#if detail.eng_log}
        {const el = $derived(detail.eng_log)}
        <section class="panel-section">
          <div class="section-head">
            <h3 class="section-title">Engineering Log</h3>
            <span class="eng-status-pill eng-{el.status}">{el.status}</span>
          </div>

          {#if el.entry_id}
            <div class="eng-meta-row">
              <button
                type="button"
                class="copy-id mono"
                onclick={() => copyText(el.entry_id!, 'entry ID')}
              >
                {el.entry_id}
                <Icons name="copy" size={10} />
              </button>
              <span class="muted">
                {[el.session_shape, el.outcome, el.confidence, el.shelf_life].filter(Boolean).join(' · ')}
              </span>
            </div>
            {#if el.friction !== null || el.value !== null}
              <p class="muted tabular">
                friction={el.friction ?? '—'} · value={el.value ?? '—'}{el.agent_impact ? ` · ${el.agent_impact}` : ''}
              </p>
            {/if}
            {#if el.belief_revisions.length > 0}
              <div class="recap-block">
                <div class="recap-label">Belief Revisions</div>
                <ul class="bullet-list">
                  {#each el.belief_revisions as br, idx (idx)}
                    <li>{br.revised_model ?? br.assumed ?? ''}</li>
                  {/each}
                </ul>
              </div>
            {/if}
            {#if el.dead_ends.length > 0}
              <div class="recap-block">
                <div class="recap-label">Dead Ends</div>
                <ul class="bullet-list warn">
                  {#each el.dead_ends as de, idx (idx)}
                    <li>{de.why_failed ?? de.hypothesis ?? ''}{de.error_signature ? ` (${de.error_signature})` : ''}</li>
                  {/each}
                </ul>
              </div>
            {/if}
            {#if el.graduated_rules.length > 0 || el.rule_candidates.length > 0}
              <div class="recap-block">
                <div class="recap-label">Rules</div>
                <ul class="bullet-list">
                  {#each [...el.graduated_rules, ...el.rule_candidates] as rc, idx (idx)}
                    <li>{rc.rule ?? ''}</li>
                  {/each}
                </ul>
              </div>
            {/if}
            {#if el.open_threads.length > 0}
              <div class="recap-block">
                <div class="recap-label">Open Threads ({el.open_threads.length})</div>
                <ul class="eng-thread-list">
                  {#each el.open_threads as th, idx (`${idx}:${th}`)}
                    <li class="eng-thread-row">
                      <span class="eng-thread-text">{th}</span>
                      <div class="eng-thread-actions">
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          onclick={() => onAddNext(detail.id, th)}
                        >
                          + Next
                        </button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          onclick={() => onCloseEngLogThread(el.entry_id!, th)}
                        >
                          Close
                        </button>
                      </div>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          {:else}
            {#if el.pending}
              <p class="muted">
                Pending stub: <span class="mono">{el.pending.stub_file}</span> (retries: {el.pending.retry_count}/3)
              </p>
              {#if el.pending.last_error}
                <p class="eng-error">{el.pending.last_error}</p>
              {/if}
            {:else if el.processed}
              <p class="muted">{el.processed.status}: {el.processed.detail || 'No detail'}</p>
            {:else}
              <p class="muted">Not yet logged in engineering-log.</p>
            {/if}
            <div class="eng-actions">
              <button
                type="button"
                class="btn btn-sm"
                disabled={engQueueBusy || el.status === 'queued'}
                onclick={triggerQueueEngLog}
              >
                <Icons name="book" size={11} />
                {engQueueBusy ? 'Queuing…' : el.status === 'queued' ? 'Queued' : 'Queue'}
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={engDistillBusy}
                onclick={triggerDistillEngLog}
              >
                <Icons name="spark" size={11} />
                {engDistillBusy ? 'Distilling…' : 'Distill now'}
              </button>
            </div>
          {/if}
        </section>
      {/if}

      <!-- Connections -->
      <section class="panel-section">
        <div class="section-head">
          <h3 class="section-title">Connections ({detail.incoming.length + detail.outgoing.length})</h3>
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (addingLink = !addingLink)}
          >
            <Icons name="link" size={11} />
            {addingLink ? 'Cancel' : 'Add link'}
          </button>
        </div>

        {#if addingLink}
          <form class="link-form" onsubmit={submitLink}>
            <label class="sr-only" for="link-target">Target conversation</label>
            <select id="link-target" class="select" bind:value={linkTargetId} required>
              <option value="">Select conversation…</option>
              {#each linkCandidates as c (c.id)}
                <option value={c.id}>{c.short_id} · {c.title}</option>
              {/each}
            </select>
            <div class="link-form-row">
              <label class="sr-only" for="link-kind">Edge kind</label>
              <select id="link-kind" class="select" bind:value={linkKind}>
                {#each EDGE_KINDS as k}
                  <option value={k}>{k}</option>
                {/each}
              </select>
              <label class="sr-only" for="link-label">Edge label</label>
              <input
                id="link-label"
                class="input"
                bind:value={linkLabel}
                placeholder="Label (optional)…"
                autocomplete="off"
              />
              <button type="submit" class="btn btn-primary btn-sm" disabled={!linkTargetId}>
                Link
              </button>
            </div>
          </form>
        {/if}

        {#if detail.incoming.length === 0 && detail.outgoing.length === 0}
          <p class="muted">No links yet. Handoffs and branches link automatically.</p>
        {:else}
          <ul class="links-list">
            {#each detail.incoming as e (`in:${e.id}`)}
              <li class="link-item">
                <span class="edge-dir">from</span>
                <span class="edge-kind">{e.label || e.kind}</span>
                <button
                  type="button"
                  class="link-jump truncate"
                  onclick={() => onSelectConversation(e.from)}
                >
                  <span class="mono">{e.from.slice(0, 8)}</span>
                  <span class="truncate">{convTitleById(e.from)}</span>
                </button>
                {#if e.source === 'manual'}
                  <button
                    type="button"
                    class="btn btn-ghost btn-icon btn-sm"
                    aria-label="Remove link"
                    onclick={() => onDeleteLink(e.id)}
                  >
                    <Icons name="x" size={11} />
                  </button>
                {/if}
              </li>
            {/each}
            {#each detail.outgoing as e (`out:${e.id}`)}
              <li class="link-item">
                <span class="edge-dir">to</span>
                <span class="edge-kind">{e.label || e.kind}</span>
                <button
                  type="button"
                  class="link-jump truncate"
                  onclick={() => onSelectConversation(e.to)}
                >
                  <span class="mono">{e.to.slice(0, 8)}</span>
                  <span class="truncate">{convTitleById(e.to)}</span>
                </button>
                {#if e.source === 'manual'}
                  <button
                    type="button"
                    class="btn btn-ghost btn-icon btn-sm"
                    aria-label="Remove link"
                    onclick={() => onDeleteLink(e.id)}
                  >
                    <Icons name="x" size={11} />
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  {/if}
</aside>

<style>
  .inspector {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    background: var(--surface);
    border-left: 1px solid var(--border);
    overflow: hidden;
  }

  .inspector-loading,
  .inspector-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 32px;
    text-align: center;
    color: var(--text-muted);
  }

  .empty-title {
    margin: 0 0 6px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--text);
  }

  .empty-hint {
    margin: 0;
    font-size: 12px;
  }

  kbd {
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 10.5px;
  }

  .inspector-header {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .header-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
    flex-shrink: 0;
  }

  .btn.is-active {
    background: var(--accent-soft);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    color: var(--accent-text);
  }

  .btn.is-active:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  }

  .id-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .copy-id {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--accent-text);
    font-size: 11px;
  }

  .copy-id:hover {
    border-color: var(--border-strong);
  }

  .origin-pill {
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    border: 1px solid var(--border);
    font-size: 10.5px;
    color: var(--text-muted);
    text-transform: uppercase;
  }

  .conv-title {
    margin: 8px 0 5px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--text);
  }

  .ws-line {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-secondary);
    min-width: 0;
  }

  .branch-badge {
    padding: 1px 6px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 10.5px;
    flex-shrink: 0;
  }

  .action-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 12px;
  }

  .inspector-scroll {
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .panel-section {
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }

  .section-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
  }

  .meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .field-pair {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field-label {
    font-size: 11px;
    color: var(--text-muted);
  }

  .tags-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
  }

  .tag-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 7px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    border: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-secondary);
  }

  .tag-remove {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
  }

  .tag-remove:hover {
    color: var(--danger);
  }

  .tag-input {
    width: 110px;
    height: 22px;
    font-size: 11px;
  }

  .stats-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 14px;
    margin: 0;
  }

  .stats-grid dt {
    font-size: 11px;
    color: var(--text-muted);
  }

  .stats-grid dd {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--text);
  }

  .ctx-meter {
    margin-top: 12px;
  }

  .ctx-meter-top {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-muted);
    margin-bottom: 5px;
  }

  .text-high { color: var(--st-blocked); font-weight: 600; }
  .text-med { color: var(--st-waiting); }

  .meter-track {
    height: 5px;
    background: var(--border);
    border-radius: 3px;
    overflow: hidden;
  }

  .meter-fill {
    height: 100%;
    background: var(--st-active);
    border-radius: 3px;
  }

  .meter-fill.med { background: var(--st-waiting); }
  .meter-fill.high { background: var(--st-blocked); }

  .models-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 10px;
  }

  .model-chip {
    font-size: 10.5px;
    padding: 2px 6px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .digest-state {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }

  .digest-state.fresh {
    color: var(--st-active);
    border-color: color-mix(in srgb, var(--st-active) 35%, transparent);
  }

  .digest-state.stale {
    color: var(--st-waiting);
    border-color: color-mix(in srgb, var(--st-waiting) 35%, transparent);
  }

  .digest-oneliner {
    margin: 0 0 8px;
    font-size: 12.5px;
    color: var(--text);
  }

  .recap-block {
    margin-top: 8px;
  }

  .recap-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-muted);
    margin-bottom: 4px;
  }

  .bullet-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .bullet-list.warn li {
    color: var(--text);
  }

  .artifacts-row {
    margin-top: 10px;
  }

  .chips-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .artifact-chip {
    font-size: 10.5px;
    padding: 2px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
  }

  .turns-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }

  .turns-list {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .turn-item {
    padding: 9px 12px;
    border-radius: 12px 12px 12px 3px;
    background: var(--bg);
    border: 1px solid var(--border);
    min-width: 0;
    max-width: 92%;
    width: fit-content;
    text-align: left;
    align-self: flex-start;
  }

  .turn-item.user {
    align-self: flex-end;
    max-width: 86%;
    background: color-mix(in srgb, var(--accent) 11%, var(--bg));
    border-color: color-mix(in srgb, var(--accent) 32%, var(--border));
    border-radius: 12px 12px 3px 12px;
  }

  .turn-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 4px;
  }

  .turn-role {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
  }

  .turn-item.user .turn-role {
    color: var(--accent-text);
  }

  .turn-time {
    font-size: 10px;
    color: var(--text-muted);
  }

  .turn-markdown {
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--text);
    min-width: 0;
    max-width: 100%;
    word-break: break-word;
    overflow-wrap: anywhere;
  }

  .turn-markdown.is-truncated {
    max-height: 150px;
    overflow: hidden;
    mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
    -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
  }

  .turn-markdown :global(> :first-child) {
    margin-top: 0;
  }

  .turn-markdown :global(> :last-child) {
    margin-bottom: 0;
  }

  .turn-markdown :global(p) {
    margin: 0 0 8px;
  }

  .turn-markdown :global(h1),
  .turn-markdown :global(h2),
  .turn-markdown :global(h3),
  .turn-markdown :global(h4),
  .turn-markdown :global(h5),
  .turn-markdown :global(h6) {
    margin: 10px 0 5px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--text);
  }

  .turn-markdown :global(h1) { font-size: 14.5px; }
  .turn-markdown :global(h2) { font-size: 13.5px; }
  .turn-markdown :global(h3) { font-size: 12.5px; }
  .turn-markdown :global(h4),
  .turn-markdown :global(h5),
  .turn-markdown :global(h6) { font-size: 12px; color: var(--text-secondary); }

  .turn-markdown :global(ul),
  .turn-markdown :global(ol) {
    margin: 4px 0 8px;
    padding-left: 18px;
  }

  .turn-markdown :global(li) {
    margin: 2px 0;
  }

  .turn-markdown :global(li > ul),
  .turn-markdown :global(li > ol) {
    margin: 2px 0 2px;
  }

  .turn-markdown :global(li.md-task) {
    list-style: none;
    margin-left: -16px;
    display: flex;
    align-items: flex-start;
    gap: 6px;
  }

  .turn-markdown :global(.md-check) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 13px;
    height: 13px;
    margin-top: 3px;
    border-radius: 3px;
    border: 1.5px solid var(--border-strong);
    font-size: 9px;
    line-height: 1;
    flex-shrink: 0;
    color: var(--accent-contrast);
  }

  .turn-markdown :global(.md-check.checked) {
    background: var(--st-active);
    border-color: var(--st-active);
  }

  .turn-markdown :global(strong) {
    font-weight: 600;
    color: var(--text);
  }

  .turn-markdown :global(code) {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 1px 4px;
    border-radius: var(--radius-sm);
    background: var(--surface-raised);
    border: 1px solid var(--border);
  }

  .turn-markdown :global(pre) {
    margin: 6px 0 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--surface);
    border: 1px solid var(--border);
    overflow-x: auto;
    max-width: 100%;
  }

  .turn-markdown :global(pre code) {
    display: block;
    padding: 0;
    border: 0;
    background: transparent;
    white-space: pre;
    word-break: normal;
    overflow-wrap: normal;
    line-height: 1.45;
  }

  .turn-markdown :global(blockquote) {
    margin: 6px 0 8px;
    padding: 4px 10px;
    border-left: 3px solid var(--border-strong);
    color: var(--text-secondary);
    background: var(--surface);
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  }

  .turn-markdown :global(hr) {
    border: 0;
    border-top: 1px solid var(--border);
    margin: 10px 0;
  }

  .turn-markdown :global(a) {
    color: var(--accent-text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .turn-markdown :global(.md-file-ref) {
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--accent-text);
    background: var(--accent-soft);
    padding: 0 4px;
    border-radius: var(--radius-sm);
    cursor: default;
  }

  .turn-markdown :global(table) {
    display: block;
    width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    margin: 6px 0 8px;
    font-size: 11.5px;
  }

  .turn-markdown :global(th),
  .turn-markdown :global(td) {
    border: 1px solid var(--border);
    padding: 4px 8px;
    text-align: left;
  }

  .turn-markdown :global(th) {
    background: var(--surface-raised);
    font-weight: 600;
  }

  .next-list {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .next-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 5px 6px;
    border-radius: var(--radius-md);
  }

  .next-row:hover {
    background: var(--hover);
  }

  .check-toggle {
    padding: 2px 0 0;
    border: 0;
    background: transparent;
    flex-shrink: 0;
  }

  .box {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    border: 1.5px solid var(--border-strong);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--accent-contrast);
  }

  .box.checked {
    background: var(--st-active);
    border-color: var(--st-active);
  }

  .next-text {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
    word-break: break-word;
  }

  .next-row.done .next-text {
    text-decoration: line-through;
    color: var(--text-muted);
  }

  .next-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0.7;
  }

  .next-row:hover .next-actions {
    opacity: 1;
  }

  .add-next-form {
    display: flex;
    gap: 6px;
  }

  .add-next-form .input {
    flex: 1;
    min-width: 0;
  }

  .link-form {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .link-form-row {
    display: flex;
    gap: 6px;
  }

  .link-form-row .input {
    flex: 1;
    min-width: 0;
  }

  .links-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .link-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: var(--radius-md);
    background: var(--bg);
    border: 1px solid var(--border);
    min-width: 0;
  }

  .edge-dir {
    font-size: 10px;
    color: var(--text-muted);
    width: 26px;
    flex-shrink: 0;
  }

  .edge-kind {
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: var(--radius-sm);
    background: var(--surface-raised);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .link-jump {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: transparent;
    padding: 0;
    font-size: 12px;
    color: var(--text);
    text-align: left;
  }

  .link-jump:hover {
    color: var(--accent-text);
  }

  .link-jump .mono {
    color: var(--accent-text);
    font-size: 10.5px;
    flex-shrink: 0;
  }

  .muted {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .eng-status-pill {
    font-size: 10.5px;
    padding: 1px 7px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    color: var(--text-muted);
    text-transform: lowercase;
  }

  .eng-status-pill.eng-logged,
  .eng-status-pill.eng-appended {
    color: var(--st-active);
    border-color: color-mix(in srgb, var(--st-active) 40%, transparent);
    background: color-mix(in srgb, var(--st-active) 10%, transparent);
  }

  .eng-status-pill.eng-queued {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);
    background: color-mix(in srgb, var(--warning) 10%, transparent);
  }

  .eng-status-pill.eng-failed {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 40%, transparent);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }

  .eng-meta-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 4px;
    font-size: 11.5px;
  }

  .eng-actions {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }

  .eng-error {
    margin: 4px 0 0;
    font-size: 11.5px;
    color: var(--danger);
    word-break: break-word;
  }

  .eng-thread-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .eng-thread-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--radius-md);
    background: var(--bg);
    border: 1px solid var(--border);
  }

  .eng-thread-text {
    flex: 1;
    min-width: 0;
    font-size: 12px;
  }

  .eng-thread-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }
</style>
