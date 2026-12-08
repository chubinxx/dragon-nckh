import { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const AuthContext = createContext({});
export function AuthProvider({ children }) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let mounted = true;
    localStorage.removeItem('roadguard_user');
    async function restore() {
      try {
        if (supabase && localStorage.getItem('roadguard_session')) {
          const { data, error } = await supabase.rpc('roadguard_profile');
          if (!error && data && mounted) setProfile(data);
          else if (!error) localStorage.removeItem('roadguard_session');
        }
      } catch {
        // Keep the token for a later retry when connectivity returns.
        if (mounted) setProfile(null);
      } finally { if (mounted) setLoading(false); }
    }
    void restore();
    return () => { mounted = false; };
  }, []);

  async function authenticate(username, password, signup) {
    if (!supabase) throw new Error('Chưa cấu hình kết nối dữ liệu.');
    const { data, error } = await supabase.rpc('roadguard_login', { p_username: username.trim(), p_password: password, p_signup: signup });
    if (error) throw new Error(error.code === 'PGRST202' ? 'Dịch vụ đăng nhập đang được cập nhật. Vui lòng thử lại sau.' : error.message);
    if (!data?.token || data.error) throw new Error(data?.error || 'Không đăng nhập được.');
    localStorage.setItem('roadguard_session', data.token);
    setProfile(data.profile);
    return data.profile;
  }
  async function signOut() {
    try { if (supabase) await supabase.rpc('roadguard_logout'); }
    finally { localStorage.removeItem('roadguard_session'); setProfile(null); }
  }
  return <AuthContext.Provider value={{ user: profile, profile, loading,
    signIn: (username, password) => authenticate(username, password, false),
    signUp: (username, password) => authenticate(username, password, true), signOut }}>
    {!loading && children}
  </AuthContext.Provider>;
}
export const useAuth = () => useContext(AuthContext);
