<script lang="ts">
  import { onMount } from 'svelte';
  import GraphView from './lib/GraphView.svelte';
  import HandoffModal from './lib/HandoffModal.svelte';
  import Icons from './lib/Icons.svelte';
  import InspectorDrawer from './lib/InspectorDrawer.svelte';
  import NextQueueView from './lib/NextQueueView.svelte';
  import SessionsView from './lib/SessionsView.svelte';
  import { api } from './lib/api';
  import { fmtUsd } from './lib/format';
  import type {
    ConversationDetail,
    EdgeKind,
    OverviewResponse,
    Priority
  } from './lib/types';

  type Tab = 'sessions' | 'graph' | 'next';

  let tab = $state<Tab>('sessions');
  let theme = $state<'dark' | 'light'>('dark');
  let searchQuery = $state('');
  let searchInputEl = $state<HTMLInputElement | null>(null);

  let overview = $state<OverviewResponse | null>(null);
  let loadingOverview = $state(true);
  let loadError = $state('');

  let selectedId = $state<string | null>(null);
  let detail = $state<ConversationDetail | null>(null);
  let loadingDetail = $state(false);

  let handoffModal = $state<{
    kind: 'handoff' | 'branch';
    nextId?: string;
    focus?: string;
  } | null>(null);

  let toast = $state('');
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function notify(msg: string) {
    toast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast = '';
    }, 2800);
  }

  function applyTheme(next: 'dark' | 'light') {
    theme = next;
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#0d1014' : '#f6f8fa');
    try {
      localStorage.setItem('agy-conv-theme', next);
    } catch {
      // ignore storage restrictions
    }
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (tab !== 'sessions') params.set('tab', tab);
    if (selectedId) params.set('id', selectedId.slice(0, 8));
    const qs = params.toString();
    const url = qs ? `${location.pathname}?${qs}` : location.pathname;
    history.replaceState(null, '', url);
  }

  async function refreshOverview(keepSelected = true) {
    loadError = '';
    try {
      const data = await api.overview();
      overview = data;
      if (keepSelected && selectedId) {
        const match = data.conversations.find(
          (c) => c.id === selectedId || c.id.startsWith(selectedId!)
        );
        if (match) {
          selectedId = match.id;
        }
      }
    } catch (err) {
      loadError = err instanceof Error ? err.message : 'Failed to load conversations';
    } finally {
      loadingOverview = false;
    }
  }

  async function selectConversation(id: string | null) {
    if (!id) {
      selectedId = null;
      detail = null;
      syncUrl();
      return;
    }
    selectedId = id;
    syncUrl();
    loadingDetail = true;
    try {
      detail = await api.conversation(id);
      selectedId = detail.id;
      syncUrl();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load conversation');
    } finally {
      loadingDetail = false;
    }
  }

  function switchTab(next: Tab) {
    tab = next;
    syncUrl();
  }

  async function handleUpdateMeta(
    id: string,
    patch: { status?: string | null; priority?: Priority; notes?: string; tags?: string[] }
  ) {
    const updated = await api.updateConversation(id, patch);
    if (detail?.id === id) detail = updated;
    await refreshOverview();
  }

  async function handleAddNext(id: string, text: string) {
    const updated = await api.addNext(id, text);
    if (detail?.id === id) detail = updated;
    await refreshOverview();
    notify('Added next step');
  }

  async function handleToggleNext(id: string, itemId: string, done: boolean) {
    const updated = await api.updateNext(id, itemId, { done });
    if (detail?.id === id) detail = updated;
    await refreshOverview();
  }

  async function handleDeleteNext(id: string, itemId: string) {
    const updated = await api.deleteNext(id, itemId);
    if (detail?.id === id) detail = updated;
    await refreshOverview();
    notify('Removed next step');
  }

  async function handleAcceptSuggested(id: string, text?: string) {
    const updated = await api.acceptSuggested(id, text);
    if (detail?.id === id) detail = updated;
    await refreshOverview();
    notify(text ? 'Tracked suggested item' : 'Accepted AI suggestions');
  }

  async function handleRunDigest(id: string) {
    try {
      const updated = await api.runDigest(id);
      if (detail?.id === id) detail = updated;
      await refreshOverview();
      notify('Digest updated');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Digest failed');
    }
  }

  async function handleQueueEngLog(id: string) {
    try {
      const updated = await api.queueEngLog(id, true);
      if (detail?.id === id) detail = updated;
      await refreshOverview();
      notify('Queued for engineering-log');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Queue failed');
    }
  }

  async function handleDistillEngLog(id: string) {
    try {
      const res = await api.distillEngLog(id);
      if (detail?.id === id) detail = res.detail;
      await refreshOverview();
      const logged = res.distill?.logged?.length ?? 0;
      const appended = res.distill?.appended?.length ?? 0;
      const skipped = res.distill?.skipped?.length ?? 0;
      const failed = res.distill?.failed?.length ?? 0;
      if (failed > 0) notify('Distillation failed — check retry error');
      else if (logged > 0) notify('Logged to engineering-log');
      else if (appended > 0) notify('Appended follow-up addendum');
      else if (skipped > 0) notify('Skipped as trivial');
      else notify('Distillation finished');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Distillation failed');
    }
  }

  async function handleCloseEngLogThread(entryId: string, text: string) {
    try {
      await api.closeEngLogThread(entryId, text);
      await refreshOverview();
      if (selectedId) detail = await api.conversation(selectedId);
      notify('Closed engineering-log thread');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not close thread');
    }
  }

  async function handleTrackEngLogThread(convId: string, text: string) {
    try {
      const updated = await api.addNext(convId, text);
      if (detail?.id === convId) detail = updated;
      await refreshOverview();
      notify('Added thread to Next queue');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not track thread');
    }
  }

  async function handleCreateLink(from: string, to: string, kind: EdgeKind, label: string) {
    try {
      await api.createLink({ from, to, kind, label });
      await refreshOverview();
      if (selectedId) detail = await api.conversation(selectedId);
      notify(`Linked (${kind})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create link');
    }
  }

  async function handleDeleteLink(edgeId: string) {
    try {
      await api.deleteLink({ id: edgeId });
      await refreshOverview();
      if (selectedId) detail = await api.conversation(selectedId);
      notify('Link removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove link');
    }
  }

  async function handleHandoffFromQueue(convId: string, itemId: string, text: string) {
    await selectConversation(convId);
    handoffModal = { kind: 'handoff', nextId: itemId, focus: text };
  }

  function handleGlobalKey(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';

    if (event.key === '/' && !inInput) {
      event.preventDefault();
      searchInputEl?.focus();
      return;
    }
    if (inInput) {
      if (event.key === 'Escape') {
        target?.blur();
      }
      return;
    }
    if (event.key === '1') switchTab('sessions');
    else if (event.key === '2') switchTab('graph');
    else if (event.key === '3') switchTab('next');
    else if (event.key === 'r' && !event.metaKey && !event.ctrlKey) {
      refreshOverview();
      notify('Refreshed');
    } else if (event.key === 'Escape' && !handoffModal) {
      selectConversation(null);
    }
  }

  onMount(async () => {
    try {
      const saved = localStorage.getItem('agy-conv-theme');
      if (saved === 'light' || saved === 'dark') {
        applyTheme(saved);
      } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
        applyTheme('light');
      } else {
        applyTheme('dark');
      }
    } catch {
      applyTheme('dark');
    }

    const params = new URLSearchParams(location.search);
    const t = params.get('tab');
    if (t === 'graph' || t === 'next' || t === 'sessions') tab = t;
    const urlId = params.get('id');

    await refreshOverview(false);
    if (urlId && overview) {
      const match = overview.conversations.find((c) => c.id.startsWith(urlId));
      if (match) await selectConversation(match.id);
    }
  });
</script>

<svelte:window onkeydown={handleGlobalKey} />

<a class="skip-link" href="#main-content">Skip to content</a>

<div class="app-shell">
  <header class="topbar">
    <div class="topbar-left">
      <h1 class="brand mono">agy-conversations</h1>
      <nav class="tabs" aria-label="Primary views">
        <button
          type="button"
          class={['tab-btn', tab === 'sessions' && 'active']}
          onclick={() => switchTab('sessions')}
        >
          <Icons name="list" size={13} />
          Sessions
          {#if overview}
            <span class="tab-count tabular">{overview.stats.total_conversations}</span>
          {/if}
        </button>
        <button
          type="button"
          class={['tab-btn', tab === 'graph' && 'active']}
          onclick={() => switchTab('graph')}
        >
          <Icons name="graph" size={13} />
          Graph
          {#if overview && overview.stats.total_edges > 0}
            <span class="tab-count tabular">{overview.stats.total_edges}</span>
          {/if}
        </button>
        <button
          type="button"
          class={['tab-btn', tab === 'next' && 'active']}
          onclick={() => switchTab('next')}
        >
          <Icons name="check-square" size={13} />
          Next
          {#if overview && overview.stats.open_next > 0}
            <span class="tab-count warn tabular">{overview.stats.open_next}</span>
          {/if}
        </button>
      </nav>
    </div>

    <div class="topbar-right">
      {#if overview && overview.stats.eng_log_available}
        <span
          class={[
            'eng-pill tabular',
            overview.stats.eng_log_failed > 0
              ? 'danger'
              : overview.stats.eng_log_queued > 0 && 'warn',
          ]}
          title="Engineering Log status: {overview.stats.eng_log_logged} logged, {overview.stats.eng_log_queued} queued, {overview.stats.eng_log_failed} failed"
        >
          <Icons name="book" size={11} />
          {#if overview.stats.eng_log_failed > 0}
            {overview.stats.eng_log_failed} failed
          {:else if overview.stats.eng_log_queued > 0}
            {overview.stats.eng_log_queued} queued
          {:else}
            {overview.stats.eng_log_logged} logged
          {/if}
        </span>
      {/if}
      {#if overview}
        <span class="cost-summary tabular" title="Estimated total cost across all conversations">
          {fmtUsd(overview.stats.total_cost_usd)}
        </span>
      {/if}

      <div class="search-wrap">
        <span class="search-icon" aria-hidden="true">
          <Icons name="search" size={13} />
        </span>
        <label class="sr-only" for="global-search">Search conversations</label>
        <input
          id="global-search"
          bind:this={searchInputEl}
          class="input search-input"
          type="search"
          bind:value={searchQuery}
          placeholder="Search… (/)"
          autocomplete="off"
        />
      </div>

      <button
        type="button"
        class="btn btn-icon"
        aria-label="Refresh conversations"
        title="Refresh (r)"
        onclick={() => {
          refreshOverview();
          if (selectedId) selectConversation(selectedId);
        }}
      >
        <Icons name="refresh" size={14} />
      </button>

      <button
        type="button"
        class="btn btn-icon"
        aria-label="Toggle {theme === 'dark' ? 'light' : 'dark'} theme"
        title="Toggle theme"
        onclick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
      >
        <Icons name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
      </button>
    </div>
  </header>

  <main id="main-content" class={['workspace', Boolean(selectedId) && 'with-inspector']}>
    {#if loadingOverview && !overview}
      <div class="state-banner">Loading conversations…</div>
    {:else if loadError}
      <div class="state-banner error">
        <p>{loadError}</p>
        <button type="button" class="btn" onclick={() => refreshOverview()}>Retry</button>
      </div>
    {:else if overview}
      <div class="main-pane">
        {#if tab === 'sessions'}
          <SessionsView
            conversations={overview.conversations}
            projects={overview.projects}
            {selectedId}
            {searchQuery}
            engLogAvailable={overview.stats.eng_log_available}
            compact={Boolean(selectedId)}
            onSelect={selectConversation}
          />
        {:else if tab === 'graph'}
          <GraphView
            conversations={overview.conversations}
            edges={overview.edges}
            projects={overview.projects}
            {selectedId}
            onSelect={selectConversation}
            onCreateLink={handleCreateLink}
          />
        {:else}
          <NextQueueView
            entries={overview.next_queue}
            engLogThreads={overview.eng_log_threads}
            projects={overview.projects}
            onSelectConversation={selectConversation}
            onToggleDone={handleToggleNext}
            onAcceptSuggested={handleAcceptSuggested}
            onHandoffItem={handleHandoffFromQueue}
            onTrackEngLogThread={handleTrackEngLogThread}
            onCloseEngLogThread={handleCloseEngLogThread}
          />
        {/if}
      </div>

      {#if selectedId}
        <div class="inspector-pane">
          <InspectorDrawer
            {detail}
            loading={loadingDetail}
            allConversations={overview.conversations}
            onClose={() => selectConversation(null)}
            onSelectConversation={selectConversation}
            onUpdateMeta={handleUpdateMeta}
            onAddNext={handleAddNext}
            onToggleNext={handleToggleNext}
            onDeleteNext={handleDeleteNext}
            onAcceptSuggested={(id) => handleAcceptSuggested(id)}
            onRunDigest={handleRunDigest}
            onQueueEngLog={handleQueueEngLog}
            onDistillEngLog={handleDistillEngLog}
            onCloseEngLogThread={handleCloseEngLogThread}
            onCreateLink={handleCreateLink}
            onDeleteLink={handleDeleteLink}
            onOpenHandoff={(kind, nextId, focus) => {
              handoffModal = { kind, nextId, focus };
            }}
            onNotify={notify}
          />
        </div>
      {/if}
    {/if}
  </main>
</div>

{#if handoffModal && detail && overview}
  <HandoffModal
    conversation={detail}
    pricing={overview.pricing}
    initialKind={handoffModal.kind}
    initialNextId={handoffModal.nextId}
    initialFocus={handoffModal.focus}
    engLogAvailable={overview.stats.eng_log_available}
    onClose={() => (handoffModal = null)}
    onNotify={notify}
  />
{/if}

{#if toast}
  <div class="toast" role="status" aria-live="polite">{toast}</div>
{/if}

<style>
  .app-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }

  .topbar {
    height: var(--header-h);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .topbar-left,
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .brand {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
    letter-spacing: -0.01em;
  }

  .tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: 8px;
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 500;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .tab-btn:hover {
    background: var(--hover);
    color: var(--text);
  }

  .tab-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .tab-count {
    font-size: 10.5px;
    padding: 0 5px;
    height: 16px;
    line-height: 16px;
    border-radius: var(--radius-pill);
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }

  .tab-count.warn {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 40%, transparent);
  }

  .cost-summary {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .eng-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 11px;
    font-weight: 500;
    white-space: nowrap;
  }

  .eng-pill.warn {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 45%, transparent);
    background: color-mix(in srgb, var(--warning) 10%, transparent);
  }

  .eng-pill.danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 45%, transparent);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: 8px;
    color: var(--text-muted);
    pointer-events: none;
    display: inline-flex;
  }

  .search-input {
    width: 190px;
    padding-left: 26px;
  }

  .workspace {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr;
    min-height: 0;
    overflow: hidden;
  }

  .workspace.with-inspector {
    grid-template-columns: minmax(240px, 1fr) minmax(0, 3fr);
  }

  .main-pane,
  .inspector-pane {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .state-banner {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    height: 100%;
    color: var(--text-muted);
    font-size: 13px;
  }

  .state-banner.error {
    color: var(--danger);
  }

  .toast {
    position: fixed;
    right: 18px;
    bottom: 18px;
    z-index: 80;
    padding: 8px 14px;
    border-radius: var(--radius-md);
    background: var(--surface-raised);
    border: 1px solid var(--border-strong);
    color: var(--text);
    font-size: 12px;
    box-shadow: var(--shadow-overlay);
  }

  @media (max-width: 900px) {
    .cost-summary {
      display: none;
    }
    .workspace.with-inspector {
      grid-template-columns: 1fr;
    }
    .inspector-pane {
      position: fixed;
      inset: var(--header-h) 0 0 0;
      z-index: 40;
      box-shadow: var(--shadow-overlay);
    }
  }

  @media (max-width: 680px) {
    .search-input {
      width: 120px;
    }
    .brand {
      display: none;
    }
  }
</style>
