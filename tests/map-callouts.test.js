import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutCallouts } from '../src/lib/map-callout-layout.js';

test('identical anchors get separate cards without changing their positions', () => {
  const points = Array.from({ length: 8 }, (_, i) => ({ id: String(i), x: 650, y: 400 }));
  const obstacle = { x: 12, y: 12, width: 260, height: 300 };
  const cards = layoutCallouts(points, { width: 1200, height: 800, cardWidth: 190, cardHeight: 90, obstacles: [obstacle] });
  assert.equal(cards.length, 8);
  for (const card of cards) {
    assert.equal(card.anchorX, 650); assert.equal(card.anchorY, 400);
    assert.ok(card.x >= 12 && card.y >= 12 && card.x + card.width <= 1188 && card.y + card.height <= 788);
    for (const other of [obstacle, ...cards.filter(c => c !== card)]) {
      assert.ok(card.x + card.width <= other.x || other.x + other.width <= card.x || card.y + card.height <= other.y || other.y + other.height <= card.y);
    }
  }
});

test('narrow viewport limits labels and excludes collisions', () => {
  const points = Array.from({ length: 20 }, (_, i) => ({ id: String(i), x: 200, y: 350 }));
  const cards = layoutCallouts(points, { width: 390, height: 600, cardWidth: 158, cardHeight: 90, limit: 4 });
  assert.equal(cards.length, 4);
  assert.equal(layoutCallouts(points, { width: 100, height: 100, cardWidth: 158, cardHeight: 90 }).length, 0);
});
