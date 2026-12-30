import test from 'node:test';
import assert from 'node:assert/strict';
import { TOUR_STEPS, offersTour, placeCard, tourTable } from '../lib/tour.ts';

test('the tour is a welcome and six steps', () => {
  assert.deepEqual(TOUR_STEPS.map((step) => step.id), ['welcome', 'model', 'graph', 'search', 'relationships', 'table', 'lineage']);
});

test('the tour is offered once, and never over a link to something specific', () => {
  assert.ok(offersTour('', null));
  assert.ok(offersTour('?model=Insurance', null));
  assert.ok(!offersTour('', '1'));
  assert.ok(!offersTour('?model=Insurance&table=t', null));
  assert.ok(!offersTour('?view=lineage&measure=Total', null));
  assert.ok(!offersTour('?demo=1', null));
});

test('the example table is the most connected visible fact table', () => {
  const table = (id, kind, hidden) => ({ id, name: id, kind, hidden });
  const tables = [table('dim', 'dimension'), table('small', 'fact'), table('big', 'fact'), table('secret', 'fact', true)];
  const link = (source, target) => ({ source, target });
  const links = [link('small', 'dim'), link('big', 'dim'), link('big', 'x'), link('secret', 'dim'), link('secret', 'x'), link('secret', 'y')];
  assert.equal(tourTable(tables, links), 'big');
  assert.equal(tourTable([table('dim', 'dimension')], []), 'dim');
  assert.equal(tourTable([], []), '');
});

test('the card goes right, else below, else left, and always stays on screen', () => {
  const card = { w: 300, h: 200 };
  const view = { w: 1100, h: 760 };
  const inside = (place) => place.x >= 0 && place.y >= 0 && place.x + card.w <= view.w && place.y + card.h <= view.h;
  const right = placeCard({ x: 34, y: 94, w: 326, h: 42 }, card, view);
  const below = placeCard({ x: 500, y: 20, w: 500, h: 44 }, card, view);
  const left = placeCard({ x: 700, y: 100, w: 380, h: 640 }, card, view);
  const docked = placeCard({ x: 20, y: 20, w: 1060, h: 720 }, card, view);
  assert.ok(right.x > 360 && below.y > 64 && left.x + card.w < 700);
  assert.ok([right, below, left, docked].every(inside));
  assert.ok(right.arrow && below.arrow && left.arrow && !docked.arrow);
});
