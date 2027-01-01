import type { EdgeKind, GraphEdge, NodePoint } from './types';

export const NODE_W = 216;
export const NODE_H = 66;
export const COL_GAP = 96;
export const ROW_GAP = 32;
export const VIRTUAL_H = 18;
export const VIRTUAL_GAP = 18;
export const CLUSTER_GAP_X = 80;
export const CLUSTER_GAP_Y = 64;
export const CLUSTER_PAD = 18;
export const MAX_SHELF_W = 1280;
export const ISO_PER_ROW = 4;
export const ISO_GAP_X = 28;
export const ISO_GAP_Y = 22;

export interface LayoutNode {
  id: string;
  project_name: string;
  last_modified_ts: number;
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  label: string;
  source: GraphEdge['source'];
}

export interface ClusterBox {
  id: string;
  label: string;
  nodeIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  baseWidth: number;
  baseHeight: number;
}

export interface UnlinkedGroup {
  project: string;
  x: number;
  y: number;
  width: number;
  height: number;
  nodeIds: string[];
}

export interface GraphLayoutResult {
  positions: Record<string, NodePoint>;
  edgeWaypoints: Record<string, NodePoint[]>;
  reversedEdgeIds: Set<string>;
  clusters: ClusterBox[];
  unlinkedHeaderY: number | null;
  unlinkedGroups: UnlinkedGroup[];
}

export interface RoutedEdge {
  id: string;
  path: string;
  labelX: number;
  labelY: number;
  label: string;
}

type PortSide = 'left' | 'right' | 'top' | 'bottom';

interface InternalItem {
  id: string;
  isVirtual: boolean;
  layer: number;
  height: number;
  lastModifiedTs: number;
}

interface ComponentLayout {
  positions: Record<string, NodePoint>;
  edgeWaypoints: Record<string, NodePoint[]>;
  reversedEdgeIds: Set<string>;
  width: number;
  height: number;
}

/**
 * Computes a clean, deterministic Sugiyama-style layered layout per connected
 * component, packs component bounding boxes into a 2D shelf, and groups
 * unlinked cards by project below a divider.
 */
export function computeGraphLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[]
): GraphLayoutResult {
  const positions: Record<string, NodePoint> = {};
  const edgeWaypoints: Record<string, NodePoint[]> = {};
  const reversedEdgeIds = new Set<string>();
  const clusters: ClusterBox[] = [];
  const unlinkedGroups: UnlinkedGroup[] = [];

  if (nodes.length === 0) {
    return {
      positions,
      edgeWaypoints,
      reversedEdgeIds,
      clusters,
      unlinkedHeaderY: null,
      unlinkedGroups
    };
  }

  const nodeById = new Map<string, LayoutNode>();
  const undirAdj = new Map<string, Set<string>>();
  const hasSelfLoop = new Set<string>();

  for (const n of nodes) {
    nodeById.set(n.id, n);
    undirAdj.set(n.id, new Set());
  }

  const validEdges: LayoutEdge[] = [];
  for (const e of edges) {
    if (!nodeById.has(e.from) || !nodeById.has(e.to)) continue;
    validEdges.push(e);
    if (e.from === e.to) {
      hasSelfLoop.add(e.from);
    } else {
      undirAdj.get(e.from)!.add(e.to);
      undirAdj.get(e.to)!.add(e.from);
    }
  }

  // 1. Undirected connected component decomposition
  const visited = new Set<string>();
  const multiComponents: LayoutNode[][] = [];
  const isolated: LayoutNode[] = [];

  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const compIds: string[] = [];
    const stack = [n.id];
    visited.add(n.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      compIds.push(cur);
      for (const nb of undirAdj.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          stack.push(nb);
        }
      }
    }
    if (compIds.length >= 2 || (compIds.length === 1 && hasSelfLoop.has(compIds[0]))) {
      multiComponents.push(compIds.map((id) => nodeById.get(id)!));
    } else {
      isolated.push(nodeById.get(compIds[0])!);
    }
  }

  // Sort multi-node components: largest first, then most recent, then ID
  multiComponents.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    const maxA = Math.max(...a.map((n) => n.last_modified_ts));
    const maxB = Math.max(...b.map((n) => n.last_modified_ts));
    if (maxB !== maxA) return maxB - maxA;
    const minIdA = a.map((n) => n.id).sort()[0];
    const minIdB = b.map((n) => n.id).sort()[0];
    return minIdA.localeCompare(minIdB);
  });

  // 2. Lay out each multi-node component and shelf-pack their bounding boxes
  let shelfX = 0;
  let shelfY = 0;
  let rowHeight = 0;
  let maxConnectedY = 0;

  multiComponents.forEach((compNodes, compIdx) => {
    const compIdSet = new Set(compNodes.map((n) => n.id));
    const compEdges = validEdges.filter((e) => compIdSet.has(e.from) && compIdSet.has(e.to));
    const compLayout = layoutComponent(compNodes, compEdges);

    if (shelfX > 0 && shelfX + compLayout.width > MAX_SHELF_W) {
      shelfX = 0;
      shelfY += rowHeight + CLUSTER_GAP_Y;
      rowHeight = 0;
    }

    const offsetX = shelfX;
    const offsetY = shelfY;

    for (const [id, pt] of Object.entries(compLayout.positions)) {
      positions[id] = { x: Math.round(pt.x + offsetX), y: Math.round(pt.y + offsetY) };
    }
    for (const [edgeId, pts] of Object.entries(compLayout.edgeWaypoints)) {
      edgeWaypoints[edgeId] = pts.map((pt) => ({
        x: Math.round(pt.x + offsetX),
        y: Math.round(pt.y + offsetY)
      }));
    }
    for (const rid of compLayout.reversedEdgeIds) {
      reversedEdgeIds.add(rid);
    }

    const projectSet = new Set(compNodes.map((n) => n.project_name).filter(Boolean));
    const label =
      projectSet.size === 1 ? [...projectSet][0] : `${compNodes.length} linked`;

    clusters.push({
      id: `cluster-${compIdx}`,
      label,
      nodeIds: compNodes.map((n) => n.id),
      x: Math.round(offsetX - CLUSTER_PAD),
      y: Math.round(offsetY - CLUSTER_PAD),
      width: Math.round(compLayout.width + CLUSTER_PAD * 2),
      height: Math.round(compLayout.height + CLUSTER_PAD * 2),
      baseWidth: Math.round(compLayout.width + CLUSTER_PAD * 2),
      baseHeight: Math.round(compLayout.height + CLUSTER_PAD * 2)
    });

    shelfX += compLayout.width + CLUSTER_GAP_X;
    rowHeight = Math.max(rowHeight, compLayout.height);
    maxConnectedY = Math.max(maxConnectedY, offsetY + compLayout.height);
  });

  // 3. Lay out unlinked (isolated) cards grouped by project below a divider
  let unlinkedHeaderY: number | null = null;
  if (isolated.length > 0) {
    const hasConnected = multiComponents.length > 0;
    unlinkedHeaderY = hasConnected ? Math.round(maxConnectedY + 76) : 0;
    let curY = hasConnected ? unlinkedHeaderY + 34 : 28;

    const byProject = new Map<string, LayoutNode[]>();
    for (const n of isolated) {
      const proj = n.project_name || 'Other';
      const bucket = byProject.get(proj);
      if (bucket) bucket.push(n);
      else byProject.set(proj, [n]);
    }

    const sortedProjects = [...byProject.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [project, projNodes] of sortedProjects) {
      projNodes.sort((a, b) => b.last_modified_ts - a.last_modified_ts || a.id.localeCompare(b.id));
      const groupStartY = curY;
      const colsUsed = Math.min(ISO_PER_ROW, projNodes.length);
      const rowsUsed = Math.ceil(projNodes.length / ISO_PER_ROW);

      projNodes.forEach((n, idx) => {
        const col = idx % ISO_PER_ROW;
        const row = Math.floor(idx / ISO_PER_ROW);
        positions[n.id] = {
          x: col * (NODE_W + ISO_GAP_X),
          y: groupStartY + 22 + row * (NODE_H + ISO_GAP_Y)
        };
      });

      const groupW = colsUsed * NODE_W + Math.max(0, colsUsed - 1) * ISO_GAP_X;
      const groupH = 22 + rowsUsed * NODE_H + Math.max(0, rowsUsed - 1) * ISO_GAP_Y;
      unlinkedGroups.push({
        project,
        x: 0,
        y: groupStartY,
        width: groupW,
        height: groupH,
        nodeIds: projNodes.map((n) => n.id)
      });

      curY = groupStartY + groupH + 30;
    }
  }

  return {
    positions,
    edgeWaypoints,
    reversedEdgeIds,
    clusters,
    unlinkedHeaderY,
    unlinkedGroups
  };
}

function layoutComponent(
  compNodes: readonly LayoutNode[],
  compEdges: readonly LayoutEdge[]
): ComponentLayout {
  const nodeMap = new Map(compNodes.map((n) => [n.id, n]));
  const nonSelfEdges = compEdges.filter((e) => e.from !== e.to);

  // Deduplicate directed pairs for DAG construction while tracking original edge IDs
  const origOut = new Map<string, LayoutEdge[]>();
  const origIndeg = new Map<string, number>();
  for (const n of compNodes) {
    origOut.set(n.id, []);
    origIndeg.set(n.id, 0);
  }
  for (const e of nonSelfEdges) {
    origOut.get(e.from)!.push(e);
    origIndeg.set(e.to, (origIndeg.get(e.to) ?? 0) + 1);
  }

  // 1. Cycle breaking via DFS back-edge reversal
  const reversedEdgeIds = new Set<string>();
  const visitState = new Map<string, 0 | 1 | 2>();
  for (const n of compNodes) visitState.set(n.id, 0);

  // Seed from zero-indegree nodes first, oldest first so chronological roots sit left
  const orderedSeed = [...compNodes].sort((a, b) => {
    const da = origIndeg.get(a.id) ?? 0;
    const db = origIndeg.get(b.id) ?? 0;
    if ((da === 0) !== (db === 0)) return da === 0 ? -1 : 1;
    if (a.last_modified_ts !== b.last_modified_ts) return a.last_modified_ts - b.last_modified_ts;
    return a.id.localeCompare(b.id);
  });

  function dfs(u: string) {
    visitState.set(u, 1);
    const outEdges = [...(origOut.get(u) ?? [])].sort((a, b) => a.to.localeCompare(b.to));
    for (const e of outEdges) {
      const st = visitState.get(e.to);
      if (st === 1) {
        reversedEdgeIds.add(e.id);
      } else if (st === 0) {
        dfs(e.to);
      }
    }
    visitState.set(u, 2);
  }

  for (const n of orderedSeed) {
    if (visitState.get(n.id) === 0) dfs(n.id);
  }

  // Build cycle-free DAG edges (deduplicated by oriented pair)
  interface DagEdge {
    origEdgeId: string;
    u: string;
    v: string;
    reversed: boolean;
  }
  const dagEdges: DagEdge[] = [];
  const dagOut = new Map<string, string[]>();
  const dagIn = new Map<string, string[]>();
  const dagIndeg = new Map<string, number>();
  for (const n of compNodes) {
    dagOut.set(n.id, []);
    dagIn.set(n.id, []);
    dagIndeg.set(n.id, 0);
  }

  for (const e of nonSelfEdges) {
    const isRev = reversedEdgeIds.has(e.id);
    const u = isRev ? e.to : e.from;
    const v = isRev ? e.from : e.to;
    dagEdges.push({ origEdgeId: e.id, u, v, reversed: isRev });
    if (!dagOut.get(u)!.includes(v)) {
      dagOut.get(u)!.push(v);
      dagIn.get(v)!.push(u);
      dagIndeg.set(v, (dagIndeg.get(v) ?? 0) + 1);
    }
  }

  // 2. Topological longest-path layer assignment
  const layer = new Map<string, number>();
  const q: string[] = [];
  for (const n of compNodes) {
    if ((dagIndeg.get(n.id) ?? 0) === 0) {
      layer.set(n.id, 0);
      q.push(n.id);
    }
  }
  const remIndeg = new Map(dagIndeg);
  let qi = 0;
  while (qi < q.length) {
    const u = q[qi++];
    const lu = layer.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      layer.set(v, Math.max(layer.get(v) ?? 0, lu + 1));
      const rem = (remIndeg.get(v) ?? 1) - 1;
      remIndeg.set(v, rem);
      if (rem === 0) q.push(v);
    }
  }
  for (const n of compNodes) {
    if (!layer.has(n.id)) layer.set(n.id, 0);
  }

  // Source tightening: pull zero-indegree nodes closer to their earliest child
  for (const n of compNodes) {
    if ((dagIn.get(n.id)?.length ?? 0) === 0 && (dagOut.get(n.id)?.length ?? 0) > 0) {
      const minChildLayer = Math.min(...dagOut.get(n.id)!.map((v) => layer.get(v) ?? 0));
      if (minChildLayer > 1) {
        layer.set(n.id, minChildLayer - 1);
      }
    }
  }

  // Normalize layers to start at 0
  const minL = Math.min(...compNodes.map((n) => layer.get(n.id) ?? 0));
  let maxL = 0;
  for (const n of compNodes) {
    const norm = (layer.get(n.id) ?? 0) - minL;
    layer.set(n.id, norm);
    if (norm > maxL) maxL = norm;
  }

  // 3. Insert virtual dummy nodes for edges spanning > 1 layer
  const items = new Map<string, InternalItem>();
  const layerBuckets: InternalItem[][] = Array.from({ length: maxL + 1 }, () => []);

  for (const n of compNodes) {
    const l = layer.get(n.id) ?? 0;
    const item: InternalItem = {
      id: n.id,
      isVirtual: false,
      layer: l,
      height: NODE_H,
      lastModifiedTs: n.last_modified_ts
    };
    items.set(item.id, item);
    layerBuckets[l].push(item);
  }

  // Adjacency between consecutive layers (for crossing minimization & Y alignment)
  const nextLayerNeighbors = new Map<string, string[]>();
  const prevLayerNeighbors = new Map<string, string[]>();
  const ensureNb = (id: string) => {
    if (!nextLayerNeighbors.has(id)) nextLayerNeighbors.set(id, []);
    if (!prevLayerNeighbors.has(id)) prevLayerNeighbors.set(id, []);
  };
  for (const n of compNodes) ensureNb(n.id);

  // Track virtual chains per original edge ID
  const virtualChains = new Map<string, { chainIds: string[]; reversed: boolean }>();

  for (const de of dagEdges) {
    const lu = layer.get(de.u) ?? 0;
    const lv = layer.get(de.v) ?? 0;
    if (lv - lu <= 1) {
      nextLayerNeighbors.get(de.u)!.push(de.v);
      prevLayerNeighbors.get(de.v)!.push(de.u);
      continue;
    }
    const chainIds: string[] = [];
    let prevId = de.u;
    for (let l = lu + 1; l < lv; l++) {
      const vid = `__v:${de.origEdgeId}:${l}`;
      const vItem: InternalItem = {
        id: vid,
        isVirtual: true,
        layer: l,
        height: VIRTUAL_H,
        lastModifiedTs: nodeMap.get(de.u)?.last_modified_ts ?? 0
      };
      items.set(vid, vItem);
      ensureNb(vid);
      layerBuckets[l].push(vItem);
      nextLayerNeighbors.get(prevId)!.push(vid);
      prevLayerNeighbors.get(vid)!.push(prevId);
      chainIds.push(vid);
      prevId = vid;
    }
    nextLayerNeighbors.get(prevId)!.push(de.v);
    prevLayerNeighbors.get(de.v)!.push(prevId);
    virtualChains.set(de.origEdgeId, { chainIds, reversed: de.reversed });
  }

  // Initial ordering per layer: real nodes by recency descending, virtuals after
  for (const bucket of layerBuckets) {
    bucket.sort((a, b) => {
      if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
      if (b.lastModifiedTs !== a.lastModifiedTs) return b.lastModifiedTs - a.lastModifiedTs;
      return a.id.localeCompare(b.id);
    });
  }

  // 4. Crossing minimization: 6 alternating barycenter + adjacent-swap sweeps
  let bestOrder = layerBuckets.map((b) => [...b]);
  let bestCrossings = countTotalCrossings(bestOrder, nextLayerNeighbors);

  const working = layerBuckets.map((b) => [...b]);
  for (let pass = 0; pass < 6; pass++) {
    if (pass % 2 === 0) {
      for (let l = 1; l <= maxL; l++) {
        barycenterSortLayer(working[l], working[l - 1], prevLayerNeighbors);
        transposeLayer(working[l], working[l - 1], prevLayerNeighbors);
      }
    } else {
      for (let l = maxL - 1; l >= 0; l--) {
        barycenterSortLayer(working[l], working[l + 1], nextLayerNeighbors);
        transposeLayer(working[l], working[l + 1], nextLayerNeighbors);
      }
    }
    const c = countTotalCrossings(working, nextLayerNeighbors);
    if (c < bestCrossings) {
      bestCrossings = c;
      bestOrder = working.map((b) => [...b]);
    }
  }

  // 5. Coordinate assignment: centered columns + neighbor-median Y alignment
  const itemY = new Map<string, number>();
  const columnHeights = bestOrder.map((bucket) => totalBucketHeight(bucket));
  const maxColHeight = Math.max(0, ...columnHeights);

  bestOrder.forEach((bucket, l) => {
    let y = (maxColHeight - columnHeights[l]) / 2;
    for (let i = 0; i < bucket.length; i++) {
      const item = bucket[i];
      itemY.set(item.id, y);
      const next = bucket[i + 1];
      if (next) {
        y += item.height + gapBetween(item, next);
      }
    }
  });

  // 2 passes of neighbor Y alignment + strict overlap resolution
  for (let iter = 0; iter < 2; iter++) {
    for (let l = 1; l <= maxL; l++) {
      alignLayerY(bestOrder[l], prevLayerNeighbors, itemY);
    }
    for (let l = maxL - 1; l >= 0; l--) {
      alignLayerY(bestOrder[l], nextLayerNeighbors, itemY);
    }
  }

  // Compute component bounds and normalize so minX = 0, minY = 0
  let minY = Infinity;
  let maxY = -Infinity;
  for (const bucket of bestOrder) {
    for (const item of bucket) {
      const y = itemY.get(item.id) ?? 0;
      if (y < minY) minY = y;
      if (y + item.height > maxY) maxY = y + item.height;
    }
  }
  if (!Number.isFinite(minY)) minY = 0;
  if (!Number.isFinite(maxY)) maxY = NODE_H;

  const positions: Record<string, NodePoint> = {};
  for (const n of compNodes) {
    const l = layer.get(n.id) ?? 0;
    positions[n.id] = {
      x: l * (NODE_W + COL_GAP),
      y: (itemY.get(n.id) ?? 0) - minY
    };
  }

  const edgeWaypoints: Record<string, NodePoint[]> = {};
  for (const [edgeId, info] of virtualChains.entries()) {
    const pts = info.chainIds.map((vid) => {
      const vItem = items.get(vid)!;
      return {
        x: vItem.layer * (NODE_W + COL_GAP) + NODE_W / 2,
        y: (itemY.get(vid) ?? 0) - minY + VIRTUAL_H / 2
      };
    });
    edgeWaypoints[edgeId] = info.reversed ? pts.reverse() : pts;
  }

  const width = maxL * (NODE_W + COL_GAP) + NODE_W;
  const height = Math.max(NODE_H, maxY - minY);

  return { positions, edgeWaypoints, reversedEdgeIds, width, height };
}

function gapBetween(a: InternalItem, b: InternalItem): number {
  return a.isVirtual || b.isVirtual ? VIRTUAL_GAP : ROW_GAP;
}

function totalBucketHeight(bucket: readonly InternalItem[]): number {
  if (bucket.length === 0) return 0;
  let h = 0;
  for (let i = 0; i < bucket.length; i++) {
    h += bucket[i].height;
    if (i + 1 < bucket.length) h += gapBetween(bucket[i], bucket[i + 1]);
  }
  return h;
}

function barycenterSortLayer(
  layerItems: InternalItem[],
  refLayer: readonly InternalItem[],
  nbMap: Map<string, string[]>
) {
  const refIndex = new Map<string, number>();
  refLayer.forEach((item, idx) => refIndex.set(item.id, idx));

  const curIndex = new Map<string, number>();
  layerItems.forEach((item, idx) => curIndex.set(item.id, idx));

  const scores = new Map<string, number>();
  for (const item of layerItems) {
    const nbs = (nbMap.get(item.id) ?? []).filter((id) => refIndex.has(id));
    if (nbs.length > 0) {
      const avg = nbs.reduce((s, id) => s + refIndex.get(id)!, 0) / nbs.length;
      scores.set(item.id, avg);
    } else {
      scores.set(item.id, curIndex.get(item.id)!);
    }
  }

  layerItems.sort((a, b) => {
    const sa = scores.get(a.id)!;
    const sb = scores.get(b.id)!;
    if (sa !== sb) return sa - sb;
    return curIndex.get(a.id)! - curIndex.get(b.id)!;
  });
}

function transposeLayer(
  layerItems: InternalItem[],
  refLayer: readonly InternalItem[],
  nbMap: Map<string, string[]>
) {
  if (layerItems.length < 2) return;
  const refIndex = new Map<string, number>();
  refLayer.forEach((item, idx) => refIndex.set(item.id, idx));

  let improved = true;
  let guard = 0;
  while (improved && guard < 12) {
    improved = false;
    guard++;
    for (let i = 0; i < layerItems.length - 1; i++) {
      const a = layerItems[i];
      const b = layerItems[i + 1];
      const cur = pairCrossings(a.id, b.id, refIndex, nbMap);
      const swapped = pairCrossings(b.id, a.id, refIndex, nbMap);
      if (swapped < cur) {
        layerItems[i] = b;
        layerItems[i + 1] = a;
        improved = true;
      }
    }
  }
}

function pairCrossings(
  upperId: string,
  lowerId: string,
  refIndex: Map<string, number>,
  nbMap: Map<string, string[]>
): number {
  const upperNbs = (nbMap.get(upperId) ?? []).map((id) => refIndex.get(id)).filter((x): x is number => x !== undefined);
  const lowerNbs = (nbMap.get(lowerId) ?? []).map((id) => refIndex.get(id)).filter((x): x is number => x !== undefined);
  let count = 0;
  for (const u of upperNbs) {
    for (const l of lowerNbs) {
      if (u > l) count++;
    }
  }
  return count;
}

function countTotalCrossings(
  layers: readonly (readonly InternalItem[])[],
  nextMap: Map<string, string[]>
): number {
  let total = 0;
  for (let l = 0; l < layers.length - 1; l++) {
    const left = layers[l];
    const right = layers[l + 1];
    const rightIdx = new Map<string, number>();
    right.forEach((item, idx) => rightIdx.set(item.id, idx));

    const segments: Array<[number, number]> = [];
    left.forEach((item, li) => {
      for (const nb of nextMap.get(item.id) ?? []) {
        const ri = rightIdx.get(nb);
        if (ri !== undefined) segments.push([li, ri]);
      }
    });

    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const [a1, b1] = segments[i];
        const [a2, b2] = segments[j];
        if ((a1 < a2 && b1 > b2) || (a1 > a2 && b1 < b2)) {
          total++;
        }
      }
    }
  }
  return total;
}

function alignLayerY(
  bucket: readonly InternalItem[],
  nbMap: Map<string, string[]>,
  itemY: Map<string, number>
) {
  if (bucket.length === 0) return;

  // Target Y = average neighbor center - half own height
  for (const item of bucket) {
    const nbs = nbMap.get(item.id) ?? [];
    if (nbs.length === 0) continue;
    let sumCenter = 0;
    let count = 0;
    for (const nb of nbs) {
      const ny = itemY.get(nb);
      if (ny !== undefined) {
        const nbH = nb.startsWith('__v:') ? VIRTUAL_H : NODE_H;
        sumCenter += ny + nbH / 2;
        count++;
      }
    }
    if (count > 0) {
      const target = sumCenter / count - item.height / 2;
      const cur = itemY.get(item.id) ?? target;
      itemY.set(item.id, cur * 0.35 + target * 0.65);
    }
  }

  // Enforce non-overlapping order top-to-bottom
  for (let i = 1; i < bucket.length; i++) {
    const prev = bucket[i - 1];
    const cur = bucket[i];
    const minAllowed = (itemY.get(prev.id) ?? 0) + prev.height + gapBetween(prev, cur);
    if ((itemY.get(cur.id) ?? 0) < minAllowed) {
      itemY.set(cur.id, minAllowed);
    }
  }
}

/**
 * Routes edges between effective node positions with direction-aware ports,
 * per-side port fanning, waypoint curves for multi-layer auto-laid-out edges,
 * and perpendicular offsets for parallel/bidirectional edges.
 */
export function routeEdges(
  edges: readonly LayoutEdge[],
  positions: Record<string, NodePoint>,
  layout: GraphLayoutResult
): RoutedEdge[] {
  // Group edges by unordered node pair for parallel/bidirectional separation
  const pairGroups = new Map<string, LayoutEdge[]>();
  for (const e of edges) {
    const key = e.from < e.to ? `${e.from}::${e.to}` : `${e.to}::${e.from}`;
    const list = pairGroups.get(key);
    if (list) list.push(e);
    else pairGroups.set(key, [e]);
  }

  const pairOffsetById = new Map<string, number>();
  for (const group of pairGroups.values()) {
    group.forEach((e, idx) => {
      const offset = (idx - (group.length - 1) / 2) * 28;
      pairOffsetById.set(e.id, offset);
    });
  }

  interface EdgeSides {
    edge: LayoutEdge;
    outSide: PortSide;
    inSide: PortSide;
  }

  const sidesList: EdgeSides[] = [];
  const portAttachments = new Map<string, Array<{ edgeId: string; sortKey: number }>>();

  const addAttach = (nodeId: string, side: PortSide, edgeId: string, sortKey: number) => {
    const k = `${nodeId}:${side}`;
    const arr = portAttachments.get(k);
    if (arr) arr.push({ edgeId, sortKey });
    else portAttachments.set(k, [{ edgeId, sortKey }]);
  };

  for (const e of edges) {
    const a = positions[e.from];
    const b = positions[e.to];
    if (!a || !b) continue;

    let outSide: PortSide;
    let inSide: PortSide;

    if (e.from === e.to) {
      outSide = 'right';
      inSide = 'top';
    } else if (b.x >= a.x + NODE_W - 12) {
      outSide = 'right';
      inSide = 'left';
    } else if (a.x >= b.x + NODE_W - 12) {
      outSide = 'left';
      inSide = 'right';
    } else if (b.y + NODE_H / 2 >= a.y + NODE_H / 2) {
      outSide = 'bottom';
      inSide = 'top';
    } else {
      outSide = 'top';
      inSide = 'bottom';
    }

    sidesList.push({ edge: e, outSide, inSide });

    const outSort = outSide === 'left' || outSide === 'right' ? b.y + NODE_H / 2 : b.x + NODE_W / 2;
    const inSort = inSide === 'left' || inSide === 'right' ? a.y + NODE_H / 2 : a.x + NODE_W / 2;
    addAttach(e.from, outSide, e.id, outSort);
    addAttach(e.to, inSide, e.id, inSort);
  }

  // Compute per-port fanned offsets
  const outPortOffset = new Map<string, number>();
  const inPortOffset = new Map<string, number>();

  for (const [key, list] of portAttachments.entries()) {
    list.sort((x, y) => x.sortKey - y.sortKey || x.edgeId.localeCompare(y.edgeId));
    const side = key.split(':')[1] as PortSide;
    const maxSpan = side === 'left' || side === 'right' ? 32 : 88;
    const step = list.length > 1 ? Math.min(14, maxSpan / (list.length - 1)) : 0;
    list.forEach((item, idx) => {
      const off = (idx - (list.length - 1) / 2) * step;
      // An edge could attach to the same node on two different sides for self-loop;
      // key by edgeId + side role via maps below.
      const targetEdge = sidesList.find((s) => s.edge.id === item.edgeId);
      if (targetEdge) {
        if (`${targetEdge.edge.from}:${targetEdge.outSide}` === key) {
          outPortOffset.set(item.edgeId, off);
        }
        if (`${targetEdge.edge.to}:${targetEdge.inSide}` === key) {
          inPortOffset.set(item.edgeId, off);
        }
      }
    });
  }

  return sidesList.map(({ edge, outSide, inSide }) => {
    const a = positions[edge.from];
    const b = positions[edge.to];
    const p1 = portPoint(a, outSide, outPortOffset.get(edge.id) ?? 0);
    const p2 = portPoint(b, inSide, inPortOffset.get(edge.id) ?? 0);
    const pairOff = pairOffsetById.get(edge.id) ?? 0;

    if (edge.from === edge.to) {
      const path = `M ${p1.x} ${p1.y} C ${p1.x + 42} ${p1.y}, ${p2.x + 32} ${p2.y - 42}, ${p2.x} ${p2.y}`;
      return {
        id: edge.id,
        path,
        labelX: Math.round(p1.x + 28),
        labelY: Math.round(p2.y - 24),
        label: edge.label || edge.kind
      };
    }

    const waypoints = layout.edgeWaypoints[edge.id];
    const layA = layout.positions[edge.from];
    const layB = layout.positions[edge.to];
    const uniformDx = layA ? a.x - layA.x : 0;
    const uniformDy = layA ? a.y - layA.y : 0;
    const isUniformShift =
      Boolean(layA && layB) &&
      b.x - layB.x === uniformDx &&
      b.y - layB.y === uniformDy;

    if (waypoints && waypoints.length > 0 && isUniformShift) {
      const shifted = waypoints.map((w) => ({
        x: w.x + uniformDx,
        y: w.y + uniformDy + pairOff
      }));
      const pts = [p1, ...shifted, p2];
      const path = buildSmoothWaypointPath(pts);
      const midPt = shifted[Math.floor(shifted.length / 2)];
      return {
        id: edge.id,
        path,
        labelX: Math.round(midPt.x),
        labelY: Math.round(midPt.y - 8),
        label: edge.label || edge.kind
      };
    }

    const { path, labelX, labelY } = buildCubicEdge(p1, outSide, p2, inSide, pairOff);
    return {
      id: edge.id,
      path,
      labelX: Math.round(labelX),
      labelY: Math.round(labelY - 7),
      label: edge.label || edge.kind
    };
  });
}

function portPoint(pos: NodePoint, side: PortSide, fanOffset: number): NodePoint {
  switch (side) {
    case 'right':
      return { x: pos.x + NODE_W, y: pos.y + NODE_H / 2 + fanOffset };
    case 'left':
      return { x: pos.x, y: pos.y + NODE_H / 2 + fanOffset };
    case 'bottom':
      return { x: pos.x + NODE_W / 2 + fanOffset, y: pos.y + NODE_H };
    case 'top':
      return { x: pos.x + NODE_W / 2 + fanOffset, y: pos.y };
  }
}

function tangentDir(side: PortSide): NodePoint {
  switch (side) {
    case 'right': return { x: 1, y: 0 };
    case 'left': return { x: -1, y: 0 };
    case 'bottom': return { x: 0, y: 1 };
    case 'top': return { x: 0, y: -1 };
  }
}

function buildCubicEdge(
  p1: NodePoint,
  outSide: PortSide,
  p2: NodePoint,
  inSide: PortSide,
  pairOffset: number
): { path: string; labelX: number; labelY: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy) || 1;
  const d1 = tangentDir(outSide);
  const d2 = tangentDir(inSide);
  const handle = Math.max(44, Math.min(180, dist * 0.45));

  // Perpendicular unit vector for separating parallel / bidirectional edges
  const nx = -dy / dist;
  const ny = dx / dist;

  const c1x = p1.x + d1.x * handle + nx * pairOffset;
  const c1y = p1.y + d1.y * handle + ny * pairOffset;
  const c2x = p2.x + d2.x * handle + nx * pairOffset;
  const c2y = p2.y + d2.y * handle + ny * pairOffset;

  // Exact cubic Bezier point at t = 0.5
  const labelX = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const labelY = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;

  const path = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  return { path, labelX, labelY };
}

function buildSmoothWaypointPath(pts: readonly NodePoint[]): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = Math.abs(b.x - a.x) * 0.48;
    const dir = b.x >= a.x ? 1 : -1;
    const c1x = a.x + dir * dx;
    const c1y = a.y;
    const c2x = b.x - dir * dx;
    const c2y = b.y;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }
  return d;
}

export function computeBounds(
  nodeIds: readonly string[],
  positions: Record<string, NodePoint>
): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of nodeIds) {
    const p = positions[id];
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x + NODE_W > maxX) maxX = p.x + NODE_W;
    if (p.y + NODE_H > maxY) maxY = p.y + NODE_H;
  }
  if (!Number.isFinite(minX)) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY
  };
}

/**
 * Updates cluster bounding boxes for effective positions and omits any box that
 * has been stretched > 400px beyond its auto-layout size by a manual drag.
 */
export function computeClusterBoxes(
  clusters: readonly ClusterBox[],
  positions: Record<string, NodePoint>
): ClusterBox[] {
  const out: ClusterBox[] = [];
  for (const cl of clusters) {
    const b = computeBounds(cl.nodeIds, positions);
    if (!b) continue;
    const w = Math.round(b.width + CLUSTER_PAD * 2);
    const h = Math.round(b.height + CLUSTER_PAD * 2);
    if (w > cl.baseWidth + 400 || h > cl.baseHeight + 400) continue;
    out.push({
      ...cl,
      x: Math.round(b.minX - CLUSTER_PAD),
      y: Math.round(b.minY - CLUSTER_PAD),
      width: w,
      height: h
    });
  }
  return out;
}
