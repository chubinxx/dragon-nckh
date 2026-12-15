import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, Search, SlidersHorizontal, MapPin, Image as ImageIcon } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { CLASS_LABELS, SEVERITY_LABELS, REVIEW_LABELS } from '../lib/detection-labels';
import { validCoordinates } from '../lib/geo';
import DetectionEditor from '../components/DetectionEditor';
import { detectFrame } from '../lib/detection-api';
import { reserveFrame } from '../lib/scan-policy';
import './Records.css';
import AdministrativeFilter from '../components/AdministrativeFilter';
import { administrativeAddress, ADMIN_STATUS, matchesAdministration, normalizeSearch } from '../lib/administrative-address';

export default function History() {
  const { profile, user } = useAuth();
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [location, setLocation] = useState('all');
  const [dates, setDates] = useState({ start: '', end: '' });
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [checked, setChecked] = useState([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [administration, setAdministration] = useState({ province: '', ward: '', search: '' });
  const fetchRecords = useCallback(async () => {
    if (!supabase || !user) return;
    setLoading(true);
    try {
      let request = supabase.from('detections').select('*, custom_users(username)').order('created_at', { ascending: false }).limit(1000);
      if (profile.role !== 'admin') request = request.eq('user_id', user.id);
      const { data, error: failure } = await request;
      if (failure) throw failure;
      setRecords(data || []); setError('');
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [user, profile]);
  useEffect(() => { void fetchRecords(); }, [fetchRecords]);
  const filtered = useMemo(() => records.filter(record => {
    const located = validCoordinates(record.latitude, record.longitude);
    const text = normalizeSearch([CLASS_LABELS[record.class_name], record.class_name, record.custom_users?.username, record.notes, record.id, administrativeAddress(record)].join(' '));
    const day = new Date(record.created_at).toLocaleDateString('en-CA');
    return (kind === 'all' || record.class_name === kind) && (severity === 'all' || record.severity === severity)
      && (location === 'all' || (location === 'located' ? located : !located))
      && (!dates.start || day >= dates.start) && (!dates.end || day <= dates.end)
      && matchesAdministration(record, administration)
      && (!query.trim() || text.includes(normalizeSearch(query)));
  }), [records, kind, severity, location, dates, query, administration]);
  const locatedCount = records.filter(r => validCoordinates(r.latitude, r.longitude)).length;
  const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
  const safePage = Math.min(page, pageCount);
  const checkedVisible = filtered.filter(record => checked.includes(record.id));
  function toggle(id) { setChecked(old => old.includes(id) ? old.filter(value => value !== id) : [...old, id]); }
  async function deleteChecked() {
    if (!checkedVisible.length || !window.confirm(`Xóa vĩnh viễn ${checkedVisible.length} ghi nhận đã chọn?`)) return;
    setBatchBusy(true); setError(''); setMessage('');
    try {
      const { data, error: failure } = await supabase.from('detections').delete().in('id', checkedVisible.map(r => r.id)).select('id');
      if (failure) throw failure;
      if (data?.length !== checkedVisible.length) throw new Error('Một số ghi nhận chưa được xóa. Kiểm tra lại quyền và danh sách.');
      setChecked([]); setMessage(`Đã xóa ${data.length} ghi nhận.`); await fetchRecords();
    } catch (failure) { setError(failure.message); }
    finally { setBatchBusy(false); }
  }
  async function reevaluate() {
    const chosen = checkedVisible.filter(r => r.image_url);
    if (!chosen.length || chosen.length > 10) { setError('Chọn từ 1 đến 10 ghi nhận có ảnh để nhận diện lại.'); return; }
    if (!window.confirm(`Gửi ${chosen.length} ảnh tới model để nhận diện lại? Các lượt này dùng quota GPU.`)) return;
    setBatchBusy(true); setError(''); let updated = 0;
    try {
      for (const record of chosen) {
        reserveFrame(localStorage);
        const response = await fetch(record.image_url);
        if (!response.ok) throw new Error('Không tải được ảnh minh chứng.');
        const result = await detectFrame({ blob: await response.blob(), sessionId: crypto.randomUUID(), capturedAt: Date.now(), confidence: 0.4 });
        const best = result.detections.reduce((found, next) => !found || next.confidence > found.confidence ? next : found, null);
        if (best) {
          const { data, error: failure } = await supabase.from('detections').update({ class_name: best.class_name, confidence: best.confidence }).eq('id', record.id).select('id');
          if (failure) throw failure;
          if (!data?.length) throw new Error('Không có quyền cập nhật bản ghi.');
          updated++;
        }
        setMessage(`Đã cập nhật ${updated}/${chosen.length} ghi nhận.`);
      }
    } catch (failure) { setError(`Đã cập nhật ${updated} ghi nhận. ${failure.message}`); }
    finally { setBatchBusy(false); await fetchRecords(); }
  }
  function changeFilter(setter, value) { setter(value); setPage(1); }
  function exportCSV() {
    const columns = ['ID', 'Loại hư hỏng', 'Tin cậy', 'Mức độ', 'Vĩ độ', 'Kinh độ', 'Ngày ghi nhận', 'Người ghi nhận', 'Ghi chú', 'Mã tỉnh', 'Tỉnh / thành', 'Mã xã', 'Xã / phường', 'Địa chỉ', 'Trạng thái địa phận', 'Phiên bản địa giới'];
    const rows = filtered.map(r => [r.id, CLASS_LABELS[r.class_name] || r.class_name, r.confidence, SEVERITY_LABELS[r.severity], r.latitude, r.longitude, r.created_at, r.custom_users?.username, r.notes, r.admin_province_code, r.admin_province_name, r.admin_ward_code, r.admin_ward_name, administrativeAddress(r), ADMIN_STATUS[r.admin_status], r.admin_boundary_version]);
    const escape = value => '"' + String(value ?? '').replaceAll('"', '""').replace(/^[=+@-]/, "'$&") + '"';
    const blob = new Blob(['\uFEFF' + [columns, ...rows].map(row => row.map(escape).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'roadguard-ghi-nhan.csv'; link.click(); URL.revokeObjectURL(url);
  }
  return <main className={`records-page${selected ? ' has-detail-panel' : ''}`}>
    <header className="records-header"><div><p className="eyebrow">ROADGUARD / DỮ LIỆU KHẢO SÁT</p><h1>{profile?.role === 'admin' ? 'Quản lý ghi nhận' : 'Lịch sử khảo sát'}</h1><p className="muted">Xem ảnh, kiểm tra vị trí và cập nhật thông tin hư hỏng.</p></div>
      <div className="header-actions"><button className="btn btn-secondary" onClick={fetchRecords} disabled={loading}><RefreshCw size={18} />{loading ? 'Đang tải' : 'Làm mới'}</button><button className="btn btn-primary" onClick={exportCSV} disabled={!filtered.length}><Download size={18} />Xuất CSV</button></div></header>
    <section className="record-metrics" aria-label="Thống kê ghi nhận"><div><span>Tổng ghi nhận</span><strong>{records.length}</strong></div><div><span>Có vị trí trên bản đồ</span><strong>{locatedCount}</strong></div><div><span>Cần bổ sung vị trí</span><strong>{records.length - locatedCount}</strong></div></section>
    <section className="records-filters"><label className="search-field"><Search size={18} /><input aria-label="Tìm ghi nhận" placeholder="Tìm loại hư hỏng, người ghi nhận, ghi chú…" value={query} onChange={e => changeFilter(setQuery, e.target.value)} /></label>
      <AdministrativeFilter value={administration} onChange={value => changeFilter(setAdministration, value)} />
      <div className="filter-grid"><label>Loại hư hỏng<select value={kind} onChange={e => changeFilter(setKind, e.target.value)}><option value="all">Tất cả đối tượng</option>{Object.entries(CLASS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Mức độ<select value={severity} onChange={e => changeFilter(setSeverity, e.target.value)}><option value="all">Tất cả mức độ</option>{Object.entries(SEVERITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Vị trí<select value={location} onChange={e => changeFilter(setLocation, e.target.value)}><option value="all">Tất cả vị trí</option><option value="located">Đã có tọa độ</option><option value="missing">Chưa có tọa độ</option></select></label>
        <label>Từ ngày<input type="date" value={dates.start} onChange={e => changeFilter(setDates, { ...dates, start: e.target.value })} /></label><label>Đến ngày<input type="date" value={dates.end} onChange={e => changeFilter(setDates, { ...dates, end: e.target.value })} /></label></div>
    </section>
    {error && <p className="feedback-error" role="alert">{error}</p>}
    {message && <p className="feedback-success" role="status">{message}</p>}
    {profile?.role === 'admin' && <div className="batch-actions"><label><input type="checkbox" checked={filtered.length > 0 && checkedVisible.length === filtered.length} onChange={e => setChecked(e.target.checked ? filtered.map(r => r.id) : [])} />Chọn các kết quả ({checkedVisible.length})</label>
      <button className="btn btn-secondary" disabled={batchBusy || !checkedVisible.length} onClick={reevaluate}>Nhận diện lại</button><button className="btn btn-secondary" disabled={batchBusy || !checkedVisible.length} onClick={deleteChecked}>Xóa đã chọn</button></div>}
    <div className="list-caption"><span><SlidersHorizontal size={16} /> {filtered.length} ghi nhận phù hợp</span><button onClick={() => { setKind('all'); setSeverity('all'); setLocation('all'); setDates({ start: '', end: '' }); setQuery(''); setAdministration({ province: '', ward: '', search: '' }); setPage(1); }}>Đặt lại bộ lọc</button></div>
    <section className="record-grid" aria-label="Danh sách ghi nhận">{filtered.slice((safePage - 1) * 20, safePage * 20).map(record => <article className={`record-card${selected?.id === record.id ? ' is-selected' : ''}`} key={record.id} role="button" tabIndex={0} onClick={() => setSelected(record)} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSelected(record); } }}>
      {profile?.role === 'admin' && <input className="record-check" type="checkbox" aria-label={`Chọn ghi nhận ${record.id}`} checked={checked.includes(record.id)} onClick={e => e.stopPropagation()} onChange={() => toggle(record.id)} />}
      <div className="record-photo">{record.image_url ? <img src={record.image_url} loading="lazy" alt={CLASS_LABELS[record.class_name] || record.class_name} /> : <ImageIcon size={34} />}</div>
      <div className="record-copy"><div className="record-card-top"><span className={`severity-pill severity-${record.severity || 'unknown'}`}>{SEVERITY_LABELS[record.severity] || 'Chưa đánh giá'}</span><span className="confidence-pill">{Math.round(record.confidence * 100)}%</span></div>
        <h2>{CLASS_LABELS[record.class_name] || record.class_name}</h2><p>{new Date(record.created_at).toLocaleString('vi-VN')}</p><p className="administrative-address"><MapPin size={13} />{administrativeAddress(record) || (validCoordinates(record.latitude, record.longitude) ? 'Chưa xác định địa phận' : 'Chưa có tọa độ GPS')}</p>
        {['near_boundary', 'ambiguous'].includes(record.admin_status) && <p>{ADMIN_STATUS[record.admin_status]}</p>}
        <div className="record-card-bottom"><span>{record.custom_users?.username || 'Thành viên'}</span><span>{REVIEW_LABELS[record.review_status] || 'Chờ kiểm tra'} ↗</span></div></div>
    </article>)}</section>
    {!loading && !filtered.length && <div className="records-empty"><Search size={28} /><h2>Chưa có ghi nhận phù hợp</h2><p>Thay đổi bộ lọc hoặc bắt đầu một phiên quét mới.</p></div>}
    {filtered.length > 20 && <div className="pagination"><button className="btn btn-secondary" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Trang trước</button><span>Trang {safePage}/{pageCount}</span><button className="btn btn-secondary" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Trang sau</button></div>}
    <DetectionEditor detection={selected} canEdit={profile?.role === 'admin'} userId={user?.id} onClose={() => setSelected(null)} onSaved={updated => { setSelected(current => current?.id === updated.id ? updated : current); setRecords(old => old.map(record => record.id === updated.id ? updated : record)); }} />
  </main>;
}
