import test from 'node:test';
import assert from 'node:assert/strict';
import { lineageNeighborhood, lineageNodeId, visibleLineage } from '../lib/measure-lineage.ts';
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