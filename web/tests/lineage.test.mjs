import test from 'node:test';
import assert from 'node:assert/strict';
import { lineageHoverTrace, searchLineageMeasures, lineageNeighborhood, lineageNodeId, visibleLineage, groupLineageLeaves, orderLineagePeers, lineageEdgePath, lineagePeerIndents, lineageRouteSlots, isFocusedLineageEdge, lineageCameraTarget, lineageDegrees, mostUsedMeasures, pushRecentMeasure, findLineageMeasure, findLineageColumn, describeLineageCount, isColumnNode } from '../lib/measure-lineage.ts';
import { loadLineage } from '../lib/model-loader.ts';

const fixture = (edges) => ({ status: 'complete', unresolvedCount: 0,
  nodes: [...new Set(edges.flat())].map(id => ({ id, name: id, tableId: 't', tableName: 'Table', hidden: false })),
  edges: edges.map(([source, target]) => ({source, target})),
});
test('lineage follows dependency direction and limits each side to three generations', () => {
  const data = fixture([['a','b'], ['b','c'], ['c','d'], ['d','e'], ['e','f'], ['f','g'], ['g','h'], ['h','i']]);
  const view = lineageNeighborhood(data, 'e', 99, 99);
  assert.deepEqual(new Set(view.nodes.map(n=>n.id)), new Set(['b','c','d','e','f','g','h']));
  assert.equal(view.nodes.find(n=>n.id==='b').level, -3);
  assert.equal(view.nodes.find(n=>n.id==='h').level, 3);
  assert.equal(lineageNeighborhood(data,'e',1,2).nodes.length, 4);
});
test('diamonds, duplicate edges, and cycles remain finite and preserve shared references', () => {
  const data = fixture([['a','b'], ['a','c'], ['b','d'], ['c','d'], ['b','d'], ['d','a']]);
  const view = lineageNeighborhood(data, 'd',3,3);
  assert.equal(view.nodes.length,4);
  assert.equal(view.edges.length,5);
  assert.equal(view.nodes.filter(n=>n.id==='d').length,1);
});
test('large neighborhoods cap rendering and disclose omissions, with the root retained', () => {
  const data=fixture(Array.from({length:100},(_,i)=>[`m${i}`,'root']));
  const view=lineageNeighborhood(data,'root',3,3);
  assert.equal(view.nodes.length,61); assert.equal(view.omitted,40);
  assert.ok(view.nodes.some(n=>n.id==='root'));
  assert.equal(lineageNeighborhood(data,'missing',3,3).nodes.length,0);
});
test('compound IDs distinguish measures with the same ID in different tables', () => {
  assert.notEqual(lineageNodeId('a','m'), lineageNodeId('b','m'));
});
test('lazy loader preserves unavailable status and rejects dangling references', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({schemaVersion:2,status:'unavailable',nodes:[],edges:[]}));
  assert.equal((await loadLineage('lineage.json')).status,'unavailable');
  fetch.mock.mockImplementation(async () => Response.json({schemaVersion:2,...fixture([['a','b']]),edges:[{source:'missing',target:'b'}]}));
  await assert.rejects(loadLineage('lineage.json'), /Invalid lineage edge/);
});

test('hidden measures are removed before traversal without invented shortcuts', () => {
  const data = fixture([['a','b'],['b','c'],['c','d']]);
  data.nodes.find(n=>n.id==='b').hidden = true;
  const filtered = visibleLineage(data,false);
  assert.deepEqual(filtered.edges,[{source:'c',target:'d'}]);
  assert.equal(lineageNeighborhood(filtered,'c',3,3).nodes.some(n=>n.id==='a'),false);
  assert.equal(filtered.nodes.some(n=>n.hidden),false);
  assert.equal(visibleLineage(data,true),data);
});
test('crowded leaf siblings group without hiding branches or changing connections',()=>{
 const data=fixture([...Array.from({length:9},(_,i)=>['root','leaf'+i]),['root','branch'],['branch','next']]);
 const view=lineageNeighborhood(data,'root',1,2);
 const grouped=groupLineageLeaves(view);
 const group=grouped.nodes.find(n=>n.members);
 assert.equal(group.members.length,9);
 assert.equal(group.height,256);
 assert.ok(grouped.nodes.some(n=>n.id==='branch'));
 assert.ok(grouped.edges.some(e=>e.source==='branch'&&e.target==='next'));
 assert.equal(grouped.edges.filter(e=>e.source==='root'&&e.target===group.id).length,1);
 const expanded=groupLineageLeaves(view,new Set([group.id.slice('leaf-group:'.length)]));
 assert.equal(expanded.nodes.length,view.nodes.length);
 assert.equal(expanded.edges.length,view.edges.length);
 assert.equal(groupLineageLeaves(lineageNeighborhood(fixture(Array.from({length:6},(_,i)=>['root','leaf'+i])),'root',1,1)).nodes.some(n=>n.members),false);
});
test('upstream groups preserve direction and keep different parents separate',()=>{
 const data=fixture([...Array.from({length:7},(_,i)=>['leaf'+i,'root']),['other','branch'],['branch','root']]);
 const grouped=groupLineageLeaves(lineageNeighborhood(data,'root',2,1));
 const group=grouped.nodes.find(n=>n.members);
 assert.equal(group.members.length,7);
 assert.ok(grouped.edges.some(e=>e.source===group.id&&e.target==='root'));
 assert.ok(grouped.nodes.some(n=>n.id==='branch'));
});
test('peer ordering follows dependencies without changing generations or dropping cycles',()=>{
 const nodes=[{id:'c',level:1},{id:'a',level:1},{id:'b',level:1},{id:'root',level:0}];
 const edges=[{source:'a',target:'b'},{source:'b',target:'c'},{source:'root',target:'c'}];
 assert.deepEqual(orderLineagePeers(nodes,edges).map(n=>n.id),['root','a','b','c']);
 const cycle=orderLineagePeers(nodes,[...edges,{source:'c',target:'a'}]);
 assert.equal(new Set(cycle.map(n=>n.id)).size,4);
 assert.ok(cycle.filter(n=>n.id!=='root').every(n=>n.level===1));
});
test('same-generation arrows leave right edges and enter left edges via external lanes',()=>{
 const a={x:60,y:0,height:72,level:1},b={x:96,y:180,height:72,level:1};
 const first=lineageEdgePath(a,b,0,352),second=lineageEdgePath(a,b,1,352);
 assert.match(first,/^M 280 31 /);
 assert.match(first,/L 96 221$/);
 assert.ok(first.includes('Q 380 170')); // external gutter and gap above target
 assert.ok(first.includes('Q 78 221')); // final turn outside target's left edge
 assert.notEqual(first,second);
 assert.match(lineageEdgePath(b,a),/L 60 41$/); // upward/cyclic references also enter left
 assert.match(lineageEdgePath(a,{...b,x:400,level:2}),/ C /);
});
test('peer indentation preserves generations and caps long dependency chains',()=>{
 const nodes=Array.from({length:5},(_,i)=>({id:String(i),level:1}));
 const edges=nodes.slice(1).map((n,i)=>({source:String(i),target:n.id}));
 assert.deepEqual([...lineagePeerIndents(nodes,edges).values()],[0,36,72,72,72]);
 assert.equal(lineagePeerIndents([{id:'a',level:0},{id:'b',level:1}],[{source:'a',target:'b'}]).get('b'),0);
});
test('all parents get distinct ordered input ports and peer routes nest rather than merge',()=>{
 const nodes=[{id:'q',x:60,y:0,height:72,level:1},{id:'m',x:60,y:110,height:72,level:1},{id:'y',x:60,y:220,height:72,level:1},{id:'direct',x:-240,y:170,height:72,level:0},{id:'target',x:96,y:350,height:72,level:1}];
 const edges=['q','m','y','direct'].map(source=>({source,target:'target'}));
 const slots=lineageRouteSlots(nodes,edges);
 const paths=edges.map(e=>{
   const slot=slots.get(JSON.stringify([e.source,e.target]));
   assert.equal(slot.inputCount,4);
   return lineageEdgePath(nodes.find(n=>n.id===e.source),nodes[4],slot.lane,316,slot.inputIndex,slot.inputCount);
 });
 const targets=paths.map(p=>p.match(/(?:L | )96[ ,]([\d.]+)$/)[1]);
 assert.equal(new Set(targets).size,4);
 const slot=id=>slots.get(JSON.stringify([id,'target']));
 assert.ok(slot('q').lane>slot('m').lane && slot('m').lane>slot('y').lane);
 assert.ok(slot('q').inputIndex<slot('m').inputIndex && slot('m').inputIndex<slot('direct').inputIndex && slot('direct').inputIndex<slot('y').inputIndex);
});
test('focus removes peer and bypass edges while retaining paths on both sides',()=>{
 const view=lineageNeighborhood(fixture([['p','root'],['root','a'],['root','b'],['a','b'],['p','b'],['b','c']]),'root',3,3);
 const levels=new Map(view.nodes.map(n=>[n.id,n.level]));
 const edges=view.edges.filter(e=>isFocusedLineageEdge(levels.get(e.source),levels.get(e.target)));
 assert.equal(edges.some(e=>e.source==='a'&&e.target==='b'),false);
 assert.equal(edges.some(e=>e.source==='p'&&e.target==='b'),false);
 assert.ok(edges.some(e=>e.source==='b'&&e.target==='c'));
 assert.ok(edges.some(e=>e.source==='p'&&e.target==='root'));
 const reached=new Set(['root']);
 for(let i=0;i<view.nodes.length;i++) for(const e of edges) {
   if(reached.has(e.source))reached.add(e.target);
   if(reached.has(e.target))reached.add(e.source);
 }
 assert.equal(reached.size,view.nodes.length);
});
test('cyclic cross-side bridges do not introduce orphaned downstream cards',()=>{
 const view=lineageNeighborhood(fixture([['a','root'],['root','a'],['a','b']]),'root',3,3);
 assert.deepEqual(new Set(view.nodes.map(n=>n.id)),new Set(['root','a']));
});
test('search ranks exact, prefix, word prefix, substring, then table matches', () => {
  const nodes = [
    {id:'substring', name:'Activities with Preventive Action', tableId:'preferred', tableName:'Operations'},
    {id:'word', name:'Actual_Revenue', tableId:'other', tableName:'Billing'},
    {id:'prefix', name:'Revenue Growth', tableId:'other', tableName:'Billing'},
    {id:'table', name:'Amount', tableId:'preferred', tableName:'Revenue'},
    {id:'exact', name:'Revenue', tableId:'other', tableName:'Billing'},
  ];
  assert.deepEqual(searchLineageMeasures(nodes, 'reven', 'preferred').map(n=>n.id), ['exact','prefix','word','substring','table']);
  assert.deepEqual(searchLineageMeasures(nodes, ' REVENUE ', 'preferred').map(n=>n.id), ['exact','prefix','word','table']);
  assert.deepEqual(searchLineageMeasures(nodes, 'growth reven').map(n=>n.id), ['prefix']);
  assert.deepEqual(searchLineageMeasures(nodes, 'billing actual').map(n=>n.id), ['word']);
  assert.deepEqual(searchLineageMeasures(nodes, 'missing'), []);
  assert.equal(nodes[0].id, 'substring');
});
test('search uses table preference only within a rank and caps after ranking', () => {
  const nodes = Array.from({length:35}, (_,i)=>({id:String(i),name:'Actual Revenue '+i,tableId:'t',tableName:'Billing'}));
  nodes.push({id:'best',name:'Revenue',tableId:'other',tableName:'Billing'});
  const results = searchLineageMeasures(nodes, 'revenue', 't');
  assert.equal(results.length,30);
  assert.equal(results[0].id,'best');
  const tied=[{id:'a',name:'Revenue A',tableId:'other',tableName:'Billing'},{id:'z',name:'Revenue Z',tableId:'t',tableName:'Billing'}];
  assert.equal(searchLineageMeasures(tied,'reven','t')[0].id,'z');
  assert.equal(searchLineageMeasures(tied,'')[0].id,'a');
});

test('hover traces all ancestors and their edges, without traversing sibling branches', () => {
  const edges = [['a','b'],['b','c'],['x','c'],['a','sibling'],['c','child'],['child','grandchild']].map(([source,target])=>({source,target}));
  const trace = lineageHoverTrace(edges, 'c');
  assert.deepEqual([...trace.nodes].sort(), ['a','b','c','child','x']);
  assert.equal(trace.edges.size, 4);
  assert.ok(trace.edges.has(JSON.stringify(['a','b'])));
  assert.ok(!trace.edges.has(JSON.stringify(['a','sibling'])));
  const cyclic = lineageHoverTrace([...edges,{source:'c',target:'a'}], 'c');
  assert.ok(cyclic.edges.has(JSON.stringify(['c','a'])));
  assert.equal(lineageHoverTrace(edges, '').nodes.size, 0);
  const filtered = lineageHoverTrace(edges.filter(e=>e.source!=='b'), 'c');
  assert.ok(!filtered.nodes.has('a'));
});
test('depth summary reports available generations, overflow past the maximum and measure counts', () => {
  const data = fixture([['a','b'], ['b','c'], ['c','d'], ['d','e'], ['e','f'], ['f','g'], ['x','f']]);
  const view = lineageNeighborhood(data, 'e', 1, 1);
  assert.deepEqual(view.depth.up, { available: 3, more: true, count: 1, columns: 0 });
  assert.deepEqual(view.depth.down, { available: 2, more: false, count: 1, columns: 0 });
  assert.deepEqual(lineageNeighborhood(data, 'e', 3, 3).depth.up, { available: 3, more: true, count: 3, columns: 0 });
  assert.equal(lineageNeighborhood(data, 'e', 3, 3).depth.down.count, 2);
  const leaf = lineageNeighborhood(data, 'a', 2, 2);
  assert.deepEqual(leaf.depth.up, { available: 0, more: false, count: 0, columns: 0 });
  assert.equal(leaf.depth.down.available, 3);
  assert.deepEqual(lineageNeighborhood(data, 'missing', 1, 1).depth.down, { available: 0, more: false, count: 0, columns: 0 });
});
test('depth summary does not count cycle members twice or bridge through upstream nodes', () => {
  const view = lineageNeighborhood(fixture([['a','b'], ['b','a'], ['b','c']]), 'b', 3, 3);
  assert.equal(view.depth.up.count, 1);
  assert.equal(view.depth.down.count, 1);
  assert.equal(view.depth.down.available, 1);
});
test('camera fits small diagrams, keeps large ones readable and always shows the selected card', () => {
  const card = (x, y) => ({ x, y, height: 72 });
  const small = [card(60, 100), card(400, 100), card(740, 100)];
  const fitted = lineageCameraTarget(small, small[1], { width: 1400, height: 800 });
  assert.equal(fitted.scale, 1);
  assert.equal(fitted.x, 510);
  const tall = [card(60, 0), ...Array.from({ length: 40 }, (_, i) => card(400, i * 94))];
  const readable = lineageCameraTarget(tall, tall[0], { width: 1400, height: 800 });
  assert.equal(readable.scale, 0.75);
  const halfHeight = (800 - 64) / 2 / readable.scale;
  assert.ok(readable.y - halfHeight <= 0 && readable.y + halfHeight >= 72, 'selected card stays vertically visible');
  assert.ok(readable.y - halfHeight >= 0, 'camera does not reveal empty space above the diagram');
  const wide = Array.from({ length: 8 }, (_, i) => card(60 + i * 340, 0));
  const right = lineageCameraTarget(wide, wide[7], { width: 1000, height: 600 });
  const halfWidth = (1000 - 64) / 2 / right.scale;
  assert.ok(right.x + halfWidth >= wide[7].x + 220 && right.x - halfWidth <= wide[7].x);
});
test('degrees count direct connections once, ignoring self-references and duplicates', () => {
  const data = fixture([['a','b'], ['a','c'], ['b','c'], ['a','b'], ['c','c']]);
  const degrees = lineageDegrees(data);
  assert.deepEqual(degrees.get('a'), { uses: 0, usedBy: 2 });
  assert.deepEqual(degrees.get('b'), { uses: 1, usedBy: 1 });
  assert.deepEqual(degrees.get('c'), { uses: 2, usedBy: 0 });
});
test('most-used suggestions rank by direct dependents, skip unused measures and respect the limit', () => {
  const data = fixture([['base','x'], ['base','y'], ['base','z'], ['mid','x'], ['mid','y'], ['alpha','z']]);
  assert.deepEqual(mostUsedMeasures(data).map(n => n.id), ['base', 'mid', 'alpha']);
  assert.deepEqual(mostUsedMeasures(data, lineageDegrees(data), 2).map(n => n.id), ['base', 'mid']);
  assert.deepEqual(mostUsedMeasures(fixture([])), []);
});
test('recent measures stay most-recent-first, unique and bounded', () => {
  let recent = [];
  for (const id of ['a', 'b', 'c', 'a']) recent = pushRecentMeasure(recent, id, 3);
  assert.deepEqual(recent, ['a', 'c', 'b']);
  assert.deepEqual(pushRecentMeasure(recent, 'd', 3), ['d', 'a', 'c']);
});
test('linked measure names match exactly first, then ignoring case and surrounding spaces', () => {
  const nodes = [{ id: '1', name: 'Revenue' }, { id: '2', name: 'revenue' }, { id: '3', name: 'Total Leakage %' }];
  assert.equal(findLineageMeasure(nodes, 'revenue').id, '2');
  assert.equal(findLineageMeasure(nodes, 'REVENUE').id, '1');
  assert.equal(findLineageMeasure(nodes, '  total leakage %  ').id, '3');
  assert.equal(findLineageMeasure(nodes, 'Missing'), undefined);
  assert.equal(findLineageMeasure(nodes, '   '), undefined);
});

// Columns: the things measures read.
const columnFixture = () => ({
  status: 'complete', unresolvedCount: 0,
  nodes: [
    { id: 'total', name: 'Total', tableId: 'f', tableName: 'Fact', hidden: false },
    { id: 'growth', name: 'Growth', tableId: 'f', tableName: 'Fact', hidden: false },
    { id: 'amount', name: 'Amount', tableId: 'f', tableName: 'Fact', hidden: false, kind: 'column' },
    { id: 'key-a', name: 'Key', tableId: 'a', tableName: 'Dim A', hidden: true, kind: 'column' },
    { id: 'key-b', name: 'Key', tableId: 'b', tableName: 'Dim B', hidden: false, kind: 'column' },
    { id: 'Key', name: 'Key', tableId: 'f', tableName: 'Fact', hidden: false },
  ],
  edges: [
    { source: 'amount', target: 'total' }, { source: 'key-a', target: 'total' },
    { source: 'total', target: 'growth' }, { source: 'key-b', target: 'growth' },
  ],
});
test('a measure shows the columns it reads on its Uses side, counted separately', () => {
  const view = lineageNeighborhood(columnFixture(), 'growth', 2, 1);
  assert.deepEqual(view.nodes.filter(isColumnNode).map(node => node.id).sort(), ['amount', 'key-a', 'key-b']);
  assert.deepEqual(view.depth.up, { available: 2, more: false, count: 4, columns: 3 });
});
test('a column shows every measure that reads it, directly and through other measures', () => {
  const view = lineageNeighborhood(columnFixture(), 'amount', 3, 3);
  assert.deepEqual(view.nodes.map(node => [node.id, node.level]), [['amount', 0], ['total', 1], ['growth', 2]]);
  assert.deepEqual(view.depth.up, { available: 0, more: false, count: 0, columns: 0 });
});
test('columns are found by table and name, and never mistaken for a measure of the same name', () => {
  const { nodes } = columnFixture();
  assert.equal(findLineageColumn(nodes, 'dim b', 'key')?.id, 'key-b');
  assert.equal(findLineageColumn(nodes, 'Dim C', 'Key'), undefined);
  assert.equal(findLineageMeasure(nodes, 'Key')?.id, 'Key');
  assert.equal(findLineageMeasure(nodes, 'Amount'), undefined);
});
test('starting suggestions stay measures, and counts describe both kinds', () => {
  assert.ok(mostUsedMeasures(columnFixture(), undefined, 10).every(node => !isColumnNode(node)));
  assert.equal(describeLineageCount(3, 2), '3 measures · 2 columns');
  assert.equal(describeLineageCount(0, 1), '1 column');
  assert.equal(describeLineageCount(1, 0), '1 measure');
});
test('hidden columns stay out unless hidden objects are shown', () => {
  const view = lineageNeighborhood(visibleLineage(columnFixture(), false), 'total', 1, 1);
  assert.ok(!view.nodes.some(node => node.id === 'key-a'));
});

