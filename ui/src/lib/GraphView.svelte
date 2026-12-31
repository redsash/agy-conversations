<script lang="ts">
  import Icons from './Icons.svelte';
  import { fmtUsd } from './format';
  import type { ConversationSummary, EdgeKind, GraphEdge } from './types';

  interface Props {
    conversations: ConversationSummary[];
    edges: GraphEdge[];
    projects: string[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    onCreateLink: (from: string, to: string, kind: EdgeKind, label: string) => Promise<void>;
  }

  let { conversations, edges, projects, selectedId, onSelect, onCreateLink }: Props = $props();

  const NODE_W = 216;
  const NODE_H = 66;
  const COL_GAP = 86;
  const ROW_GAP = 26;

  let projectFilter = $state('');
  let connectedOnly = $state(false);
  let connectMode = $state(false);
  let connectSource = $state<string | null>(null);
  let connectKind = $state<EdgeKind>('handoff');

  let viewX = $state(24);
  let viewY = $state(24);
  let zoom = $state(1);

  let customPositions = $state<Record<string, { x: number; y: number }>>({});
  let draggingNode = $state<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  let panning = $state<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  let visibleNodes = $derived.by(() => {
    const linkedIds = new Set<string>();
    for (const e of edges) {
      linkedIds.add(e.from);
      linkedIds.add(e.to);
    }
    return conversations.filter((c) => {
      if (c.is_empty && !linkedIds.has(c.id)) return false;
      if (c.archived && !linkedIds.has(c.id)) return false;
      if (projectFilter && c.project_name !== projectFilter) return false;
      if (connectedOnly && !linkedIds.has(c.id)) return false;
      return true;
    });
  });

  let visibleIdSet = $derived(new Set(visibleNodes.map((n) => n.id)));

  let visibleEdges = $derived(
    edges.filter((e) => visibleIdSet.has(e.from) && visibleIdSet.has(e.to))
  );

  // Deterministic layered DAG layout
  let layoutPositions = $derived.by(() => {
    const pos: Record<string, { x: number; y: number }> = {};
    const indeg = new Map<string, number>();
    const out = new Map<string, string[]>();
    for (const n of visibleNodes) {
      indeg.set(n.id, 0);
      out.set(n.id, []);
    }
    for (const e of visibleEdges) {
      indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
      out.get(e.from)?.push(e.to);
    }

    const layer = new Map<string, number>();
    const queue: string[] = [];
    for (const n of visibleNodes) {
      if ((indeg.get(n.id) ?? 0) === 0) {
        layer.set(n.id, 0);
        queue.push(n.id);
      }
    }
    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      const curL = layer.get(cur) ?? 0;
      for (const nxt of out.get(cur) ?? []) {
        const nextL = Math.max(layer.get(nxt) ?? 0, curL + 1);
        if (nextL <= visibleNodes.length) layer.set(nxt, nextL);
        const rem = (indeg.get(nxt) ?? 1) - 1;
        indeg.set(nxt, rem);
        if (rem === 0) queue.push(nxt);
      }
    }

    // Separate connected vs isolated so isolated cards form a tidy grid below
    const connected = visibleNodes.filter(
      (n) => visibleEdges.some((e) => e.from === n.id || e.to === n.id)
    );
    const isolated = visibleNodes.filter(
      (n) => !visibleEdges.some((e) => e.from === n.id || e.to === n.id)
    );

    const cols = new Map<number, ConversationSummary[]>();
    for (const n of connected) {
      const l = layer.get(n.id) ?? 0;
      const list = cols.get(l);
      if (list) list.push(n);
      else cols.set(l, [n]);
    }

    let maxY = 0;
    for (const [colIdx, nodesInCol] of [...cols.entries()].sort((a, b) => a[0] - b[0])) {
      nodesInCol.sort((a, b) => b.last_modified_ts - a.last_modified_ts);
      nodesInCol.forEach((n, rowIdx) => {
        const y = rowIdx * (NODE_H + ROW_GAP);
        pos[n.id] = { x: colIdx * (NODE_W + COL_GAP), y };
        if (y + NODE_H > maxY) maxY = y + NODE_H;
      });
    }

    const isoStartY = connected.length > 0 ? maxY + 64 : 0;
    const perRow = 4;
    isolated
      .sort((a, b) => b.last_modified_ts - a.last_modified_ts)
      .forEach((n, i) => {
        const col = i % perRow;
        const row = Math.floor(i / perRow);
        pos[n.id] = {
          x: col * (NODE_W + 28),
          y: isoStartY + row * (NODE_H + 22)
        };
      });

    return pos;
  });

  function nodePos(id: string): { x: number; y: number } {
    return customPositions[id] ?? layoutPositions[id] ?? { x: 0, y: 0 };
  }

  function edgePath(e: GraphEdge): string {
    const a = nodePos(e.from);
    const b = nodePos(e.to);
    const x1 = a.x + NODE_W;
    const y1 = a.y + NODE_H / 2;
    const x2 = b.x;
    const y2 = b.y + NODE_H / 2;
    const dx = Math.max(48, Math.abs(x2 - x1) * 0.5);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function edgeMid(e: GraphEdge): { x: number; y: number } {
    const a = nodePos(e.from);
    const b = nodePos(e.to);
    return {
      x: (a.x + NODE_W + b.x) / 2,
      y: (a.y + b.y + NODE_H) / 2 - 6
    };
  }

  function edgeColor(kind: EdgeKind): string {
    switch (kind) {
      case 'handoff': return 'var(--accent)';
      case 'branch': return 'var(--st-experiment)';
      case 'blocks': return 'var(--st-blocked)';
      case 'spawned': return 'var(--st-active)';
      case 'supersedes': return 'var(--st-waiting)';
      default: return 'var(--text-muted)';
    }
  }

  function fitView() {
    customPositions = {};
    viewX = 32;
    viewY = 32;
    zoom = 1;
  }

  function handleCanvasDown(event: PointerEvent) {
    if ((event.target as Element)?.closest('.graph-node')) return;
    panning = {
      startX: event.clientX,
      startY: event.clientY,
      origX: viewX,
      origY: viewY
    };
  }

  function handleNodeDown(event: PointerEvent, id: string) {
    event.stopPropagation();
    if (connectMode) return;
    const p = nodePos(id);
    draggingNode = {
      id,
      startX: event.clientX,
      startY: event.clientY,
      origX: p.x,
      origY: p.y
    };
  }

  function handlePointerMove(event: PointerEvent) {
    if (draggingNode) {
      const dx = (event.clientX - draggingNode.startX) / zoom;
      const dy = (event.clientY - draggingNode.startY) / zoom;
      customPositions[draggingNode.id] = {
        x: Math.round(draggingNode.origX + dx),
        y: Math.round(draggingNode.origY + dy)
      };
    } else if (panning) {
      viewX = panning.origX + (event.clientX - panning.startX);
      viewY = panning.origY + (event.clientY - panning.startY);
    }
  }

  function handlePointerUp() {
    draggingNode = null;
    panning = null;
  }

  function handleWheel(event: WheelEvent) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    zoom = Math.min(2, Math.max(0.45, Number((zoom * factor).toFixed(2))));
  }

  async function handleNodeClick(id: string) {
    if (connectMode) {
      if (!connectSource) {
        connectSource = id;
        return;
      }
      if (connectSource === id) {
        connectSource = null;
        return;
      }
      await onCreateLink(connectSource, id, connectKind, '');
      connectSource = null;
      connectMode = false;
      return;
    }
    onSelect(id);
  }
</script>

<section class="graph-shell" aria-label="Conversation relationship graph">
  <div class="graph-toolbar">
    <div class="tb-left">
      <label class="sr-only" for="graph-project">Filter project</label>
      <select id="graph-project" class="select" bind:value={projectFilter}>
        <option value="">All projects</option>
        {#each projects as p}
          <option value={p}>{p}</option>
        {/each}
      </select>

      <button
        type="button"
        class={['chip', connectedOnly && 'active']}
        onclick={() => (connectedOnly = !connectedOnly)}
      >
        Connected only
      </button>

      <button
        type="button"
        class={['chip', connectMode && 'active']}
        onclick={() => {
          connectMode = !connectMode;
          connectSource = null;
        }}
      >
        <Icons name="link" size={12} />
        {connectMode ? (connectSource ? 'Click target…' : 'Click source…') : 'Connect'}
      </button>

      {#if connectMode}
        <label class="sr-only" for="connect-kind">Link type</label>
        <select id="connect-kind" class="select" bind:value={connectKind}>
          <option value="handoff">handoff</option>
          <option value="branch">branch</option>
          <option value="relates">relates</option>
          <option value="blocks">blocks</option>
          <option value="supersedes">supersedes</option>
        </select>
      {/if}
    </div>

    <div class="tb-right">
      <span class="muted tabular">{visibleNodes.length} nodes · {visibleEdges.length} links · {Math.round(zoom * 100)}%</span>
      <button type="button" class="btn btn-sm" onclick={fitView}>
        <Icons name="fit" size={12} />
        Reset view
      </button>
    </div>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="graph-viewport"
    role="application"
    aria-label="Interactive conversation network canvas"
    onpointerdown={handleCanvasDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onwheel={handleWheel}
  >
    <svg class="graph-svg" width="100%" height="100%">
      <defs>
        <marker
          id="arrow-end"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--border-strong)" />
        </marker>
      </defs>

      <g transform="translate({viewX}, {viewY}) scale({zoom})">
        {#each visibleEdges as edge (edge.id)}
          {const mid = $derived(edgeMid(edge))}
          <g>
            <path
              d={edgePath(edge)}
              fill="none"
              stroke={edgeColor(edge.kind)}
              stroke-width="1.6"
              stroke-opacity="0.8"
              stroke-dasharray={edge.source === 'eng-log' ? '5 3' : edge.kind === 'relates' ? '4 4' : undefined}
              marker-end="url(#arrow-end)"
            />
            <text
              x={mid.x}
              y={mid.y}
              text-anchor="middle"
              class="edge-label"
            >
              {edge.label || edge.kind}
            </text>
          </g>
        {/each}

        {#each visibleNodes as node (node.id)}
          {const p = $derived(nodePos(node.id))}
          {const isSelected = $derived(node.id === selectedId)}
          {const isSource = $derived(node.id === connectSource)}
          <g
            class={['graph-node', isSelected && 'selected', isSource && 'source']}
            transform="translate({p.x}, {p.y})"
            role="button"
            tabindex="0"
            aria-label="{node.title}, {node.status}, {node.project_name}"
            onpointerdown={(e) => handleNodeDown(e, node.id)}
            onclick={() => handleNodeClick(node.id)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleNodeClick(node.id);
              }
            }}
          >
            <rect
              width={NODE_W}
              height={NODE_H}
              rx="8"
              class="node-rect"
            />
            <circle
              cx="14"
              cy="17"
              r="3.5"
              fill="var(--st-{node.status})"
            />
            <text x="24" y="21" class="node-id mono">{node.short_id}</text>
            <text x={NODE_W - 10} y="21" text-anchor="end" class="node-meta tabular">
              {node.open_next_count ? `${node.open_next_count} next` : fmtUsd(node.est_cost_usd)}
            </text>
            <text x="12" y="40" class="node-title">
              {node.title.length > 26 ? node.title.slice(0, 25) + '…' : node.title}
            </text>
            <text x="12" y="55" class="node-sub">
              {node.project_name.length > 28 ? node.project_name.slice(0, 27) + '…' : node.project_name}
            </text>
          </g>
        {/each}
      </g>
    </svg>

    {#if visibleEdges.length === 0 && !connectedOnly}
      <div class="graph-hint">
        No links yet — toggle <strong>Connect</strong> to link two conversations, or create a handoff/branch.
      </div>
    {/if}
  </div>
</section>

<style>
  .graph-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    overflow: hidden;
  }

  .graph-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    flex-shrink: 0;
  }

  .tb-left,
  .tb-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .graph-viewport {
    position: relative;
    flex: 1;
    overflow: hidden;
    background: var(--bg);
    background-image: radial-gradient(var(--border) 1px, transparent 1px);
    background-size: 20px 20px;
    cursor: grab;
    user-select: none;
  }

  .graph-viewport:active {
    cursor: grabbing;
  }

  .graph-svg {
    display: block;
  }

  .graph-node {
    cursor: pointer;
    outline: none;
  }

  .node-rect {
    fill: var(--surface);
    stroke: var(--border-strong);
    stroke-width: 1;
    transition: stroke 120ms ease, fill 120ms ease;
  }

  .graph-node:hover .node-rect {
    fill: var(--surface-raised);
    stroke: var(--accent);
  }

  .graph-node.selected .node-rect {
    fill: var(--selected);
    stroke: var(--accent);
    stroke-width: 2;
  }

  .graph-node.source .node-rect {
    stroke: var(--st-experiment);
    stroke-width: 2;
    stroke-dasharray: 4 3;
  }

  .graph-node:focus-visible .node-rect {
    stroke: var(--accent);
    stroke-width: 2.5;
  }

  .node-id {
    font-size: 10.5px;
    fill: var(--accent-text);
  }

  .node-meta {
    font-size: 10px;
    fill: var(--text-muted);
  }

  .node-title {
    font-size: 12px;
    font-weight: 600;
    fill: var(--text);
  }

  .node-sub {
    font-size: 10.5px;
    fill: var(--text-muted);
  }

  .edge-label {
    font-size: 10px;
    fill: var(--text-secondary);
    font-family: var(--font-mono);
  }

  .graph-hint {
    position: absolute;
    bottom: 14px;
    left: 14px;
    padding: 7px 12px;
    border-radius: var(--radius-md);
    background: var(--surface);
    border: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-secondary);
    pointer-events: none;
  }

  .muted {
    font-size: 11.5px;
    color: var(--text-muted);
  }
</style>
