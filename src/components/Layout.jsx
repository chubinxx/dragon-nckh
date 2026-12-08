import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, ScanLine, MapPin, History, LogOut, LogIn, Moon, Sun, User, Users, Route } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Layout() {
  const { user, profile, signOut } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light');
  useEffect(() => { document.documentElement.setAttribute('data-theme', theme); localStorage.setItem('theme', theme); }, [theme]);
  async function logout() { await signOut(); navigate('/auth'); }
  const links = [
    { to: '/', label: 'Tổng quan', Icon: LayoutDashboard },
    { to: user ? '/scan' : '/auth', label: 'Quét đường', Icon: ScanLine },
    { to: '/map', label: 'Bản đồ', Icon: MapPin },
    { to: user ? '/history' : '/auth', label: 'Lịch sử', Icon: History },
    ...(profile?.role === 'admin' ? [{ to: '/users', label: 'Người dùng', Icon: Users }] : []),
  ];
  return <div className="app-shell"><header className="app-header"><NavLink className="app-brand" to="/"><span className="brand-symbol"><Route size={22} /></span><span>RoadGuard<span className="brand-subtitle">Khảo sát mặt đường</span></span></NavLink>
    <div className="app-header-actions">{user && <button className="header-profile" onClick={() => navigate('/profile')} aria-label="Hồ sơ cá nhân"><User size={18} /><span>{profile.username}</span></button>}
      <button className="icon-button theme-toggle" aria-label={theme === 'light' ? 'Bật giao diện tối' : 'Bật giao diện sáng'} onClick={() => setTheme(old => old === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}</button></div></header>
    <nav className="app-nav" aria-label="Điều hướng chính">{links.map(({ to, label, Icon }) => <NavLink to={to} key={label} end={to === '/'} className={({ isActive }) => `app-nav-item${isActive ? ' active' : ''}`}><Icon size={20} /><span>{label}</span></NavLink>)}
      {user ? <button className="app-nav-item nav-signout" onClick={logout}><LogOut size={20} /><span>Thoát</span></button> : <NavLink className="app-nav-item" to="/auth"><LogIn size={20} /><span>Đăng nhập</span></NavLink>}</nav>
    <main className="page-container"><Outlet /></main>
  </div>;
}
