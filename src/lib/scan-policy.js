export const BURST_FRAME_COUNT = 2;
export const BURST_GAP_MS = 500;
export const SESSION_FRAME_LIMIT = 20;
export const DAILY_FRAME_LIMIT = 60;
const KEY = 'roadguard-inference-budget-v1';

export function triggerPolicy(gps, now, manualSeconds = 0, targetDistanceM = 10) {
  const fresh = gps && now >= gps.timestamp && now - gps.timestamp <= 2000
    && Number.isFinite(gps.accuracy) && gps.accuracy > 0 && gps.accuracy <= 15;
  const speed = fresh && Number.isFinite(gps.speed) && gps.speed >= 0 ? gps.speed * 3.6 : null;
  const stopped = speed !== null && speed > 30;
  const autoSeconds = speed === null ? 10 : speed <= 1.8 ? 15 : Math.max(2, Math.min(15, targetDistanceM / (speed / 3.6)));
  return { speedKmh: speed, stopped, intervalMs: (manualSeconds || autoSeconds) * 1000 };
}

export function motionDistance(previous, current) {
  if (!previous || !current) return 0;
  const seconds = (current.timestamp - previous.timestamp) / 1000;
  if (!(seconds > 0 && seconds <= 2)) return 0;
  if (![previous, current].every(sample => Number.isFinite(sample.speed) && sample.speed >= 0
      && Number.isFinite(sample.accuracy) && sample.accuracy > 0 && sample.accuracy <= 15)) return 0;
  return (previous.speed + current.speed) / 2 * seconds;
}

export function captureDue({ lastAt, now, speedKmh, distanceM, targetDistanceM, manualSeconds = 0 }) {
  if (lastAt === null) return true;
  const elapsed = now - lastAt;
  if (manualSeconds) return elapsed >= manualSeconds * 1000;
  if (speedKmh === null) return elapsed >= 10000;
  if (speedKmh <= 1.8) return elapsed >= 15000;
  return elapsed >= 2000 && distanceM >= targetDistanceM;
}

// Low-resolution motion heuristic; thresholds need calibration on actual trips.
export function sceneChanged(previous, current, threshold = 0.015) {
  if (!previous || previous.length !== current.length) return true;
  let difference = 0;
  for (let i = 0; i < current.length; i++) difference += Math.abs(previous[i] - current[i]);
  return difference / (current.length * 255) >= threshold;
}

// A local request cap, not a measurement of the provider's remaining GPU quota.
export function reserveFrame(storage, now = Date.now()) {
  const date = new Date(now).toISOString().slice(0, 10);
  let budget;
  try { budget = JSON.parse(storage.getItem(KEY)); } catch { /* Reset an invalid record. */ }
  const used = budget?.date === date ? Number(budget.used) : 0;
  const count = Number.isFinite(used) && used >= 0 ? used : 0;
  if (count >= DAILY_FRAME_LIMIT) throw new Error('Đã đạt giới hạn 60 ảnh/ngày trên trình duyệt này. Dừng để tiết kiệm quota.');
  storage.setItem(KEY, JSON.stringify({ date, used: count + 1 }));
  return count + 1;
}

export function cameraError(error) {
  if (['NotAllowedError', 'PermissionDeniedError'].includes(error.name)) return 'Camera bị chặn. Bấm biểu tượng bên trái địa chỉ web → Quyền trang web → cho phép Camera và Vị trí, rồi tải lại trang và bắt đầu lại.';
  if (error.name === 'NotFoundError') return 'Không tìm thấy camera trên thiết bị.';
  if (error.name === 'NotReadableError') return 'Camera đang bị ứng dụng khác sử dụng. Đóng ứng dụng đó rồi thử lại.';
  return error.message || 'Không mở được camera.';
}
