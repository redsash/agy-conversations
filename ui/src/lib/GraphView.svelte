<script lang="ts">
  import { onMount } from 'svelte';
  import Icons from './Icons.svelte';
  import { fmtUsd } from './format';
  import {
    NODE_H,
    NODE_W,
    computeBounds,
    computeClusterBoxes,
    computeGraphLayout,
    routeEdges,
    type ClusterBox
  } from './graphLayout';
  import type { ConversationSummary, EdgeKind, GraphEdge, NodePoint } from './types';

  interface Props {
    conversations: ConversationSummary[];
    edges: GraphEdge[];
    projects: string[];
    savedPositions: Record<string, NodePoint>;
    selectedId: string | null;
    onSelect: (id: string) => void;
    onCreateLink: (from: string, to: string, kind: EdgeKind, label: string) => Promise<void>;
    onSavePositions: (
      positions: Record<string, NodePoint | null>,
      replace?: boolean
    ) => Promise<void>;
  }

  let {
    conversations,
    edges,
    projects,
    savedPositions,
    selectedId,
    onSelect,
    onCreateLink,
    onSavePositions
  }: Props = $props();

  const VIEW_STORAGE_KEY = 'agy-conv-graph-view-v1';
  const DRAG_THRESHOLD_PX = 5;

  let projectFilter = $state('');
  let connectedOnly = $state(false);
  let connectMode = $state(false);
  let connectSource = $state<string | null>(null);
  let connectKind = $state<EdgeKind>('handoff');

  let viewX = $state(24);
  let viewY = $state(24);
  let zoom = $state(1);

  let viewportEl = $state<HTMLDivElement | null>(null);
  let hoveredNodeId = $state<string | null>(null);

  let draggingNode = $state<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    curX: number;
    curY: number;
    hasMoved: boolean;
  } | null>(null);

  let draggingCluster = $state<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    origPositions: Record<string, NodePoint>;
    dx: number;
    dy: number;
    hasMoved: boolean;
  } | null>(null);

  let panning = $state<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Non-reactive click suppression after a real drag gesture
  let suppressedClickId: string | null = null;
  let suppressClickUntil = 0;
  let wheelSaveTimer: ReturnType<typeof setTimeout> | null = null;

  function loadViewPrefs(): boolean {
    try {
      const raw = localStorage.getItem(VIEW_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as Partial<{
        viewX: number;
        viewY: number;
        zoom: number;
        projectFilter: string;
        connectedOnly: boolean;
      }>;
      if (typeof parsed.projectFilter === 'string') projectFilter = parsed.projectFilter;
      if (typeof parsed.connectedOnly === 'boolean') connectedOnly = parsed.connectedOnly;
      if (
        typeof parsed.viewX === 'number' &&
        Number.isFinite(parsed.viewX) &&
        typeof parsed.viewY === 'number' &&
        Number.isFinite(parsed.viewY) &&
        typeof parsed.zoom === 'number' &&
        Number.isFinite(parsed.zoom)
      ) {
        viewX = parsed.viewX;
        viewY = parsed.viewY;
        zoom = Math.min(2.2, Math.max(0.25, parsed.zoom));
        return true;
      }
    } catch {
      // ignore storage errors
    }
    return false;
  }

  function saveViewPrefs() {
    try {
      localStorage.setItem(
        VIEW_STORAGE_KEY,
        JSON.stringify({
          viewX: Math.round(viewX * 10) / 10,
          viewY: Math.round(viewY * 10) / 10,
          zoom: Math.round(zoom * 1000) / 1000,
          projectFilter,
          connectedOnly
        })
      );
    } catch {
      // ignore storage errors
    }
  }

  onMount(() => {
    const hasSavedViewport = loadViewPrefs();
    if (!hasSavedViewport) {
      requestAnimationFrame(() => {
        fitView();
      });
    }
    return () => {
      if (wheelSaveTimer) clearTimeout(wheelSaveTimer);
    };
  });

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

  let layout = $derived(computeGraphLayout(visibleNodes, visibleEdges));

  let effectivePositions = $derived.by(() => {
    const pos: Record<string, NodePoint> = { ...layout.positions };
    for (const [id, pt] of Object.entries(savedPositions)) {
      if (visibleIdSet.has(id)) {
        pos[id] = pt;
      }
    }
    if (draggingCluster?.hasMoved) {
      for (const [nid, pt] of Object.entries(draggingCluster.origPositions)) {
        pos[nid] = {
          x: pt.x + draggingCluster.dx,
          y: pt.y + draggingCluster.dy
        };
      }
    }
    if (draggingNode?.hasMoved) {
      pos[draggingNode.id] = { x: draggingNode.curX, y: draggingNode.curY };
    }
    return pos;
  });

  let totalMovedCount = $derived(Object.keys(savedPositions).length);

  let clusterBoxes = $derived(computeClusterBoxes(layout.clusters, effectivePositions));

  let routedEdges = $derived(routeEdges(visibleEdges, effectivePositions, layout));

  let routedById = $derived(new Map(routedEdges.map((r) => [r.id, r])));

  // Hover/selection neighborhood focus (only when focused node has >= 1 visible edge)
  let focusNodeId = $derived(connectMode ? null : hoveredNodeId ?? selectedId);
  let focusNeighbors = $derived.by(() => {
    if (!focusNodeId) return null;
    const nbs = new Set<string>();
    let hasEdge = false;
    for (const e of visibleEdges) {
      if (e.from === focusNodeId) {
        hasEdge = true;
        nbs.add(e.to);
      } else if (e.to === focusNodeId) {
        hasEdge = true;
        nbs.add(e.from);
      }
    }
    if (!hasEdge) return null;
    nbs.add(focusNodeId);
    return nbs;
  });

  function nodePos(id: string): NodePoint {
    return effectivePositions[id] ?? { x: 0, y: 0 };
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
    if (!viewportEl || visibleNodes.length === 0) {
      viewX = 32;
      viewY = 32;
      zoom = 1;
      saveViewPrefs();
      return;
    }
    const b = computeBounds(
      visibleNodes.map((n) => n.id),
      effectivePositions
    );
    if (!b) return;
    const pad = 36;
    const vw = Math.max(200, viewportEl.clientWidth);
    const vh = Math.max(200, viewportEl.clientHeight);
    const nextZoom = Math.min(
      1.1,
      Math.max(0.35, Math.min((vw - pad * 2) / Math.max(1, b.width), (vh - pad * 2) / Math.max(1, b.height)))
    );
    zoom = Number(nextZoom.toFixed(2));
    viewX = Math.round((vw - b.width * zoom) / 2 - b.minX * zoom);
    viewY = Math.round((vh - b.height * zoom) / 2 - b.minY * zoom);
    saveViewPrefs();
  }

  async function resetLayout() {
    await onSavePositions({}, true);
    requestAnimationFrame(() => {
      fitView();
    });
  }

  function handleCanvasDown(event: PointerEvent) {
    if (event.button !== 0) return;
    if ((event.target as Element)?.closest('.graph-node, .cluster-group')) return;
    try {
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    } catch {
      // ignore synthetic pointer capture errors
    }
    panning = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: viewX,
      origY: viewY
    };
  }

  function handleClusterDown(event: PointerEvent, cluster: ClusterBox) {
    if (event.button !== 0 || connectMode) return;
    event.stopPropagation();
    try {
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    } catch {
      // ignore synthetic pointer capture errors
    }
    const origPositions: Record<string, NodePoint> = {};
    for (const nid of cluster.nodeIds) {
      origPositions[nid] = nodePos(nid);
    }
    draggingCluster = {
      id: cluster.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origPositions,
      dx: 0,
      dy: 0,
      hasMoved: false
    };
  }

  function handleNodeDown(event: PointerEvent, id: string) {
    if (event.button !== 0) return;
    event.stopPropagation();
    suppressedClickId = null;
    suppressClickUntil = 0;
    if (connectMode) return;
    try {
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    } catch {
      // ignore synthetic pointer capture errors
    }
    const p = nodePos(id);
    draggingNode = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: p.x,
      origY: p.y,
      curX: p.x,
      curY: p.y,
      hasMoved: false
    };
  }

  function handlePointerMove(event: PointerEvent) {
    if (draggingNode && event.pointerId === draggingNode.pointerId) {
      const rawDx = event.clientX - draggingNode.startX;
      const rawDy = event.clientY - draggingNode.startY;
      const dist = Math.hypot(rawDx, rawDy);
      if (!draggingNode.hasMoved && dist < DRAG_THRESHOLD_PX) {
        return;
      }
      const dx = rawDx / zoom;
      const dy = rawDy / zoom;
      draggingNode = {
        ...draggingNode,
        hasMoved: true,
        curX: Math.round(draggingNode.origX + dx),
        curY: Math.round(draggingNode.origY + dy)
      };
    } else if (draggingCluster && event.pointerId === draggingCluster.pointerId) {
      const rawDx = event.clientX - draggingCluster.startX;
      const rawDy = event.clientY - draggingCluster.startY;
      const dist = Math.hypot(rawDx, rawDy);
      if (!draggingCluster.hasMoved && dist < DRAG_THRESHOLD_PX) {
        return;
      }
      draggingCluster = {
        ...draggingCluster,
        hasMoved: true,
        dx: Math.round(rawDx / zoom),
        dy: Math.round(rawDy / zoom)
      };
    } else if (panning && event.pointerId === panning.pointerId) {
      viewX = panning.origX + (event.clientX - panning.startX);
      viewY = panning.origY + (event.clientY - panning.startY);
    }
  }

  function handlePointerUp(event: PointerEvent) {
    if (draggingNode && event.pointerId === draggingNode.pointerId) {
      const finished = draggingNode;
      draggingNode = null;
      if (finished.hasMoved) {
        suppressedClickId = finished.id;
        suppressClickUntil = performance.now() + 250;
        void onSavePositions({ [finished.id]: { x: finished.curX, y: finished.curY } });
      }
    }
    if (draggingCluster && event.pointerId === draggingCluster.pointerId) {
      const finished = draggingCluster;
      draggingCluster = null;
      if (finished.hasMoved) {
        const patch: Record<string, NodePoint> = {};
        for (const [nid, pt] of Object.entries(finished.origPositions)) {
          patch[nid] = {
            x: pt.x + finished.dx,
            y: pt.y + finished.dy
          };
        }
        void onSavePositions(patch);
      }
    }
    if (panning && event.pointerId === panning.pointerId) {
      panning = null;
      saveViewPrefs();
    }
  }

  function handleWheel(event: WheelEvent) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = Math.min(2.2, Math.max(0.25, Number((zoom * factor).toFixed(3))));
    if (nextZoom === zoom) return;

    if (viewportEl) {
      const rect = viewportEl.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const worldX = (px - viewX) / zoom;
      const worldY = (py - viewY) / zoom;
      viewX = Math.round(px - worldX * nextZoom);
      viewY = Math.round(py - worldY * nextZoom);
    }
    zoom = nextZoom;

    if (wheelSaveTimer) clearTimeout(wheelSaveTimer);
    wheelSaveTimer = setTimeout(() => {
      saveViewPrefs();
    }, 200);
  }

  async function handleNodeClick(id: string) {
    if (suppressedClickId === id && performance.now() < suppressClickUntil) {
      suppressedClickId = null;
      suppressClickUntil = 0;
      return;
    }
    suppressedClickId = null;
    suppressClickUntil = 0;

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
      <select
        id="graph-project"
        class="select"
        bind:value={projectFilter}
        onchange={() => saveViewPrefs()}
      >
        <option value="">All projects</option>
        {#each projects as p (p)}
          <option value={p}>{p}</option>
        {/each}
      </select>

      <button
        type="button"
        class={['chip', connectedOnly && 'active']}
        onclick={() => {
          connectedOnly = !connectedOnly;
          saveViewPrefs();
        }}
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
      {#if totalMovedCount > 0}
        <button
          type="button"
          class="btn btn-sm"
          title="Clear manually positioned cards and restore auto-layout"
          onclick={resetLayout}
        >
          Reset layout ({totalMovedCount})
        </button>
      {/if}
      <button type="button" class="btn btn-sm" title="Fit graph in view" onclick={fitView}>
        <Icons name="fit" size={12} />
        Fit view
      </button>
    </div>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={viewportEl}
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
        <!-- Subtle cluster frames for linked components -->
        {#each clusterBoxes as cluster (cluster.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g
            class={[
              'cluster-group',
              draggingCluster?.id === cluster.id && draggingCluster.hasMoved && 'dragging'
            ]}
            onpointerdown={(e) => handleClusterDown(e, cluster)}
          >
            <title>Drag frame to move cluster</title>
            <rect
              x={cluster.x}
              y={cluster.y}
              width={cluster.width}
              height={cluster.height}
              rx="12"
              class="cluster-box"
            />
            <text x={cluster.x + 12} y={cluster.y + 13} class="cluster-label">
              {cluster.label}
            </text>
          </g>
        {/each}

        <!-- Unlinked section divider and project labels -->
        {#if !connectedOnly && layout.unlinkedHeaderY !== null}
          <g class="unlinked-section">
            {#if clusterBoxes.length > 0}
              <line
                x1="0"
                y1={layout.unlinkedHeaderY - 12}
                x2="940"
                y2={layout.unlinkedHeaderY - 12}
                class="section-divider"
              />
            {/if}
            <text x="0" y={layout.unlinkedHeaderY + 8} class="section-label">
              Unlinked sessions
            </text>
            {#each layout.unlinkedGroups as group (group.project)}
              <text x={group.x} y={group.y + 12} class="unlinked-project-label">
                {group.project} ({group.nodeIds.length})
              </text>
            {/each}
          </g>
        {/if}

        <!-- Routed edges -->
        {#each visibleEdges as edge (edge.id)}
          {const routed = $derived(routedById.get(edge.id))}
          {#if routed}
            {const isFocusEdge = $derived(!focusNeighbors || edge.from === focusNodeId || edge.to === focusNodeId)}
            {const labelW = $derived(Math.max(36, routed.label.length * 6.2 + 12))}
            <g class={['edge-group', !isFocusEdge && 'dimmed']}>
              <path
                d={routed.path}
                fill="none"
                stroke={edgeColor(edge.kind)}
                stroke-width={isFocusEdge && focusNeighbors ? '2' : '1.6'}
                stroke-opacity={isFocusEdge ? '0.88' : '0.28'}
                stroke-dasharray={edge.source === 'eng-log' ? '5 3' : edge.kind === 'relates' ? '4 4' : undefined}
                marker-end="url(#arrow-end)"
              />
              <rect
                x={routed.labelX - labelW / 2}
                y={routed.labelY - 10}
                width={labelW}
                height="14"
                rx="4"
                class="edge-label-bg"
              />
              <text
                x={routed.labelX}
                y={routed.labelY}
                text-anchor="middle"
                class="edge-label"
              >
                {routed.label}
              </text>
            </g>
          {/if}
        {/each}

        <!-- Conversation cards -->
        {#each visibleNodes as node (node.id)}
          {const p = $derived(nodePos(node.id))}
          {const isSelected = $derived(node.id === selectedId)}
          {const isSource = $derived(node.id === connectSource)}
          {const isDragging = $derived(
            (draggingNode?.id === node.id && draggingNode.hasMoved) ||
              Boolean(draggingCluster?.hasMoved && draggingCluster.origPositions[node.id])
          )}
          {const isDimmed = $derived(Boolean(focusNeighbors && !focusNeighbors.has(node.id)))}
          <g
            class={[
              'graph-node',
              isSelected && 'selected',
              isSource && 'source',
              isDragging && 'dragging',
              isDimmed && 'dimmed'
            ]}
            transform="translate({p.x}, {p.y})"
            role="button"
            tabindex="0"
            aria-label="{node.title}, {node.status}, {node.project_name}"
            onpointerdown={(e) => handleNodeDown(e, node.id)}
            onpointerenter={() => (hoveredNodeId = node.id)}
            onpointerleave={() => {
              if (hoveredNodeId === node.id) hoveredNodeId = null;
            }}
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
            {#if node.priority === 'high'}
              <rect
                x="0"
                y="8"
                width="3"
                height={NODE_H - 16}
                rx="1.5"
                fill="var(--prio-high)"
              />
            {/if}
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
    flex-wrap: wrap;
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

  .cluster-group {
    cursor: grab;
  }

  .cluster-group.dragging {
    cursor: grabbing;
  }

  .cluster-box {
    fill: color-mix(in srgb, var(--surface) 45%, transparent);
    stroke: var(--border);
    stroke-width: 1;
    stroke-dasharray: 4 4;
    transition: stroke 120ms ease, fill 120ms ease;
  }

  .cluster-group:hover .cluster-box {
    fill: color-mix(in srgb, var(--surface) 65%, transparent);
    stroke: var(--border-strong);
  }

  .cluster-group.dragging .cluster-box {
    stroke: var(--accent);
    stroke-dasharray: none;
    transition: none;
  }

  .cluster-label {
    font-size: 10px;
    font-weight: 600;
    fill: var(--text-muted);
    letter-spacing: 0.02em;
    pointer-events: none;
  }

  .section-divider {
    stroke: var(--border);
    stroke-width: 1;
  }

  .section-label {
    font-size: 11px;
    font-weight: 600;
    fill: var(--text-secondary);
  }

  .unlinked-project-label {
    font-size: 10.5px;
    font-weight: 500;
    fill: var(--text-muted);
  }

  .edge-group {
    transition: opacity 140ms ease;
  }

  .edge-group.dimmed {
    opacity: 0.35;
  }

  .edge-label-bg {
    fill: var(--bg);
    fill-opacity: 0.88;
  }

  .graph-node {
    cursor: pointer;
    outline: none;
    transition: opacity 140ms ease;
  }

  .graph-node.dragging {
    cursor: grabbing;
  }

  .graph-node.dimmed {
    opacity: 0.38;
  }

  .node-rect {
    fill: var(--surface);
    stroke: var(--border-strong);
    stroke-width: 1;
    transition: stroke 120ms ease, fill 120ms ease;
  }

  .graph-node.dragging .node-rect {
    transition: none;
    stroke: var(--accent);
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
