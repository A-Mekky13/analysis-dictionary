import type { LineageSnapshot } from './model-types';

export const lineageNodeId = (tableId: string, measureId: string) => `${tableId}\u001f${measureId}`;

/** Edges run from a dependency to the measure which uses it. */
export function lineageNeighborhood(data: LineageSnapshot, root: string, up: number, down: number, limit = 61) {
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const parents = new Map<string, Set<string>>(), children = new Map<string, Set<string>>();
  for (const edge of data.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    if (!parents.has(edge.target)) parents.set(edge.target, new Set());
    if (!children.has(edge.source)) children.set(edge.source, new Set());
    parents.get(edge.target)!.add(edge.source);
    children.get(edge.source)!.add(edge.target);
  }
  const levels = new Map<string, number>();
  if (!byId.has(root)) return { nodes: [], edges: [], omitted: 0 };
  levels.set(root, 0);
  const walk = (adjacency: Map<string, Set<string>>, depth: number, sign: number) => {
    let frontier = [root];
    const visited = new Set(frontier);
    for (let generation = 1; generation <= Math.min(3, Math.max(0, depth)); generation++) {
      const next: string[] = [];
      for (const id of frontier) for (const neighbor of adjacency.get(id) ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        next.push(neighbor);
        if (!levels.has(neighbor)) levels.set(neighbor, generation * sign);
      }
      frontier = next;
    }
  };
  walk(parents, up, -1);
  walk(children, down, 1);
  const ids = [...levels.keys()].sort((a, b) => Math.abs(levels.get(a)!) - Math.abs(levels.get(b)!) || byId.get(a)!.name.localeCompare(byId.get(b)!.name) || a.localeCompare(b));
  const visible = new Set(ids.slice(0, Math.max(1, limit)));
  const seenEdges = new Set<string>();
  return {
    nodes: [...visible].map(id => ({ ...byId.get(id)!, level: levels.get(id)! })),
    edges: data.edges.filter(edge => {
      const key = JSON.stringify([edge.source, edge.target]);
      if (!visible.has(edge.source) || !visible.has(edge.target) || seenEdges.has(key)) return false;
      seenEdges.add(key); return true;
    }),
    omitted: ids.length - visible.size,
  };
}

/** Filter before traversal: hidden nodes must never become shortcuts. */
export function visibleLineage(data: LineageSnapshot, showHidden: boolean): LineageSnapshot {
  if (showHidden) return data;
  const nodes = data.nodes.filter(node => !node.hidden);
  const ids = new Set(nodes.map(node => node.id));
  return {...data, nodes, edges: data.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target))};
}