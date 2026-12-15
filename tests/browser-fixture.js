// Development-only browser fixture. Never included in the production entrypoint.
const user = { id: 'aabbddee-0000-4000-8000-000000000001', username: 'kiem_thu_mo_phong', role: 'member' };
if (new URLSearchParams(location.search).has('admin')) user.role = 'admin';
localStorage.setItem('roadguard_session', 'fixture-session');
localStorage.setItem('roadguard_user', JSON.stringify(user));
localStorage.setItem('hf_api_url', 'http://127.0.0.1:7860');
localStorage.setItem('theme', 'light');
const mapDemo = new URLSearchParams(location.search).has('map');
let databaseOnline = mapDemo;
let rows = mapDemo ? Array.from({ length: 13 }, (_, i) => ({
  id: `fixture-${i}`, user_id: user.id, class_name: i < 3 || i >= 8 ? 'Nut_luoi' : 'O_ga', confidence: 0.8,
  latitude: i < 8 ? 21.0285 + i * 0.0003 : null, longitude: i < 8 ? 105.8542 + i * 0.0003 : null,
  custom_users: { username: user.username }, notes: '', review_status: 'unreviewed', severity: 'unknown',
  created_at: new Date().toISOString(), image_url: '/tests/assets/road.webp', location_status: 'approximate',
  admin_province_code: i < 8 ? '01' : null, admin_province_name: i < 8 ? 'Thành phố Hà Nội' : null,
  admin_ward_code: i < 4 ? '00004' : i < 8 ? '00008' : null,
  admin_ward_name: i < 4 ? 'Phường Ba Đình' : i < 8 ? 'Phường Ngọc Hà' : null,
  admin_status: i < 8 ? 'resolved' : 'missing_coordinates', admin_boundary_version: 'fixture',
})) : [];
const count = document.getElementById('fixture-count');
document.getElementById('fixture-db').onclick = event => {
  databaseOnline = !databaseOnline;
  event.target.textContent = databaseOnline ? 'Tắt DB mô phỏng' : 'Bật DB mô phỏng';
};
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, options) => {
  const request = new Request(input, options);
  const url = new URL(request.url);
  if (!url.hostname.endsWith('.supabase.co')) return nativeFetch(input, options);
  const respond = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.pathname.endsWith('/rpc/roadguard_profile')) return respond(user);
  if (url.pathname.endsWith('/custom_users') && request.method === 'GET') return respond([{ ...user, is_active: true }, { id: 'fixture-member', username: 'thanh_vien_demo', role: 'member', is_active: true }]);
  if (!databaseOnline) return respond({ message: 'Database mô phỏng đang tắt', code: 'SIMULATED_OFFLINE' }, 503);
  if (url.pathname.includes('/storage/')) return respond({ Key: 'mock-key' });
  if (request.method === 'POST' || request.method === 'PATCH') {
    const body = await request.json();
    const inputs = Array.isArray(body) ? body : [body];
    const output = [];
    for (const item of inputs) {
      const id = item.id || url.searchParams.get('id')?.replace('eq.', '');
      const index = rows.findIndex(row => row.id === id);
      const row = { ...(index >= 0 ? rows[index] : {}), ...item, id,
        created_at: new Date().toISOString(), image_url: '/tests/assets/road.webp', custom_users: { username: user.username } };
      if (index >= 0) rows[index] = row; else rows.push(row);
      output.push(row);
    }
    count.textContent = `DB: ${rows.length}`;
    return respond(output);
  }
  return respond(rows);
};

const watches = new Map();
let nextWatch = 0;
Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
  watchPosition(success) {
    const send = () => success({ timestamp: Date.now(), coords: { latitude: 21.0285, longitude: 105.8542, accuracy: 4, speed: 8.3, heading: 90 } });
    send(); const id = ++nextWatch; watches.set(id, setInterval(send, 250)); return id;
  },
  clearWatch(id) { clearInterval(watches.get(id)); watches.delete(id); },
} });
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
  async getUserMedia() {
    const image = new Image(); image.src = '/tests/assets/road.webp'; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const draw = () => canvas.getContext('2d').drawImage(image, 0, 0); draw();
    const interval = setInterval(draw, 100);
    const stream = canvas.captureStream(10);
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track); track.stop = () => { clearInterval(interval); stop(); };
    }
    return stream;
  },
} });
history.replaceState(null, '', mapDemo ? '/map' : '/scan');
await import('/src/main.jsx');
