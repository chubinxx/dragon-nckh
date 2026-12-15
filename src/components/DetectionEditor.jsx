import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { CLASS_LABELS, SEVERITY_LABELS, REVIEW_LABELS } from '../lib/detection-labels';
import { validCoordinates } from '../lib/geo';
import { administrativeAddress, ADMIN_STATUS } from '../lib/administrative-address';

export default function DetectionEditor({ detection, canEdit, userId, onClose, onSaved }) {
  const dialog = useRef(null);
  const [draft, setDraft] = useState({ class_name: detection.class_name, severity: detection.severity || 'unknown',
    review_status: detection.review_status || 'unreviewed', notes: detection.notes || '', address_detail: detection.address_detail || '',
    latitude: detection.latitude ?? '', longitude: detection.longitude ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  function field(name, value) { setDraft(old => ({ ...old, [name]: value })); }
  async function save(event) {
    event.preventDefault(); setError('');
    const empty = draft.latitude === '' && draft.longitude === '';
    if (!empty && (draft.latitude === '' || draft.longitude === '' || !validCoordinates(Number(draft.latitude), Number(draft.longitude)))) {
      setError('Nhập đủ cặp tọa độ hợp lệ hoặc để trống cả hai.'); return;
    }
    setBusy(true);
    try {
      const latitude = empty ? null : Number(draft.latitude);
      const longitude = empty ? null : Number(draft.longitude);
      const changed = latitude !== detection.latitude || longitude !== detection.longitude;
      const patch = { ...draft, latitude, longitude };
      if (changed) Object.assign(patch, { location_status: empty ? 'unavailable' : 'verified', location_source: 'manual',
        location_verified_at: empty ? null : new Date().toISOString(), location_verified_by: empty ? null : userId });
      const { data, error: failure } = await supabase.from('detections').update(patch).eq('id', detection.id).select('id');
      if (failure) throw failure;
      if (!data?.length) throw new Error('Bạn không có quyền sửa bản ghi này hoặc phiên đăng nhập đã hết hạn.');
      onSaved(); onClose();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="record-dialog" aria-labelledby="record-detail-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><div><p className="eyebrow">CHI TIẾT GHI NHẬN</p><h2 id="record-detail-title">{CLASS_LABELS[detection.class_name] || detection.class_name}</h2></div>
      <button type="button" className="icon-button" aria-label="Đóng chi tiết" disabled={busy} onClick={onClose}>×</button></header>
    <div className="record-detail">
      <div className="record-detail-photo">{detection.image_url ? <img src={detection.image_url} alt="Ảnh minh chứng hư hỏng mặt đường" /> : <p>Chưa có ảnh minh chứng</p>}
        <p>Tin cậy {Math.round(detection.confidence * 100)}% · {new Date(detection.captured_at || detection.created_at).toLocaleString('vi-VN')}</p>
        <p>Ghi nhận bởi {detection.custom_users?.username || 'Thành viên'}</p>
        <p className="administrative-address"><b>{administrativeAddress(detection) || 'Chưa xác định địa chỉ'}</b></p>
        <p>{ADMIN_STATUS[detection.admin_status] || 'Chưa xác định địa phận'}. Địa phận tự tính lại khi sửa tọa độ.</p>
        {detection.admin_boundary_version && <details><summary>Nguồn địa giới tham khảo</summary><p><a href="https://github.com/thanglequoc/vietnamese-provinces-database" target="_blank" rel="noreferrer">Vietnamese Provinces Database</a> · {detection.admin_boundary_version}. Không thay thế xác nhận địa giới của cơ quan có thẩm quyền.</p></details>}
      </div>
      <form onSubmit={save} className="record-form">
        <fieldset disabled={!canEdit || busy}>
          <label>Loại hư hỏng<select value={draft.class_name} onChange={e => field('class_name', e.target.value)}>{Object.entries(CLASS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Mức độ<select value={draft.severity} onChange={e => field('severity', e.target.value)}>{Object.entries(SEVERITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Kiểm duyệt<select value={draft.review_status} onChange={e => field('review_status', e.target.value)}>{Object.entries(REVIEW_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <div className="coordinate-fields"><label>Vĩ độ<input type="number" step="any" min="-90" max="90" value={draft.latitude} onChange={e => field('latitude', e.target.value)} /></label>
            <label>Kinh độ<input type="number" step="any" min="-180" max="180" value={draft.longitude} onChange={e => field('longitude', e.target.value)} /></label></div>
          <label>Ghi chú<textarea rows={3} maxLength={2000} value={draft.notes} onChange={e => field('notes', e.target.value)} placeholder="Thông tin kiểm tra thực tế…" /></label>
          <label>Tên đường / vị trí mô tả<input maxLength={500} value={draft.address_detail} onChange={e => field('address_detail', e.target.value)} placeholder="Bổ sung sau khi kiểm tra thực tế" /></label>
        </fieldset>
        <p className="muted">{validCoordinates(detection.latitude, detection.longitude) ? 'GPS ghi nhận tại camera. Chỉnh tọa độ sau khi kiểm tra vị trí hư hỏng.' : 'Chưa có tọa độ. Admin có thể bổ sung sau khi xác minh.'}</p>
        {error && <p role="alert" className="feedback-error">{error}</p>}
        <footer>{canEdit && <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>}
          {validCoordinates(detection.latitude, detection.longitude) && <Link className="btn btn-secondary" to={`/map?detection=${detection.id}`} onClick={onClose}>Xem trên bản đồ</Link>}</footer>
      </form>
    </div>
  </dialog>;
}
