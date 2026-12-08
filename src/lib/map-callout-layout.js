const overlaps = (a, b, gap = 10) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
  && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

// Place cards in screen pixels. The original geographic anchors never move.
export function layoutCallouts(points, { width, height, cardWidth, cardHeight, obstacles = [], limit = 12 }) {
  const placed = [];
  const margin = 12;
  if (width < cardWidth + margin * 2 || height < cardHeight + margin * 2) return placed;
  for (const point of points) {
    if (placed.length >= limit) break;
    const candidates = [];
    for (let y = margin; y <= height - cardHeight - margin; y += cardHeight + 12) {
      for (let x = margin; x <= width - cardWidth - margin; x += cardWidth + 12) candidates.push({ x, y });
    }
    for (const radius of [60, 140, 230, 320]) {
      for (let direction = 0; direction < 8; direction++) {
        const angle = direction * Math.PI / 4;
        candidates.push({ x: point.x + Math.cos(angle) * radius - cardWidth / 2,
          y: point.y + Math.sin(angle) * radius - cardHeight / 2 });
      }
    }
    let best;
    for (const candidate of candidates) {
      const box = { x: Math.max(margin, Math.min(width - cardWidth - margin, candidate.x)),
        y: Math.max(margin, Math.min(height - cardHeight - margin, candidate.y)), width: cardWidth, height: cardHeight };
      if ([...obstacles, ...placed].some(other => overlaps(box, other))) continue;
      // The endpoint is the nearest point on the card's edge.
      const endX = Math.max(box.x, Math.min(box.x + cardWidth, point.x));
      const endY = Math.max(box.y, Math.min(box.y + cardHeight, point.y));
      const coveredAnchors = points.filter(anchor => overlaps(box, { x: anchor.x - 18, y: anchor.y - 18, width: 36, height: 36 }, 0)).length;
      const score = Math.hypot(point.x - endX, point.y - endY) + coveredAnchors * 1000;
      if (!best || score < best.score) best = { ...point, ...box, anchorX: point.x, anchorY: point.y, endX, endY, score };
    }
    if (best) placed.push(best);
  }
  return placed;
}
