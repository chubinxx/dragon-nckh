import { useEffect, useRef } from 'react';
import { Circle, MapContainer, Marker, TileLayer, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { MapPin } from 'lucide-react';
import { validCoordinates } from '../lib/geo';

const pin = L.divIcon({ className: 'detection-preview-pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 14] });
function SyncLocation({ latitude, longitude }) {
  const map = useMap();
  useEffect(() => { map.panTo([latitude, longitude], { animate: false }); }, [map, latitude, longitude]);
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

export default function DetectionLocationPreview({ latitude, longitude, accuracy, editing, onMove }) {
  const marker = useRef(null);
  if (!validCoordinates(latitude, longitude)) return <div className="detection-map-empty"><MapPin size={26} /><span>Chưa có tọa độ để xem bản đồ</span></div>;
  return <div className={`detection-location-preview${editing ? ' is-editing' : ''}`} role="region" aria-label="Bản đồ xem trước tọa độ đối tượng">
    <MapContainer center={[latitude, longitude]} zoom={17} scrollWheelZoom={false} zoomControl={false} attributionControl>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
      <SyncLocation latitude={latitude} longitude={longitude} />
      <ZoomControl position="bottomleft" />
      {accuracy > 0 && <Circle center={[latitude, longitude]} radius={accuracy} pathOptions={{ color: '#7555de', weight: 1, fillOpacity: 0.12 }} />}
      <Marker ref={marker} position={[latitude, longitude]} icon={pin} draggable={editing} title={editing ? 'Kéo để chỉnh vị trí' : 'Vị trí đối tượng'}
        eventHandlers={{ dragend: () => { const point = marker.current?.getLatLng(); if (point) onMove(point); } }} />
    </MapContainer>
    {editing && <span className="detection-map-edit-hint">Kéo ghim để chỉnh tọa độ</span>}
  </div>;
}
