import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NODE_H,
  NODE_W,
  computeGraphLayout,
  routeEdges,
  type LayoutEdge,
  type LayoutNode
} from './graphLayout.ts';

function node(id: string, project = 'proj-a', ts = 1000): LayoutNode {
  return { id, project_name: project, last_modified_ts: ts };
}

function edge(
  id: string,
  from: string,
  to: string,
  kind: LayoutEdge['kind'] = 'handoff',
  label = ''
): LayoutEdge {
  return { id, from, to, kind, label, source: 'manual' };
}

function assertNoNodeOverlaps(
  nodes: readonly LayoutNode[],
  positions: Record<string, { x: number; y: number }>
) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = positions[nodes[i].id];
      const b = positions[nodes[j].id];
      assert.ok(a && b, `Missing position for ${nodes[i].id} or ${nodes[j].id}`);
      const overlapX = a.x < b.x + NODE_W && a.x + NODE_W > b.x;
      const overlapY = a.y < b.y + NODE_H && a.y + NODE_H > b.y;
      assert.equal(
        overlapX && overlapY,
        false,
        `Nodes ${nodes[i].id} and ${nodes[j].id} overlap: (${a.x},${a.y}) vs (${b.x},${b.y})`
      );
    }
  }
}

test('separates multi-component, cyclic, diamond, and unlinked nodes with zero overlaps', () => {
  const nodes = [
    node('a1', 'alpha', 500),
    node('a2', 'alpha', 400),
    node('a3', 'alpha', 300),
    node('a4', 'alpha', 200),
    node('b1', 'beta', 600),
    node('b2', 'beta', 550),
    node('c1', 'alpha', 100),
    node('c2', 'gamma', 90),
    node('c3', 'gamma', 80)
  ];
  const edges = [
    edge('e1', 'a1', 'a2'),
    edge('e2', 'a1', 'a3'),
    edge('e3', 'a2', 'a4'),
    edge('e4', 'a3', 'a4'),
    edge('e5', 'b1', 'b2'),
    edge('e6', 'b2', 'b1', 'relates')
  ];

  const layout = computeGraphLayout(nodes, edges);
  assertNoNodeOverlaps(nodes, layout.positions);
  assert.equal(layout.clusters.length, 2);
  assert.ok(layout.unlinkedHeaderY !== null);
  assert.equal(layout.unlinkedGroups.length, 2);
  assert.equal(layout.unlinkedGroups[0].project, 'alpha');
  assert.equal(layout.unlinkedGroups[1].project, 'gamma');
});

test('barycenter crossing minimization untangles 2x2 crossing graph to 0 crossings', () => {
  // Initial recency order in layer 0: l0_top (ts 200), l0_bot (ts 100)
  // Initial recency order in layer 1: r1_top (ts 200), r1_bot (ts 100)
  // Edges cross if un-reordered: l0_top -> r1_bot, l0_bot -> r1_top
  const nodes = [
    node('l0_top', 'proj', 200),
    node('l0_bot', 'proj', 100),
    node('r1_top', 'proj', 200),
    node('r1_bot', 'proj', 100)
  ];
  const edges = [
    edge('e1', 'l0_top', 'r1_bot'),
    edge('e2', 'l0_bot', 'r1_top')
  ];

  const layout = computeGraphLayout(nodes, edges);
  assertNoNodeOverlaps(nodes, layout.positions);

  const l0TopY = layout.positions['l0_top'].y;
  const l0BotY = layout.positions['l0_bot'].y;
  const r1TopY = layout.positions['r1_top'].y;
  const r1BotY = layout.positions['r1_bot'].y;

  // Same relative vertical order for connected pairs => 0 crossings
  assert.equal(Math.sign(l0TopY - l0BotY), Math.sign(r1BotY - r1TopY));
});

test('2-node and 3-node cycles place nodes in distinct columns (not stacked at x=0)', () => {
  const nodes2 = [node('n1', 'p', 100), node('n2', 'p', 200)];
  const edges2 = [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n1')];
  const lay2 = computeGraphLayout(nodes2, edges2);
  assert.notEqual(lay2.positions['n1'].x, lay2.positions['n2'].x);

  const nodes3 = [node('c1', 'p', 100), node('c2', 'p', 200), node('c3', 'p', 300)];
  const edges3 = [edge('e1', 'c1', 'c2'), edge('e2', 'c2', 'c3'), edge('e3', 'c3', 'c1')];
  const lay3 = computeGraphLayout(nodes3, edges3);
  const xs = new Set([lay3.positions['c1'].x, lay3.positions['c2'].x, lay3.positions['c3'].x]);
  assert.equal(xs.size, 3);
});

test('long edge A -> C with B in layer 1 gets waypoints that do not intersect B', () => {
  const nodes = [node('A', 'p', 100), node('B', 'p', 200), node('C', 'p', 300)];
  const edges = [
    edge('ab', 'A', 'B'),
    edge('bc', 'B', 'C'),
    edge('ac', 'A', 'C')
  ];

  const layout = computeGraphLayout(nodes, edges);
  assertNoNodeOverlaps(nodes, layout.positions);
  const wps = layout.edgeWaypoints['ac'];
  assert.ok(wps && wps.length === 1, 'Expected 1 virtual waypoint for 2-layer span');

  const bPos = layout.positions['B'];
  const wp = wps[0];
  const insideB =
    wp.x >= bPos.x &&
    wp.x <= bPos.x + NODE_W &&
    wp.y >= bPos.y &&
    wp.y <= bPos.y + NODE_H;
  assert.equal(insideB, false, 'Waypoint should not intersect node B bounding box');
});

test('parallel/bidirectional edges produce distinct paths and distinct label midpoints', () => {
  const nodes = [node('A', 'p', 100), node('B', 'p', 200)];
  const edges = [
    edge('ab', 'A', 'B', 'handoff', 'forward'),
    edge('ba', 'B', 'A', 'relates', 'back')
  ];

  const layout = computeGraphLayout(nodes, edges);
  const routed = routeEdges(edges, layout.positions, layout);
  assert.equal(routed.length, 2);
  assert.notEqual(routed[0].path, routed[1].path);
  assert.ok(
    Math.abs(routed[0].labelY - routed[1].labelY) >= 10,
    `Expected distinct label Y positions, got ${routed[0].labelY} and ${routed[1].labelY}`
  );
});

test('translating an entire cluster preserves shifted multi-layer waypoints', () => {
  const nodes = [node('A', 'p', 100), node('B', 'p', 200), node('C', 'p', 300)];
  const edges = [
    edge('ab', 'A', 'B'),
    edge('bc', 'B', 'C'),
    edge('ac', 'A', 'C', 'relates', 'skip')
  ];

  const layout = computeGraphLayout(nodes, edges);
  const dx = 200;
  const dy = 120;
  const shiftedPositions = {
    A: { x: layout.positions['A'].x + dx, y: layout.positions['A'].y + dy },
    B: { x: layout.positions['B'].x + dx, y: layout.positions['B'].y + dy },
    C: { x: layout.positions['C'].x + dx, y: layout.positions['C'].y + dy }
  };

  const routed = routeEdges(edges, shiftedPositions, layout);
  const ac = routed.find((r) => r.id === 'ac');
  assert.ok(ac, 'Expected routed edge ac');
  // Smooth waypoint path has 2 cubic segments (one into waypoint, one out)
  const curveCount = (ac.path.match(/ C /g) ?? []).length;
  assert.equal(curveCount, 2, 'Expected 2-segment waypoint curve for uniformly shifted cluster');

  const origWp = layout.edgeWaypoints['ac'][0];
  assert.equal(ac.labelX, Math.round(origWp.x + dx));
  assert.equal(ac.labelY, Math.round(origWp.y + dy - 8));
});
