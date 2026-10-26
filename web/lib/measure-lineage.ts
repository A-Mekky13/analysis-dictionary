import type { LineageSnapshot } from './model-types';

export const lineageNodeId = (tableId: string, measureId: string) => `${tableId}\u001f${measureId}`;

/** Columns join the lineage as the things measures read; they never use anything themselves. */
export const isColumnNode = (node: { kind?: string }) => node.kind === 'column';

/** "3 measures · 2 columns", "1 column", "4 measures". */
export function describeLineageCount(measures: number, columns: number) {
  const part = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
  if (!columns) return part(measures, 'measure');
  return measures ? `${part(measures, 'measure')} · ${part(columns, 'column')}` : part(columns, 'column');
}

/** Generations shown on each side of the selected measure. */
export const MAX_LINEAGE_DEPTH = 3;

type SideDepth = { available: number; more: boolean; count: number; columns: number };
const emptyDepth = (): SideDepth => ({ available: 0, more: false, count: 0, columns: 0 });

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
  if (!byId.has(root)) return { nodes: [], edges: [], omitted: 0, depth: { up: emptyDepth(), down: emptyDepth() } };
  levels.set(root, 0);
  /** Assigns levels into `target`; returns how many new nodes (and of those, columns) each generation added. */
  const walk = (target: Map<string, number>, adjacency: Map<string, Set<string>>, depth: number, sign: number) => {
    let frontier = [root];
    const visited = new Set(frontier);
    const added: number[] = [];
    const addedColumns: number[] = [];
    for (let generation = 1; generation <= Math.min(MAX_LINEAGE_DEPTH + 1, Math.max(0, depth)); generation++) {
      const next: string[] = [];
      let fresh = 0;
      let freshColumns = 0;
      for (const id of frontier) for (const neighbor of adjacency.get(id) ?? []) {
        if (visited.has(neighbor)) continue;
        // A node assigned upstream cannot act as a downstream bridge through a cycle.
        if (sign > 0 && (target.get(neighbor) ?? 0) < 0) continue;
        visited.add(neighbor);
        next.push(neighbor);
        if (!target.has(neighbor)) {
          target.set(neighbor, generation * sign);
          fresh++;
          if (isColumnNode(byId.get(neighbor)!)) freshColumns++;
        }
      }
      if (!fresh) break;
      added.push(fresh);
      addedColumns.push(freshColumns);
      frontier = next;
    }
    return { added, addedColumns };
  };
  // Probe one generation past the maximum so the controls know whether more exists.
  const side = ({ added, addedColumns }: ReturnType<typeof walk>, shown: number): SideDepth => ({
    available: Math.min(MAX_LINEAGE_DEPTH, added.length),
    more: added.length > MAX_LINEAGE_DEPTH,
    count: added.slice(0, shown).reduce((sum, value) => sum + value, 0),
    columns: addedColumns.slice(0, shown).reduce((sum, value) => sum + value, 0),
  });
  const upProbe = walk(new Map(levels), parents, MAX_LINEAGE_DEPTH + 1, -1);
  const shownUp = Math.min(MAX_LINEAGE_DEPTH, Math.max(0, up));
  walk(levels, parents, shownUp, -1);
  const downProbe = walk(new Map(levels), children, MAX_LINEAGE_DEPTH + 1, 1);
  const shownDown = Math.min(MAX_LINEAGE_DEPTH, Math.max(0, down));
  walk(levels, children, shownDown, 1);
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
    depth: { up: side(upProbe, shownUp), down: side(downProbe, shownDown) },
  };
}

type Box = { x: number; y: number; height: number };
/**
 * Camera for a newly selected measure: the most readable scale that fits, never below
 * `minScale`, centred on the whole diagram but always keeping the selected card in view.
 */
export function lineageCameraTarget(nodes: Box[], root: Box, viewport: { width: number; height: number },
  { cardWidth = 220, minScale = 0.75, maxScale = 1, margin = 32 } = {}) {
  const left = Math.min(...nodes.map(n => n.x)), right = Math.max(...nodes.map(n => n.x + cardWidth));
  const top = Math.min(...nodes.map(n => n.y)), bottom = Math.max(...nodes.map(n => n.y + n.height));
  const viewWidth = Math.max(1, viewport.width - 2 * margin), viewHeight = Math.max(1, viewport.height - 2 * margin);
  const scale = Math.max(minScale, Math.min(maxScale, viewWidth / (right - left), viewHeight / (bottom - top)));
  const settle = (low: number, high: number, cardLow: number, cardHigh: number, half: number) => {
    let centre = (low + high) / 2;
    // Too big to fit: stay inside the diagram rather than showing empty space past its edge.
    if (high - low > 2 * half) centre = Math.min(high - half, Math.max(low + half, centre));
    // The selected card wins over everything else.
    if (cardHigh - cardLow <= 2 * half) centre = Math.min(cardLow + half, Math.max(cardHigh - half, centre));
    else centre = (cardLow + cardHigh) / 2;
    return centre;
  };
  return {
    scale,
    x: settle(left, right, root.x, root.x + cardWidth, viewWidth / 2 / scale),
    y: settle(top, bottom, root.y, root.y + root.height, viewHeight / 2 / scale),
  };
}

export type LineageDegree = { uses: number; usedBy: number };
/** Direct connections per measure: how many measures it uses, and how many use it. */
export function lineageDegrees(data: LineageSnapshot) {
  const degrees = new Map<string, LineageDegree>(data.nodes.map(node => [node.id, { uses: 0, usedBy: 0 }]));
  const seen = new Set<string>();
  for (const edge of data.edges) {
    const key = JSON.stringify([edge.source, edge.target]);
    if (edge.source === edge.target || seen.has(key)) continue;
    const source = degrees.get(edge.source), target = degrees.get(edge.target);
    if (!source || !target) continue;
    seen.add(key);
    source.usedBy++;
    target.uses++;
  }
  return degrees;
}

/** Measures that the most other measures build on: good starting points for exploring. */
export function mostUsedMeasures(data: LineageSnapshot, degrees = lineageDegrees(data), limit = 8) {
  return data.nodes
    .filter(node => !isColumnNode(node) && (degrees.get(node.id)?.usedBy ?? 0) > 0)
    .sort((a, b) => degrees.get(b.id)!.usedBy - degrees.get(a.id)!.usedBy
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** Finds a measure by name: exact match first, then ignoring case (links may be hand-typed). */
export function findLineageMeasure<T extends { name: string; kind?: string }>(nodes: readonly T[], name: string) {
  return findByName(nodes.filter(node => !isColumnNode(node)), name);
}

/** Finds a column by table and column name; column names repeat across tables (every date table has a key). */
export function findLineageColumn<T extends { name: string; tableName: string; kind?: string }>(nodes: readonly T[], table: string, name: string) {
  const wantedTable = table.trim().toLowerCase();
  return findByName(nodes.filter(node => isColumnNode(node) && node.tableName.toLowerCase() === wantedTable), name);
}

function findByName<T extends { name: string }>(nodes: readonly T[], name: string) {
  const wanted = name.trim();
  if (!wanted) return undefined;
  return nodes.find(node => node.name === wanted)
    ?? nodes.find(node => node.name.toLowerCase() === wanted.toLowerCase());
}

/** Most-recent-first list of measure IDs, without duplicates. */
export function pushRecentMeasure(recent: readonly string[], id: string, limit = 6) {
  return [id, ...recent.filter(item => item !== id)].slice(0, limit);
}

/** Filter before traversal: hidden nodes must never become shortcuts. */
export function visibleLineage(data: LineageSnapshot, showHidden: boolean): LineageSnapshot {
  if (showHidden) return data;
  const nodes = data.nodes.filter(node => !node.hidden);
  const ids = new Set(nodes.map(node => node.id));
  return {...data, nodes, edges: data.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target))};
}
type Neighborhood = ReturnType<typeof lineageNeighborhood>;
export type GroupedLineageNode = Neighborhood['nodes'][number] & { members?: Neighborhood['nodes']; height: number };
/** Only group terminal siblings with the same inward connections. Branches stay explicit. */
export function groupLineageLeaves(view: Neighborhood, expanded: ReadonlySet<string> = new Set()) {
  const buckets = new Map<string, Neighborhood['nodes']>();
  for (const node of view.nodes) {
    if (!node.level) continue;
    const outward = view.edges.some(e => node.level > 0 ? e.source === node.id : e.target === node.id);
    if (outward) continue;
    const inward = view.edges.filter(e => node.level > 0 ? e.target === node.id : e.source === node.id)
      .map(e => node.level > 0 ? e.source : e.target).sort();
    const key = JSON.stringify([node.level, inward]);
    buckets.set(key, [...(buckets.get(key) ?? []), node]);
  }
  const proxies = new Map<string,string>();
  const groups: GroupedLineageNode[] = [];
  for (const [key,members] of buckets) {
    if (members.length < 3 || view.nodes.filter(n => n.level === members[0].level).length <= 6 || expanded.has(key)) continue;
    const id = 'leaf-group:' + key;
    members.forEach(n=>proxies.set(n.id,id));
    const columns = members.filter(isColumnNode).length;
    groups.push({...members[0],id,name:describeLineageCount(members.length-columns,columns),kind:undefined,hidden:false,members,height:40+Math.min(6,members.length)*36});
  }
  const nodes: GroupedLineageNode[] = [...view.nodes.filter(n=>!proxies.has(n.id)).map(n=>({...n,height:72})),...groups];
  const edges = [...new Map(view.edges.map(e=>{
    const edge={source:proxies.get(e.source)??e.source,target:proxies.get(e.target)??e.target};
    return [JSON.stringify(edge),edge] as const;
  })).values()];
  return {nodes,edges};
}

/** Stable topological ordering within each existing generation; cycles retain a deterministic order. */
export function orderLineagePeers<T extends { id: string; level: number }>(nodes: T[], edges: {source:string;target:string}[]): T[] {
  const result: T[] = [];
  for (const level of [...new Set(nodes.map(n=>n.level))].sort((a,b)=>a-b)) {
    const remaining = new Map(nodes.filter(n=>n.level===level).map(n=>[n.id,n]));
    let preferred: string[] = [];
    while(remaining.size) {
      const ready = [...remaining.keys()].filter(id=>!edges.some(e=>e.target===id && e.source!==id && remaining.has(e.source)));
      const id = preferred.find(id=>ready.includes(id)) ?? ready[0] ?? remaining.keys().next().value!;
      result.push(remaining.get(id)!);remaining.delete(id);
      preferred=edges.filter(e=>e.source===id).map(e=>e.target);
    }
  }
  return result;
}

/** Indentation signals peer dependencies, not another generation. Bound long chains. */
export function lineagePeerIndents(nodes: {id:string;level:number}[], edges: {source:string;target:string}[]) {
  const offsets=new Map<string,number>();
  for(const node of orderLineagePeers(nodes,edges)) {
    const parents=edges.filter(e=>e.target===node.id && nodes.some(n=>n.id===e.source && n.level===node.level));
    offsets.set(node.id, parents.length ? Math.min(72,36+Math.max(0,...parents.map(e=>offsets.get(e.source)??0))) : 0);
  }
  return offsets;
}
function roundedRoute(points: [number,number][]) {
  let path = 'M '+points[0].join(' ');
  for(let i=1;i<points.length-1;i++) {
    const prev=points[i-1],at=points[i],next=points[i+1];
    const before=Math.hypot(at[0]-prev[0],at[1]-prev[1]),after=Math.hypot(next[0]-at[0],next[1]-at[1]);
    const radius=Math.min(7,before/2,after/2);
    if(!radius) { path+=' L '+at.join(' ');continue; }
    const entry=[at[0]+(prev[0]-at[0])*radius/before,at[1]+(prev[1]-at[1])*radius/before];
    const exit=[at[0]+(next[0]-at[0])*radius/after,at[1]+(next[1]-at[1])*radius/after];
    path+=' L '+entry.join(' ')+' Q '+at.join(' ')+' '+exit.join(' ');
  }
  return path+' L '+points[points.length-1].join(' ');
}
export function lineageEdgePath(a: {x:number;y:number;height:number;level:number}, b: {x:number;y:number;height:number;level:number}, lane = 0, columnRight = Math.max(a.x,b.x)+220, inputIndex = 0, inputCount = 1) {
  const y1=a.y+a.height/2-5, spacing=Math.min(12,(b.height-24)/Math.max(1,inputCount-1)), y2=inputCount===1 ? b.y+b.height/2+5 : b.y+b.height/2+(inputIndex-(inputCount-1)/2)*spacing;
  if(a.level===b.level) {
    // Travel outside the whole column, then through the clear gap above the target.
    const outer=columnRight+28+lane*14, gap=b.y-10-(inputCount-1-inputIndex)*8, input=b.x-18-(inputCount-1-inputIndex)*8;
    return roundedRoute([[a.x+220,y1],[outer,y1],[outer,gap],[input,gap],[input,y2],[b.x,y2]]);
  }
  const forward=b.x>a.x,x1=a.x+(forward?220:0),x2=b.x+(forward?0:220),bend=forward?40:-40;
  return `M ${x1} ${y1} C ${x1+bend} ${y1} ${x2-bend} ${y2} ${x2} ${y2}`;
}
type RouteNode = {id:string;x:number;y:number;height:number;level:number};
export function lineageRouteSlots(nodes: RouteNode[], edges: {source:string;target:string}[]) {
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const result=new Map<string,{lane:number;inputIndex:number;inputCount:number}>();
  const key=(e:{source:string;target:string})=>JSON.stringify([e.source,e.target]);
  const targets=new Map<string,typeof edges>();
  for(const edge of edges) {
    if(!byId.has(edge.source)||!byId.has(edge.target))continue;
    targets.set(edge.target,[...(targets.get(edge.target)??[]),edge]);
  }
  for(const incoming of targets.values()) {
    incoming.sort((a,b)=>byId.get(a.source)!.y-byId.get(b.source)!.y || a.source.localeCompare(b.source));
    incoming.forEach((edge,index)=>result.set(key(edge),{lane:0,inputIndex:index,inputCount:incoming.length}));
  }
  const counts=new Map<number,number>();
  // Lower sources use inner lanes, allowing earlier sources to wrap around them.
  const peers=edges.filter(e=>byId.has(e.source)&&byId.has(e.target)&&byId.get(e.source)!.level===byId.get(e.target)!.level)
    .sort((a,b)=>byId.get(b.source)!.y-byId.get(a.source)!.y || byId.get(a.target)!.y-byId.get(b.target)!.y || key(a).localeCompare(key(b)));
  for(const edge of peers) {
    const level=byId.get(edge.source)!.level, lane=counts.get(level)??0;
    result.get(key(edge))!.lane=lane;counts.set(level,lane+1);
  }
  return result;
}
/** Focus keeps directed, outward progress on each side of the selected measure. */
export function isFocusedLineageEdge(sourceLevel: number, targetLevel: number) {
  return sourceLevel < targetLevel && !(sourceLevel < 0 && targetLevel > 0);
}
export function lineageBypassPath(a:{x:number;y:number;height:number},b:{x:number;y:number;height:number},sourceRight:number,targetLeft:number,top:number,inputIndex:number,inputCount:number) {
 const spacing=Math.min(12,(b.height-24)/Math.max(1,inputCount-1));
 const y=b.y+b.height/2+(inputIndex-(inputCount-1)/2)*spacing;
 return roundedRoute([[a.x+220,a.y+a.height/2-5],[sourceRight+22,a.y+a.height/2-5],[sourceRight+22,top],[targetLeft-22,top],[targetLeft-22,y],[b.x,y]]);
}
/** Rank text relevance before contextual table preference; never mutate snapshot nodes. */
export function searchLineageMeasures(nodes: LineageSnapshot['nodes'], query: string, preferredTableId?: string) {
  const normalized = query.toLowerCase().trim().replace(/\s+/g, ' ');
  const words = normalized.split(' ').filter(Boolean);
  return nodes.flatMap(node => {
    const name = node.name.toLowerCase().replace(/\s+/g, ' ').trim();
    const searchable = name + ' ' + node.tableName.toLowerCase();
    if (!words.every(word => searchable.includes(word))) return [];
    const nameWords = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const rank = !normalized ? 0
      : name === normalized ? 0
      : name.startsWith(normalized) ? 1
      : words.every(word => nameWords.some(part => part.startsWith(word))) ? 2
      : words.every(word => name.includes(word)) ? 3 : 4;
    return [{ node, rank }];
  }).sort((a, b) => a.rank - b.rank
    || Number(b.node.tableId === preferredTableId) - Number(a.node.tableId === preferredTableId)
    || a.node.name.localeCompare(b.node.name)
    || a.node.id.localeCompare(b.node.id))
    .slice(0, 30).map(result => result.node);
}

/** Follow visible incoming paths, retaining the existing immediate-child highlight. */
export function lineageHoverTrace(edges: { source: string; target: string }[], hovered: string) {
  const nodes = new Set<string>();
  const highlightedEdges = new Set<string>();
  if (!hovered) return { nodes, edges: highlightedEdges };
  const parents = new Map<string, typeof edges>();
  for (const edge of edges) {
    if (!parents.has(edge.target)) parents.set(edge.target, []);
    parents.get(edge.target)!.push(edge);
  }
  const pending = [hovered];
  nodes.add(hovered);
  while (pending.length) {
    for (const edge of parents.get(pending.pop()!) ?? []) {
      highlightedEdges.add(JSON.stringify([edge.source, edge.target]));
      if (!nodes.has(edge.source)) {
        nodes.add(edge.source);
        pending.push(edge.source);
      }
    }
  }
  for (const edge of edges) {
    if (edge.source !== hovered) continue;
    nodes.add(edge.target);
    highlightedEdges.add(JSON.stringify([edge.source, edge.target]));
  }
  return { nodes, edges: highlightedEdges };
}
