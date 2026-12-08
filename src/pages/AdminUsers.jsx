import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Users, Search, RefreshCw, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import './Records.css';

export default function AdminUsers() {
  const { profile } = useAuth();
  const [users, setUsers] = useState([]);
  const [counts, setCounts] = useState({});
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (profile?.role !== 'admin' || !supabase) return;
    setBusy(true);
    try {
      const [people, observations] = await Promise.all([
        supabase.from('custom_users').select('id,username,role,is_active,created_at').order('created_at', { ascending: false }),
        supabase.from('detections').select('user_id'),
      ]);
      if (people.error) throw people.error;
      if (observations.error) throw observations.error;
      setUsers(people.data || []);
      setCounts((observations.data || []).reduce((result, row) => ({ ...result, [row.user_id]: (result[row.user_id] || 0) + 1 }), {}));
      setError('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }, [profile]);
  useEffect(() => { void load(); }, [load]);
  if (profile?.role !== 'admin') return <Navigate to="/" replace />;
  async function save(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      if (!editing.username.trim()) throw new Error('Nhập tên đăng nhập.');
      const { data, error: failure } = await supabase.from('custom_users').update({
        username: editing.username.trim(), role: editing.role, is_active: editing.is_active,
      }).eq('id', editing.id).select('id');
      if (failure) throw failure;
      if (!data?.length) throw new Error('Không cập nhật được tài khoản. Kiểm tra quyền quản trị.');
      setEditing(null); setMessage('Đã cập nhật người dùng.'); await load();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const filtered = users.filter(user => user.username.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')));
  return <main className="records-page"><header className="records-header"><div><p className="eyebrow">ROADGUARD / QUẢN TRỊ</p><h1>Người dùng</h1><p className="muted">Quản lý tài khoản, phân quyền và trạng thái hoạt động.</p></div>
    <button className="btn btn-secondary" onClick={load} disabled={busy}><RefreshCw size={18} />Làm mới</button></header>
    <section className="record-metrics"><div><span>Tài khoản</span><strong>{users.length}</strong></div><div><span>Đang hoạt động</span><strong>{users.filter(u => u.is_active).length}</strong></div><div><span>Quản trị viên</span><strong>{users.filter(u => u.role === 'admin').length}</strong></div></section>
    <label className="search-field"><Search size={18} /><input aria-label="Tìm người dùng" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm theo tên đăng nhập…" /></label>
    {error && <p role="alert" className="feedback-error">{error}</p>}{message && <p role="status" className="feedback-success">{message}</p>}
    <section className="users-list" aria-label="Danh sách người dùng">{filtered.map(user => <article className="user-card" key={user.id}>
      <div className="user-avatar">{user.role === 'admin' ? <Shield size={22} /> : <Users size={22} />}</div><div><h2>{user.username}{user.id === profile.id ? ' · Bạn' : ''}</h2>
        <p>{user.role === 'admin' ? 'Quản trị viên' : 'Thành viên'} · {counts[user.id] || 0} ghi nhận</p><p>{user.is_active ? 'Đang hoạt động' : 'Đã khóa tài khoản'}</p></div>
      <button className="btn btn-secondary" disabled={busy} onClick={() => { setEditing({ ...user }); setMessage(''); }}>Chỉnh sửa</button></article>)}</section>
    {editing && <form className="user-edit-panel records-filters" onSubmit={save}><h2>Chỉnh sửa {editing.username}</h2><div className="filter-grid">
      <label>Tên đăng nhập<input value={editing.username} maxLength={80} required onChange={e => setEditing(old => ({ ...old, username: e.target.value }))} /></label>
      <label>Vai trò<select value={editing.role} disabled={editing.id === profile.id} onChange={e => setEditing(old => ({ ...old, role: e.target.value }))}><option value="member">Thành viên</option><option value="admin">Quản trị viên</option></select></label>
      <label>Trạng thái<select value={String(editing.is_active)} disabled={editing.id === profile.id} onChange={e => setEditing(old => ({ ...old, is_active: e.target.value === 'true' }))}><option value="true">Hoạt động</option><option value="false">Khóa tài khoản</option></select></label>
    </div><div className="header-actions"><button className="btn btn-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu tài khoản'}</button><button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Hủy</button></div></form>}
  </main>;
}
