import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Circle, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { supabase } from '../lib/supabase';
import { validCoordinates } from '../lib/geo';
import { useAuth } from '../context/AuthContext';
import './Scan.css';
import MapCallouts from './MapCallouts';
import './Map.css';
import DetectionEditor from '../components/DetectionEditor';
import '../pages/Records.css';
import AdministrativeFilter from '../components/AdministrativeFilter';
import { matchesAdministration } from '../lib/administrative-address';

const LABELS = { O_ga: 'Ổ gà', Nut_luoi: 'Nứt lưới', Nut_Doc: 'Nứt dọc', Nut_Mang: 'Nứt mảng', Nut_Ngang: 'Nứt ngang', Loi: 'Lồi' };
const icons = {};
function iconFor(detection, number, selected) {
  const verified = detection.location_status === 'verified';
  const key = `${detection.class_name}-${verified}-${number}-${selected}`;
  icons[key] ??= L.divIcon({
    html: `<div class="road-marker-hit${selected ? ' is-selected' : ''}"><div class="road-marker road-marker--${verified ? 'verified' : 'approximate'}">${number}</div></div>`,
    className: 'road-marker-icon', iconSize: [48, 48], iconAnchor: [24, 24],
  });
  return icons[key];
}

function FitDetections({ detections, fitKey, focusId }) {
  const map = useMap();
  const fitted = useRef(null);
  useEffect(() => {
    if (fitted.current !== fitKey && detections.length) {
      const focus = detections.find(d => d.id === focusId);
      if (focus) map.setView([focus.latitude, focus.longitude], 18);
      else map.fitBounds(detections.map(d => [d.latitude, d.longitude]), { paddingTopLeft: [55, 290], paddingBottomRight: [55, 70], maxZoom: 18 });
      fitted.current = fitKey;
    }
  }, [map, detections, fitKey, focusId]);
  return null;
}

function ObservationMarker({ detection: d, number, selected, onSelect }) {
  return <>
    {d.location_status !== 'verified' && d.gps_accuracy_m > 0 && <Circle center={[d.latitude, d.longitude]} radius={d.gps_accuracy_m} pathOptions={{ color: '#b36a11', fillOpacity: 0.08, weight: 1 }} />}
    <Marker position={[d.latitude, d.longitude]} icon={iconFor(d, number, selected)}
      title={`#${number} ${LABELS[d.class_name] || d.class_name} · ${Math.round(d.confidence * 100)}%`}
      zIndexOffset={selected ? 1000 : 0} eventHandlers={{ click: () => onSelect(d.id) }} />
  </>;
}

function MapViewport({ selected }) {
  const map = useMap();
  useEffect(() => {
    let frame;
    function resize() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        map.invalidateSize({ pan: false });
        if (selected) map.panInside([selected.latitude, selected.longitude], {
          paddingTopLeft: [Math.min(290, map.getSize().x * .4), Math.min(300, map.getSize().y * .4)],
          paddingBottomRight: [55, 60], animate: false,
        });
      });
    }
    const observer = new ResizeObserver(resize);
    observer.observe(map.getContainer());
    resize();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [map, selected]);
  return null;
}

export default function MapPage() {
  const [detections, setDetections] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [objectFilter, setObjectFilter] = useState('all');
  const [showPhotos, setShowPhotos] = useState(true);
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get('detection'));
  const [fitKey, setFitKey] = useState(0);
  const [administration, setAdministration] = useState({ province: '', ward: '', search: '' });
  const { profile, user } = useAuth();
  const fetchDetections = useCallback(async () => {
    if (!supabase || !user || !profile) return;
    setLoading(true);
    try {
      let query = supabase.from('detections').select('*, custom_users(username)').order('created_at', { ascending: false });
      if (profile.role !== 'admin') query = query.eq('user_id', user.id);
      const { data, error: queryError } = await query;
      if (queryError) throw queryError;
      setDetections(data || []); setError('');
    } catch (failure) { setError(`Không tải được bản đồ: ${failure.message}`); }
    finally { setLoading(false); }
  }, [user, profile]);

  useEffect(() => {
    if (!supabase || !user) return;
    void fetchDetections();
    // Evidence photos can be inline JPEGs. Reload on entry, after edits, or via
    // the refresh button, rather than downloading every photo every 10 seconds.
  }, [fetchDetections, user, profile]);

  const located = detections.filter(d => validCoordinates(d.latitude, d.longitude)
    && !(d.latitude === 0 && d.longitude === 0 && !d.gps_timestamp));
  const classNames = [...new Set(['O_ga', 'Nut_luoi', ...located.map(d => d.class_name)])];
  const visible = located.filter(d => (objectFilter === 'all' || d.class_name === objectFilter)
    && matchesAdministration(d, administration)
    && (filter === 'all' || (d.location_status === 'verified' ? 'verified' : 'approximate') === filter));
  const selected = visible.find(d => d.id === selectedId) || null;
  return <main className={`map-page${selected ? ' has-detail-panel' : ''}`}>
    <div className="map-toolbar">
      <h1>Bản đồ hư hỏng</h1>
      {!user ? <Link to="/auth">Đăng nhập để xem dữ liệu quét</Link> : <>
        <p>{visible.length} vị trí · {located.filter(d => d.location_status === 'verified').length} đã xác nhận</p>
        <details className="map-area-filter"><summary>Lọc tỉnh / thành, xã / phường{administration.province || administration.ward || administration.search ? ' · đang lọc' : ''}</summary>
          <AdministrativeFilter value={administration} onChange={value => { setAdministration(value); setSelectedId(null); setFitKey(old => old + 1); }} />
        </details>
        <label>Loại hư hỏng<select aria-label="Loại hư hỏng" value={objectFilter} onChange={event => { setObjectFilter(event.target.value); setSelectedId(null); setFitKey(old => old + 1); }}>
          <option value="all">Tất cả đối tượng ({located.length})</option>
          {classNames.map(name => <option key={name} value={name}>{LABELS[name] || name} ({located.filter(d => d.class_name === name).length})</option>)}
        </select></label>
        <select aria-label="Trạng thái vị trí" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">Tất cả vị trí</option><option value="approximate">GPS quan sát</option><option value="verified">Đã xác nhận trên bản đồ</option>
        </select>
        <p>🟠 GPS camera · 🟢 Đã xác nhận lại</p>
        <label className="map-photo-toggle"><input type="checkbox" checked={showPhotos} onChange={event => setShowPhotos(event.target.checked)} /> Tự hiện ảnh khi zoom gần</label>
        <button onClick={() => setFitKey(old => old + 1)} disabled={!visible.length}>Xem toàn bộ điểm</button>
        <button onClick={fetchDetections} disabled={loading}>{loading ? 'Đang tải…' : 'Làm mới dữ liệu'}</button>
        {!supabase && <p>Chưa cấu hình database.</p>}
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
    <MapContainer center={[21.0285, 105.8542]} zoom={13} style={{ height: '100%', width: '100%' }} zoomControl={false}>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
      <ZoomControl position="bottomright" />
      <MapViewport selected={selected} />
      <FitDetections detections={visible} fitKey={fitKey} focusId={selectedId} />
      {visible.map((d, index) => <ObservationMarker key={d.id} detection={d} number={index + 1} selected={selectedId === d.id}
        onSelect={setSelectedId} />)}
      <MapCallouts detections={visible} selectedId={selectedId} onSelect={setSelectedId} enabled={showPhotos} labels={LABELS} />
    </MapContainer>
    <DetectionEditor detection={selected} canEdit={profile?.role === 'admin'} userId={user?.id} onClose={() => setSelectedId(null)} showMapLink={false}
      onSaved={updated => setDetections(old => old.map(record => record.id === updated.id ? updated : record))} />
  </main>;
}
