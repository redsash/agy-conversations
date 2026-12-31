<script lang="ts">
  import Icons from './Icons.svelte';
  import { api } from './api';
  import type { ConversationDetail, HandoffResponse, ModelRates } from './types';

  interface Props {
    conversation: ConversationDetail;
    pricing: Record<string, ModelRates>;
    initialKind: 'handoff' | 'branch';
    initialNextId?: string;
    initialFocus?: string;
    engLogAvailable?: boolean;
    onClose: () => void;
    onNotify: (msg: string) => void;
  }

  let {
    conversation,
    pricing,
    initialKind,
    initialNextId,
    initialFocus = '',
    engLogAvailable = false,
    onClose,
    onNotify
  }: Props = $props();

  const EFFORT_OPTIONS = ['', 'low', 'medium', 'high', 'xhigh'];
  const MODE_OPTIONS = ['', 'plan', 'accept-edits', 'auto'];

  let kind = $state<'handoff' | 'branch'>('handoff');
  let model = $state('gemini-4-neon-high');
  let effort = $state('');
  let mode = $state('');
  let dir = $state('');
  let focus = $state('');
  let selectedNextIds = $state<string[]>([]);
  let includeEngLog = $state(true);
  let preview = $state<HandoffResponse | null>(null);
  let loading = $state(false);
  let errorMsg = $state('');

  $effect(() => {
    kind = initialKind;
    dir = conversation.workspace_path || '';
    focus = initialFocus;
    selectedNextIds = initialNextId
      ? [initialNextId]
      : conversation.next.filter((n) => !n.done).map((n) => n.id);
  });

  let modelChoices = $derived.by(() => {
    const base = [
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', key: 'gemini-4-neon' },
      { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', key: 'gemini-4-neon' },
      { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)', key: 'gemini-4-hydrogen' },
      { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)', key: 'gemini-4-hydrogen' },
      { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)', key: 'gemini-4-carbon' },
      { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', key: 'gemini-pro-orchestrator-neon' }
    ];
    return base.map((m) => {
      const r = pricing[m.key];
      const rateLabel = r ? `$${r.input}/$${r.cached}/$${r.output}` : 'unpriced';
      return { ...m, rateLabel };
    });
  });

  async function refreshPreview() {
    loading = true;
    errorMsg = '';
    try {
      preview = await api.buildHandoff(conversation.id, {
        kind,
        model: model || undefined,
        effort: effort || undefined,
        mode: mode || undefined,
        dir: dir || undefined,
        focus: focus || undefined,
        next_ids: selectedNextIds,
        include_eng_log: includeEngLog
      });
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Could not build brief';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    // Reactively rebuild preview when parameters change
    void kind;
    void model;
    void effort;
    void mode;
    void dir;
    void focus;
    void includeEngLog;
    void selectedNextIds.join(',');
    const timer = setTimeout(refreshPreview, 150);
    return () => clearTimeout(timer);
  });

  function toggleNextId(id: string) {
    if (selectedNextIds.includes(id)) {
      selectedNextIds = selectedNextIds.filter((x) => x !== id);
    } else {
      selectedNextIds = [...selectedNextIds, id];
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied ${label}`);
    } catch {
      onNotify(`Failed to copy ${label}`);
    }
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="modal-backdrop" role="presentation" onclick={onClose}>
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="handoff-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={handleKey}
  >
    <header class="modal-header">
      <div>
        <h2 id="handoff-title" class="modal-title">
          {kind === 'branch' ? 'Branch conversation' : 'Handoff with fresh context'}
        </h2>
        <p class="modal-sub">
          From <span class="mono">{conversation.short_id}</span> · {conversation.title}
        </p>
      </div>
      <button type="button" class="btn btn-ghost btn-icon" aria-label="Close modal" onclick={onClose}>
        <Icons name="x" size={16} />
      </button>
    </header>

    <div class="modal-body">
      <div class="controls-col">
        <div class="segmented" role="group" aria-label="Link kind">
          <button
            type="button"
            class={['seg-btn', kind === 'handoff' && 'active']}
            onclick={() => (kind = 'handoff')}
          >
            <Icons name="handoff" size={13} />
            Handoff
          </button>
          <button
            type="button"
            class={['seg-btn', kind === 'branch' && 'active']}
            onclick={() => (kind = 'branch')}
          >
            <Icons name="branch" size={13} />
            Branch
          </button>
        </div>

        <label class="field">
          <span>Target model</span>
          <select class="select" bind:value={model}>
            {#each modelChoices as mc}
              <option value={mc.id}>{mc.label} ({mc.rateLabel})</option>
            {/each}
          </select>
        </label>

        <div class="two-col">
          <label class="field">
            <span>Effort</span>
            <select class="select" bind:value={effort}>
              {#each EFFORT_OPTIONS as ef}
                <option value={ef}>{ef || 'default'}</option>
              {/each}
            </select>
          </label>
          <label class="field">
            <span>Mode</span>
            <select class="select" bind:value={mode}>
              {#each MODE_OPTIONS as md}
                <option value={md}>{md || 'default'}</option>
              {/each}
            </select>
          </label>
        </div>

        <label class="field">
          <span>Workspace directory</span>
          <input class="input mono" bind:value={dir} spellcheck="false" autocomplete="off" />
        </label>

        <label class="field">
          <span>Focus instruction</span>
          <textarea
            class="textarea"
            bind:value={focus}
            placeholder="What should this new session focus on?"
          ></textarea>
        </label>

        {#if engLogAvailable}
          <label class="check-line">
            <input type="checkbox" bind:checked={includeEngLog} />
            <span>Include engineering-log traps &amp; guardrails</span>
          </label>
        {/if}

        {#if conversation.next.filter((n) => !n.done).length > 0}
          <div class="field">
            <span>Include next items</span>
            <div class="next-checks">
              {#each conversation.next.filter((n) => !n.done) as item (item.id)}
                <label class="check-line">
                  <input
                    type="checkbox"
                    checked={selectedNextIds.includes(item.id)}
                    onchange={() => toggleNextId(item.id)}
                  />
                  <span>{item.text}</span>
                </label>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <div class="preview-col">
        <div class="preview-head">
          <span>Brief preview</span>
          {#if loading}
            <span class="muted">Updating…</span>
          {/if}
        </div>
        {#if errorMsg}
          <p class="error-text">{errorMsg}</p>
        {/if}
        <pre class="brief-pre mono">{preview?.brief ?? 'Generating brief…'}</pre>
      </div>
    </div>

    <footer class="modal-footer">
      <button type="button" class="btn" onclick={onClose}>Close</button>
      <div class="footer-right">
        <button
          type="button"
          class="btn"
          disabled={!preview}
          onclick={() => preview && copy(preview.brief, 'brief')}
        >
          <Icons name="copy" size={13} />
          Copy brief
        </button>
        <button
          type="button"
          class="btn btn-primary"
          disabled={!preview}
          onclick={() => preview && copy(preview.command, 'launch command')}
        >
          <Icons name="copy" size={13} />
          Copy launch command
        </button>
      </div>
    </footer>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }

  .modal-card {
    width: min(920px, 100%);
    max-height: calc(100vh - 40px);
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-overlay);
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }

  .modal-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .modal-sub {
    margin: 3px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .modal-body {
    flex: 1;
    display: grid;
    grid-template-columns: 320px 1fr;
    gap: 0;
    overflow: auto;
    overscroll-behavior: contain;
  }

  .controls-col {
    padding: 16px 18px;
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .segmented {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .seg-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 26px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
  }

  .seg-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .next-checks {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    max-height: 140px;
    overflow: auto;
  }

  .check-line {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: 12px;
    color: var(--text);
    cursor: pointer;
  }

  .preview-col {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    min-width: 0;
    background: var(--bg);
  }

  .preview-head {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-muted);
    margin-bottom: 8px;
  }

  .brief-pre {
    flex: 1;
    margin: 0;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font-size: 11.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
    overflow: auto;
  }

  .error-text {
    margin: 0 0 8px;
    color: var(--danger);
    font-size: 12px;
  }

  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--surface);
  }

  .footer-right {
    display: flex;
    gap: 8px;
  }

  .muted {
    color: var(--text-muted);
  }

  @media (max-width: 780px) {
    .modal-body {
      grid-template-columns: 1fr;
    }
    .controls-col {
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
  }
</style>
