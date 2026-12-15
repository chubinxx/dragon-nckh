import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Image as ImageIcon, MapPin, Pencil, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { CLASS_LABELS, SEVERITY_LABELS, REVIEW_LABELS } from '../lib/detection-labels';
import { validCoordinates } from '../lib/geo';
import { administrativeAddress, ADMIN_STATUS } from '../lib/administrative-address';
import DetectionLocationPreview from './DetectionLocationPreview';
import './DetectionPanel.css';

const draftFor = record => ({ class_name: record.class_name, severity: record.severity || 'unknown',
  review_status: record.review_status || 'unreviewed', notes: record.notes || '', address_detail: record.address_detail || '',
  latitude: record.latitude ?? '', longitude: record.longitude ?? '' });

function DetectionDetails({ detection, canEdit, userId, onSaved, onClose, showMapLink }) {
  const [draft, setDraft] = useState(() => draftFor(detection));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [expandedPhoto, setExpandedPhoto] = useState(false);
  const [confirmLocation, setConfirmLocation] = useState(detection.location_status === 'verified');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function field(name, value) { setDraft(old => ({ ...old, [name]: value })); setMessage(''); }
  const latitude = draft.latitude === '' ? null : Number(draft.latitude);
  const longitude = draft.longitude === '' ? null : Number(draft.longitude);
  const located = validCoordinates(latitude, longitude);
  const moved = latitude !== detection.latitude || longitude !== detection.longitude;

  async function save(event) {
    event.preventDefault(); setError(''); setMessage('');
    const empty = draft.latitude === '' && draft.longitude === '';
    if (!empty && !located) { setError('Nhập đủ cặp tọa độ hợp lệ hoặc để trống cả hai.'); return; }
    setBusy(true);
    try {
      const patch = { ...draft, latitude, longitude };
      if (moved || confirmLocation !== (detection.location_status === 'verified')) Object.assign(patch, {
        location_status: empty ? 'unavailable' : confirmLocation ? 'verified' : 'approximate',
        location_source: moved ? 'manual' : detection.location_source || 'camera_gps',
        location_verified_at: empty || !confirmLocation ? null : new Date().toISOString(), location_verified_by: empty || !confirmLocation ? null : userId,
      });
      const { data, error: failure } = await supabase.from('detections').update(patch).eq('id', detection.id).select('*,custom_users(username)');
      if (failure) throw failure;
      if (!data?.length) throw new Error('Bạn không có quyền sửa bản ghi này hoặc phiên đăng nhập đã hết hạn.');
      await onSaved(data[0]);
      if (mounted.current) { setDraft(draftFor(data[0])); setMessage('Đã lưu thay đổi.'); }
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(false); }
  }

  return <div className="detection-panel-content">
    <figure className="detection-evidence">
      {detection.image_url ? <button type="button" className={`evidence-photo-button${expandedPhoto ? ' is-expanded' : ''}`} aria-label="Phóng to ảnh minh chứng" aria-expanded={expandedPhoto} onClick={() => setExpandedPhoto(old => !old)}>
        <img src={detection.image_url} alt={`Ảnh minh chứng ${CLASS_LABELS[detection.class_name] || detection.class_name}`} />
        <span className="evidence-expand"><ArrowUpRight size={14} />{expandedPhoto ? 'Thu gọn ảnh' : 'Phóng to ảnh'}</span>
      </button> : <div className="detection-no-photo"><ImageIcon size={32} /><span>Chưa có ảnh minh chứng</span></div>}
      <figcaption><span className={`severity-pill severity-${detection.severity || 'unknown'}`}>{SEVERITY_LABELS[detection.severity] || 'Chưa đánh giá'}</span>
        <span className="confidence-pill">Tin cậy {Math.round(detection.confidence * 100)}%</span></figcaption>
    </figure>

    <section className="detection-section"><h3>Thông tin ghi nhận</h3><dl className="detection-facts">
      <div><dt>Thời điểm</dt><dd>{new Date(detection.captured_at || detection.created_at).toLocaleString('vi-VN')}</dd></div>
      <div><dt>Người ghi nhận</dt><dd>{detection.custom_users?.username || 'Thành viên'}</dd></div>
      <div><dt>Kiểm duyệt</dt><dd>{REVIEW_LABELS[detection.review_status] || 'Chờ kiểm tra'}</dd></div>
      <div><dt>Lần quan sát</dt><dd>{detection.observation_count || 1}</dd></div>
    </dl>{detection.notes && <p className="detection-notes">{detection.notes}</p>}</section>

    <section className="detection-section"><h3><MapPin size={17} />Vị trí đối tượng</h3>
      <p className="detection-address">{administrativeAddress(detection) || 'Chưa xác định địa chỉ'}</p>
      <p className="detection-location-status">{ADMIN_STATUS[detection.admin_status] || 'Chưa xác định địa phận'}</p>
      <DetectionLocationPreview latitude={latitude} longitude={longitude} editing={canEdit && editing && !busy}
        accuracy={moved || detection.location_status === 'verified' ? null : detection.gps_accuracy_m}
        onMove={point => { setDraft(old => ({ ...old, latitude: point.lat.toFixed(7), longitude: point.lng.toFixed(7) })); setMessage(''); }} />
      {located && <div className="detection-coordinate"><span>{latitude.toFixed(7)}, {longitude.toFixed(7)}</span>
        <span>{moved ? 'Bản xem trước · chưa lưu' : detection.location_status === 'verified' ? 'Đã xác nhận vị trí' : detection.location_source === 'manual' ? 'Vị trí nhập thủ công' : 'GPS tại camera'}</span></div>}
      <p className="detection-help">{located ? 'GPS camera chưa phải vị trí khảo sát chính xác của hư hỏng. Cần kiểm tra lại trên thực địa.' : 'Chưa có tọa độ hợp lệ để hiển thị bản đồ. Admin có thể bổ sung sau khi xác minh.'}</p>
      {located && showMapLink && <Link className="detection-map-link" to={`/map?detection=${detection.id}`} onClick={onClose}>Mở trên bản đồ lớn<ArrowUpRight size={15} /></Link>}
    </section>

    {canEdit && <section className="detection-section detection-edit-section">
      <button type="button" className="detection-edit-toggle" aria-expanded={editing} onClick={() => setEditing(old => !old)}><Pencil size={16} />{editing ? 'Thu gọn chỉnh sửa' : 'Chỉnh sửa ghi nhận'}<span>{editing ? '−' : '+'}</span></button>
      {editing && <form onSubmit={save} className="record-form">
        <fieldset disabled={busy}>
          <label>Loại hư hỏng<select value={draft.class_name} onChange={e => field('class_name', e.target.value)}>{Object.entries(CLASS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <div className="coordinate-fields"><label>Mức độ<select value={draft.severity} onChange={e => field('severity', e.target.value)}>{Object.entries(SEVERITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Kiểm duyệt<select value={draft.review_status} onChange={e => field('review_status', e.target.value)}>{Object.entries(REVIEW_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
          <div className="coordinate-fields"><label>Vĩ độ<input type="number" step="any" min="-90" max="90" value={draft.latitude} onChange={e => field('latitude', e.target.value)} /></label>
            <label>Kinh độ<input type="number" step="any" min="-180" max="180" value={draft.longitude} onChange={e => field('longitude', e.target.value)} /></label></div>
          <p className="detection-help">Kéo ghim trên bản đồ xem trước hoặc nhập tọa độ. Khi lưu, địa phận sẽ được tính lại và tên đường cũ được xóa nếu vị trí thay đổi.</p>
          <label className="detection-confirm-location"><input type="checkbox" checked={confirmLocation} onChange={e => setConfirmLocation(e.target.checked)} />Đã kiểm tra vị trí trên bản đồ</label>
          <label>Tên đường / vị trí mô tả<input maxLength={500} value={draft.address_detail} onChange={e => field('address_detail', e.target.value)} placeholder="Bổ sung sau khi kiểm tra thực tế" /></label>
          <label>Ghi chú<textarea rows={3} maxLength={2000} value={draft.notes} onChange={e => field('notes', e.target.value)} placeholder="Thông tin kiểm tra thực tế…" /></label>
        </fieldset>
        {error && <p role="alert" className="feedback-error">{error}</p>}
        {message && <p role="status" className="feedback-success"><Check size={15} />{message}</p>}
        <footer><button className="btn btn-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button></footer>
      </form>}
    </section>}

    {detection.is_demo && <section className="detection-section"><h3>Nguồn dữ liệu demo</h3><p>{detection.dataset_name} · {detection.source_video}</p>
      {Number.isFinite(detection.source_frame_time_s) && <p>Khung hình tại {detection.source_frame_time_s.toFixed(2)} giây</p>}</section>}
    {detection.admin_boundary_version && <details className="detection-source"><summary>Nguồn địa giới tham khảo</summary><p><a href="https://github.com/thanglequoc/vietnamese-provinces-database" target="_blank" rel="noreferrer">Vietnamese Provinces Database</a> · {detection.admin_boundary_version}. Không thay thế xác nhận địa giới của cơ quan có thẩm quyền.</p></details>}
  </div>;
}

export default function DetectionEditor({ detection, canEdit, userId, onClose, onSaved, showMapLink = true }) {
  const [retained, setRetained] = useState(detection);
  const closeButton = useRef(null);
  const close = useRef(onClose);
  const restoreFocus = useRef(null);
  const titleId = useId();
  const open = !!detection;
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    if (detection) { setRetained(detection); return; }
    const timer = setTimeout(() => setRetained(null), 320);
    return () => clearTimeout(timer);
  }, [detection]);
  useEffect(() => {
    if (!open) return;
    const mobile = window.matchMedia('(max-width: 760px)');
    const previous = document.body.style.overflow;
    function sync() { document.body.style.overflow = mobile.matches ? 'hidden' : previous; }
    sync(); mobile.addEventListener('change', sync);
    return () => { mobile.removeEventListener('change', sync); document.body.style.overflow = previous; };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    restoreFocus.current = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    function keydown(event) { if (event.key === 'Escape') { event.preventDefault(); close.current(); } }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (restoreFocus.current?.isConnected) restoreFocus.current.focus({ preventScroll: true });
    };
  }, [open]);
  return createPortal(<aside className={`detection-panel${open ? ' is-open' : ''}`} role="dialog" aria-modal="false"
    aria-labelledby={titleId} aria-hidden={!open} inert={!open} data-detection-id={retained?.id}
    onTransitionEnd={event => { if (event.target === event.currentTarget && !open) setRetained(null); }}>
    <header className="detection-panel-header"><div><p>CHI TIẾT GHI NHẬN</p><h2 id={titleId}>{retained ? CLASS_LABELS[retained.class_name] || retained.class_name : 'Chi tiết đối tượng'}</h2></div>
      <button ref={closeButton} type="button" className="detection-panel-close" aria-label="Đóng chi tiết" onClick={onClose}><X size={21} /></button></header>
    {retained && <DetectionDetails key={retained.id} detection={retained} canEdit={canEdit} userId={userId} onSaved={onSaved} onClose={onClose} showMapLink={showMapLink} />}
  </aside>, document.body);
}
