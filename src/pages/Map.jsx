import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Circle, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import { supabase } from '../lib/supabase';
import { validCoordinates } from '../lib/geo';
import { useAuth } from '../context/AuthContext';
import './Scan.css';
import MapCallouts from './MapCallouts';
import './Map.css';
import AdministrativeFilter from '../components/AdministrativeFilter';
import { administrativeAddress, ADMIN_STATUS, matchesAdministration } from '../lib/administrative-address';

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

function ObservationMarker({ detection: d, number, selected, onSelect, onClose, user, profile, onSaved, onError }) {
  const marker = useRef(null);
  useEffect(() => { if (selected) marker.current?.openPopup(); }, [selected]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ lat: '', lng: '' });
  const [saving, setSaving] = useState(false);
  const canEdit = !!user && profile?.role === 'admin';
  const verified = d.location_status === 'verified';
  const latitude = editing && draft.lat !== '' ? Number(draft.lat) : d.latitude;
  const longitude = editing && draft.lng !== '' ? Number(draft.lng) : d.longitude;
  const position = validCoordinates(latitude, longitude) ? [latitude, longitude] : [d.latitude, d.longitude];

  async function save() {
    if (!draft.lat.trim() || !draft.lng.trim() || !validCoordinates(Number(draft.lat), Number(draft.lng))) {
      onError('Tọa độ không hợp lệ.'); return;
    }
    setSaving(true);
    try {
      let query = supabase.from('detections').update({
        latitude: Number(draft.lat), longitude: Number(draft.lng), location_source: 'manual',
        location_status: 'verified', location_verified_at: new Date().toISOString(), location_verified_by: user.id,
      }).eq('id', d.id);
      if (profile?.role !== 'admin') query = query.eq('user_id', user.id);
      const { data, error } = await query.select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Không có bản ghi nào được cập nhật.');
      setEditing(false); onError(''); onSaved();
    } catch (error) { onError(`Không lưu được vị trí: ${error.message}`); }
    finally { setSaving(false); }
  }

  return <>
    {!verified && d.gps_accuracy_m > 0 && <Circle center={[d.latitude, d.longitude]} radius={d.gps_accuracy_m} pathOptions={{ color: '#b36a11', fillOpacity: 0.08, weight: 1 }} />}
    <Marker ref={marker} position={position} icon={iconFor(d, number, selected)} draggable={editing}
      title={`#${number} ${LABELS[d.class_name] || d.class_name} · ${Math.round(d.confidence * 100)}%`}
      zIndexOffset={selected ? 1000 : 0} eventHandlers={{ click: () => onSelect(d.id), popupclose: () => onClose(d.id), dragend: event => {
      const point = event.target.getLatLng(); setDraft({ lat: point.lat.toFixed(7), lng: point.lng.toFixed(7) });
      event.target.openPopup();
    } }}>
      <Popup><div className="map-popup">
        {d.image_url && <img src={d.image_url} alt={LABELS[d.class_name] || d.class_name} />}
        <h3>#{number} {LABELS[d.class_name] || d.class_name}</h3>
        <p className="administrative-address"><b>{administrativeAddress(d) || 'Chưa xác định địa chỉ'}</b><br />{ADMIN_STATUS[d.admin_status] || 'Chưa xác định địa phận'}</p>
        {d.is_demo && <p><b>Dữ liệu demo · {d.dataset_name}</b><br />{d.source_video} · {d.source_frame_time_s?.toFixed(2)} giây<br />GPS {d.gps_method} · khoảng mẫu {d.gps_gap_s} giây</p>}
        <p>Tin cậy {Math.round(d.confidence * 100)}% · {d.observation_count || 1} lần quan sát</p>
        <p><b>{verified ? 'Đã xác nhận lại trên bản đồ' : 'Vị trí camera — cần xác nhận'}</b></p>
        <p>{d.latitude.toFixed(6)}, {d.longitude.toFixed(6)}</p>
        {!verified && <p>GPS báo cáo {d.gps_accuracy_m ? `±${Math.round(d.gps_accuracy_m)} m` : 'chưa rõ sai số'}. Vòng tròn chưa tính khoảng cách từ camera tới hư hỏng.</p>}
        <p>Chụp: {new Date(d.captured_at || d.created_at).toLocaleString('vi-VN')}</p>
        {profile?.role === 'admin' && <p>Người ghi nhận: {d.custom_users?.username || 'Chưa rõ'}</p>}
        {canEdit && !editing && <button onClick={() => { setDraft({ lat: String(d.latitude), lng: String(d.longitude) }); setEditing(true); }}>Chỉnh / xác nhận vị trí</button>}
        {editing && <>
          <p>Kéo marker tới hư hỏng hoặc nhập tọa độ đã kiểm tra.</p>
          <label>Vĩ độ<input aria-label="Vĩ độ xác nhận" value={draft.lat} onChange={e => setDraft(old => ({ ...old, lat: e.target.value }))} /></label>
          <label>Kinh độ<input aria-label="Kinh độ xác nhận" value={draft.lng} onChange={e => setDraft(old => ({ ...old, lng: e.target.value }))} /></label>
          <button disabled={saving} onClick={save}>{saving ? 'Đang lưu…' : 'Lưu vị trí đã kiểm tra'}</button>
          <button disabled={saving} onClick={() => setEditing(false)}>Hủy</button>
        </>}
      </div></Popup>
    </Marker>
  </>;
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
  return <main className="map-page">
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
      <FitDetections detections={visible} fitKey={fitKey} focusId={selectedId} />
      {visible.map((d, index) => <ObservationMarker key={d.id} detection={d} number={index + 1} selected={selectedId === d.id}
        onSelect={setSelectedId} onClose={id => setSelectedId(current => current === id ? null : current)}
        user={user} profile={profile} onSaved={fetchDetections} onError={setError} />)}
      <MapCallouts detections={visible} selectedId={selectedId} onSelect={setSelectedId} enabled={showPhotos} labels={LABELS} />
    </MapContainer>
  </main>;
}
