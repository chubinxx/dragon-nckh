import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMap } from 'react-leaflet';
import { layoutCallouts } from '../lib/map-callout-layout';
import { administrativeAddress } from '../lib/administrative-address';

export default function MapCallouts({ detections, selectedId, onSelect, enabled, labels }) {
  const map = useMap();
  const [view, setView] = useState({ cards: [], visible: 0, zoom: map.getZoom(), width: 0, height: 0 });
  useEffect(() => {
    let frame;
    function update() {
      const size = map.getSize();
      const zoom = map.getZoom();
      const points = detections.map((detection, index) => {
        const pixel = map.latLngToContainerPoint([detection.latitude, detection.longitude]);
        return { id: detection.id, detection, number: index + 1, x: pixel.x, y: pixel.y };
      }).filter(point => point.x >= 0 && point.x <= size.x && point.y >= 0 && point.y <= size.y);
      points.sort((a, b) => Number(b.id === selectedId) - Number(a.id === selectedId) || a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
      const toolbar = map.getContainer().parentElement.querySelector('.map-toolbar');
      const mapBox = map.getContainer().getBoundingClientRect();
      const toolbarBox = toolbar?.getBoundingClientRect();
      const obstacles = toolbarBox ? [{ x: toolbarBox.left - mapBox.left, y: toolbarBox.top - mapBox.top,
        width: toolbarBox.width, height: toolbarBox.height }] : [];
      obstacles.push({ x: size.x - 62, y: size.y - 125, width: 62, height: 125 });
      const cardWidth = size.x < 600 ? 158 : 190;
      const limit = Math.max(1, Math.min(12, Math.floor(size.x * size.y * 0.4 / (cardWidth * 90))));
      const cards = enabled && zoom >= 17 ? layoutCallouts(points, { width: size.x, height: size.y,
        cardWidth, cardHeight: 90, obstacles, limit }) : [];
      setView({ cards, visible: points.length, zoom, width: size.x, height: size.y });
    }
    function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); }
    update();
    map.on('move zoom resize', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(map.getContainer());
    const toolbar = map.getContainer().parentElement.querySelector('.map-toolbar');
    if (toolbar) observer.observe(toolbar);
    return () => { map.off('move zoom resize', schedule); observer.disconnect(); cancelAnimationFrame(frame); };
  }, [map, detections, selectedId, enabled]);

  return createPortal(<div className="map-callouts">
    <svg width={view.width} height={view.height} aria-hidden="true" className="map-callout-lines">
      {view.cards.map(card => <g key={card.id} className={card.id === selectedId ? 'is-selected' : ''}>
        <path d={`M ${card.anchorX} ${card.anchorY} L ${card.endX} ${card.endY}`} />
        <circle cx={card.anchorX} cy={card.anchorY} r="4" />
      </g>)}
    </svg>
    {view.cards.map(card => <button key={card.id} type="button" aria-label={`Xem ${labels[card.detection.class_name] || card.detection.class_name} số ${card.number}`}
      className={`map-callout-card${card.id === selectedId ? ' is-selected' : ''}`} title={administrativeAddress(card.detection)}
      style={{ left: card.x, top: card.y, width: card.width, height: card.height }} onClick={() => onSelect(card.id)}>
      {card.detection.image_url ? <img src={card.detection.image_url} alt="" loading="lazy" /> : <span className="map-callout-no-image">{card.detection.class_name === 'O_ga' ? '🕳' : '⚠'}</span>}
      <span className="map-callout-copy"><strong>#{card.number} {labels[card.detection.class_name] || card.detection.class_name}</strong>
        <span>Tin cậy {Math.round(card.detection.confidence * 100)}%</span>
        <small>{card.detection.admin_ward_name || (card.detection.location_status === 'verified' ? 'Đã xác nhận vị trí' : 'GPS camera')}</small></span>
    </button>)}
    {enabled && view.visible > 0 && <div className="map-callout-hint" role="status">
      {view.zoom < 17 ? 'Phóng to để tự hiện ảnh đối tượng' : `${view.cards.length}/${view.visible} ảnh trong khung nhìn`}
    </div>}
  </div>, map.getContainer().parentElement);
}
