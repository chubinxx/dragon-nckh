import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, StopCircle, MapPin, UploadCloud } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { apiUrl, detectFrame, validateApiUrl } from '../lib/detection-api';
import { gpsSample, locationAtCapture, eligibleObservation, observationRow } from '../lib/geo';
import { pendingObservations, uploadObservation } from '../lib/observation-store';
import { BURST_FRAME_COUNT, BURST_GAP_MS, SESSION_FRAME_LIMIT, reserveFrame, cameraError, triggerPolicy, sceneChanged, motionDistance, captureDue } from '../lib/scan-policy';
import './Scan.css';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(
  blob => blob ? resolve(blob) : reject(new Error('Không chụp được ảnh.')), 'image/jpeg', 0.85,
));

export default function Scan() {
  const { user } = useAuth();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const gpsRef = useRef([]);
  const motionRef = useRef({ distance: 0, previous: null });
  const flushingRef = useRef(false);
  const mountedRef = useRef(true);
  const sentRef = useRef(new Set());
  const [active, setActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [gps, setGps] = useState(null);
  const [gpsError, setGpsError] = useState('Chưa bật định vị.');
  const [endpoint, setEndpoint] = useState(apiUrl);
  const [confidence, setConfidence] = useState(0.25);
  const [status, setStatus] = useState('Sẵn sàng.');
  const [logs, setLogs] = useState([]);
  const [pending, setPending] = useState(0);
  const [saved, setSaved] = useState(0);
  const [latest, setLatest] = useState(null);
  const [intervalSeconds, setIntervalSeconds] = useState(0);
  const [requests, setRequests] = useState(0);
  const [targetDistance, setTargetDistance] = useState(10);
  const [lastSpacing, setLastSpacing] = useState(null);
  const [saveIssue, setSaveIssue] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const addLog = useCallback(message => {
    if (mountedRef.current) setLogs(old => [message, ...old].slice(0, 5));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      streamRef.current?.getTracks().forEach(track => track.stop());
    };
  }, []);

  const refreshPending = useCallback(async () => {
    const items = await pendingObservations.all();
    if (mountedRef.current) setPending(items.filter(item => item.row.user_id === user.id).length);
    return items;
  }, [user.id]);

  const flush = useCallback(async () => {
    if (flushingRef.current || !navigator.onLine || !supabase) return;
    flushingRef.current = true;
    try {
      const items = await refreshPending();
      for (const item of items.filter(value => value.row.user_id === user.id)) {
        await uploadObservation(supabase, item);
        await pendingObservations.remove(item.id);
        if (!sentRef.current.has(item.id)) {
          sentRef.current.add(item.id);
          if (mountedRef.current) setSaved(sentRef.current.size);
        }
      }
      await refreshPending();
    } catch (error) {
      addLog(`Chưa đồng bộ DB: ${error.message}. Bản ghi vẫn ở hàng đợi trên máy.`);
    } finally {
      flushingRef.current = false;
    }
  }, [user.id, refreshPending, addLog]);

  useEffect(() => {
    refreshPending().catch(error => addLog(error.message));
    const timer = setInterval(flush, 10000);
    window.addEventListener('online', flush);
    return () => { clearInterval(timer); window.removeEventListener('online', flush); };
  }, [refreshPending, flush, addLog]);

  useEffect(() => {
    let cancelled = false;
    if (supabase) void supabase.from('detections').select('session_id,track_id,location_status').limit(0)
      .then(({ error }) => {
        if (!cancelled) setSaveIssue(error ? 'Tự lưu dữ liệu chưa sẵn sàng. Bạn vẫn có thể thử nhận diện; bản ghi mới được giữ trong hàng đợi trên máy khi đồng bộ thất bại.' : '');
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!active) return;
    const run = { cancelled: false };
    const controller = new AbortController();
    const videoElement = videoRef.current;
    const sessionId = crypto.randomUUID();
    const queuedTracks = new Set();
    let watchId;
    gpsRef.current = [];
    motionRef.current = { distance: 0, previous: null };
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(position => {
        if (run.cancelled) return;
        const sample = gpsSample(position);
        motionRef.current.distance += motionDistance(motionRef.current.previous, sample);
        motionRef.current.previous = sample;
        gpsRef.current = [...gpsRef.current, sample].filter(p => p.timestamp > Date.now() - 30000);
        setGps(sample); setGpsError('');
      }, error => {
        if (!run.cancelled) { setGpsError(error.message); gpsRef.current = []; setGps(null); }
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
    } else setGpsError('Trình duyệt không hỗ trợ GPS.');

    async function scan() {
      try {
        if (!window.isSecureContext) throw new Error('Camera/GPS cần HTTPS hoặc localhost.');
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt không hỗ trợ camera.');
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        });
        if (run.cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (run.cancelled) return;
        setCameraReady(true);
        const canvas = document.createElement('canvas');
        const thumbnail = document.createElement('canvas'); thumbnail.width = 32; thumbnail.height = 18;
        const thumbnailContext = thumbnail.getContext('2d', { willReadFrequently: true });
        const submittedHashes = new Set();
        let previousPixels;
        let errors = 0;
        let sent = 0;
        let lastBurstAt = null;
        let lastBurstDistance = 0;
        setRequests(0);
        while (!run.cancelled) {
          if (document.hidden) { await wait(500); continue; }
          const video = videoRef.current;
          if (!video?.videoWidth) { await wait(100); continue; }
          if (sent >= SESSION_FRAME_LIMIT) {
            setStatus('Đã gửi 20 ảnh. Tự dừng phiên demo để tiết kiệm quota.'); setActive(false); return;
          }
          const started = Date.now();
          const policy = triggerPolicy(gpsRef.current.at(-1), started, intervalSeconds, targetDistance);
          if (policy.stopped) {
            setStatus('Tốc độ GPS vượt 30 km/h: tạm ngừng gửi ảnh trong chế độ demo tiết kiệm.');
            await wait(1000); continue;
          }
          const distance = motionRef.current.distance - lastBurstDistance;
          if (!captureDue({ lastAt: lastBurstAt, now: started, speedKmh: policy.speedKmh,
            distanceM: distance, targetDistanceM: targetDistance, manualSeconds: intervalSeconds })) {
            setStatus(policy.speedKmh === null ? 'Chờ lượt chụp · chưa có tốc độ GPS đáng tin cậy' : `Đã đi khoảng ${distance.toFixed(1)} / ${targetDistance} m · chờ chụp`);
            await wait(250); continue;
          }
          const burstDistance = motionRef.current.distance;
          const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          // Capture before network waits so the pair has nearby exposure times.
          const frames = [];
          for (let index = 0; index < BURST_FRAME_COUNT; index += 1) {
            if (run.cancelled || document.hidden) break;
            canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
            const capturedAt = Date.now();
            thumbnailContext.drawImage(canvas, 0, 0, 32, 18);
            const rgba = thumbnailContext.getImageData(0, 0, 32, 18).data;
            const pixels = Uint8Array.from({ length: 32 * 18 }, (_, i) => Math.round((rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3));
            if (sceneChanged(previousPixels, pixels)) {
              const blob = await toBlob(canvas);
              const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('');
              if (!submittedHashes.has(hash)) {
                frames.push({ capturedAt, captureGps: locationAtCapture(gpsRef.current, capturedAt), blob, hash });
                previousPixels = pixels;
              }
            }
            if (index + 1 < BURST_FRAME_COUNT) await wait(BURST_GAP_MS);
          }
          if (run.cancelled) break;
          if (!frames.length) { setStatus('Bỏ qua khung hình ít thay đổi để tiết kiệm lượt nhận diện.'); await wait(1000); continue; }
          setLastSpacing(lastBurstAt === null || policy.speedKmh === null ? null : distance);
          lastBurstAt = frames[0].capturedAt;
          lastBurstDistance = burstDistance;
          for (const { capturedAt, captureGps, blob, hash } of frames) {
            if (run.cancelled || document.hidden) break;
            if (submittedHashes.has(hash) || sent >= SESSION_FRAME_LIMIT) continue;
            reserveFrame(localStorage);
            submittedHashes.add(hash);
            sent += 1; setRequests(sent);
            try {
              setStatus('Đang gửi ảnh / chờ xử lý…');
              const result = await detectFrame({ blob, sessionId, capturedAt, confidence, signal: controller.signal,
                onStatus: event => {
                  if (!run.cancelled && event.stage === 'pending') setStatus(`Đang chờ xử lý${event.position != null ? ` · hàng đợi ${event.position}` : ''}…`);
                },
              });
              if (run.cancelled) break;
              setLatest({ ...result, roundTripMs: Date.now() - capturedAt });
              if (result.tracking_interrupted) addLog('Khoảng ngắt >2 giây: đã bắt đầu lượt tracking mới.');
              let newRows = 0;
              for (const detection of result.detections) {
                if (queuedTracks.has(detection.track_id) || !eligibleObservation(detection, result.image_size, captureGps, confidence)) continue;
                const id = crypto.randomUUID();
                const row = observationRow({ id, userId: user.id, sessionId, detection,
                  imageSize: result.image_size, gps: captureGps, capturedAt, modelVersion: result.model_version });
                await pendingObservations.put({ id, row, blob });
                queuedTracks.add(detection.track_id);
                newRows += 1;
              }
              if (newRows) { await refreshPending(); void flush(); }
              setStatus(`${result.count} đối tượng · ${((Date.now() - started) / 1000).toFixed(1)} giây xử lý/lượt${!captureGps ? ' · chưa có GPS đạt yêu cầu, chưa lưu' : ''}`);
              errors = 0;
            } catch (error) {
              if (run.cancelled) break;
              errors += 1; addLog(error.message);
              setStatus('Kết nối xử lý gián đoạn. Kiểm tra URL Space / quota GPU.');
              if (/quota|GPU.*(exceed|limit)|rate.limit|too many requests/i.test(error.message)) {
                setStatus('Đã dừng: Space báo hết quota hoặc giới hạn lượt gọi.'); setActive(false); return;
              }
              if (errors >= 3) { setActive(false); return; }
              await wait(2000);
            }
          }
          if (sent >= SESSION_FRAME_LIMIT && !run.cancelled) {
            setStatus('Đã gửi 20 ảnh. Tự dừng phiên demo để tiết kiệm quota.'); setActive(false); return;
          }
          if (!run.cancelled) setStatus(previous => `${previous} · chờ lượt tiếp theo`);
          await wait(250);
        }
      } catch (error) {
        if (!run.cancelled) { const message = cameraError(error); addLog(message); setStatus(message); setActive(false); }
      }
    }
    void scan();
    return () => {
      run.cancelled = true;
      controller.abort();
      if (watchId !== undefined) navigator.geolocation.clearWatch(watchId);
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      if (videoElement) videoElement.srcObject = null;
      setCameraReady(false);
    };
  }, [active, confidence, intervalSeconds, targetDistance, user.id, addLog, flush, refreshPending]);

  function toggleScan() {
    if (active) { setActive(false); setStatus('Đã dừng camera và GPS.'); return; }
    try { localStorage.setItem('hf_api_url', validateApiUrl(endpoint)); setActive(true); }
    catch (error) { addLog(error.message || 'Điền URL Space để bắt đầu.'); }
  }

  const goodGps = gps && locationAtCapture([gps], now);
  return (
    <main className="scan-page">
      <p className="eyebrow">ROADGUARD / CAMERA KHẢO SÁT</p>
      <h1>Quét đường trên xe</h1>
      <p className="scan-note">Mỗi đối tượng được gắn ID trong phiên quét. Chỉ lưu khi xuất hiện ít nhất 2 lần, ở gần cuối ảnh và GPS còn mới với sai số báo cáo ≤15 m.</p>
      <section className="glass-card scan-settings">
        <label>Địa chỉ xử lý ảnh (Gradio Space)
          <input className="input-field" type="url" placeholder="https://ten-space.hf.space" value={endpoint} disabled={active} onChange={e => setEndpoint(e.target.value)} />
        </label>
        <label>Ngưỡng tin cậy
          <input className="input-field" type="number" min="0.1" max="0.9" step="0.05" value={confidence} disabled={active} onChange={e => setConfidence(Math.max(0.1, Math.min(0.9, Number(e.target.value) || 0.25)))} />
        </label>
        <label>Chu kỳ chụp tiết kiệm<select className="input-field" value={intervalSeconds} disabled={active} onChange={e => setIntervalSeconds(Number(e.target.value))}>
          <option value={0}>Theo quãng đường & tốc độ GPS</option><option value={5}>5 giây / lượt</option><option value={10}>10 giây / lượt</option><option value={15}>15 giây / lượt</option>
        </select></label>
        <label>Khoảng cách mục tiêu<select className="input-field" value={targetDistance} disabled={active || intervalSeconds !== 0} onChange={e => setTargetDistance(Number(e.target.value))}>
          <option value={5}>5 m · chi tiết hơn</option><option value={10}>10 m · cân bằng</option><option value={20}>20 m · tiết kiệm lượt</option>
        </select></label>
      </section>
      <p className="scan-note">Tốc độ GPS dùng để ước lượng quãng đường, tối thiểu 2 giây giữa hai lượt. Cảnh ít thay đổi được bỏ qua. Khi thiếu tốc độ, chụp theo chu kỳ 10 giây. Trên 30 km/h tạm ngừng gửi trong bản demo.</p>
      <div className="scan-badges">
        <span><MapPin size={16} /> {gps ? `GPS ±${Math.round(gps.accuracy)} m · ${Math.max(0, Math.round((now - gps.timestamp) / 1000))} giây trước` : gpsError}</span>
        <span>{goodGps ? 'GPS đạt yêu cầu lưu' : 'Chưa lưu vị trí khi GPS kém / cũ'}</span>
        <span>{gps?.speed != null ? `${(gps.speed * 3.6).toFixed(0)} km/h` : 'Chưa có tốc độ'}</span>
        <span>{lastSpacing === null ? `Mục tiêu ${targetDistance} m/lượt` : `Lượt gần nhất cách khoảng ${lastSpacing.toFixed(1)} m`}</span>
      </div>
      {lastSpacing > targetDistance * 1.5 && <p role="status" className="scan-error">Đã vượt khoảng cách mục tiêu trong lúc chờ xử lý. Hệ thống có thể bỏ sót đoạn đường giữa hai lượt.</p>}
      <details className="scan-location-help"><summary>Camera và vị trí trên iPhone</summary><p>Mở web bằng Safari qua HTTPS, cho phép Camera và Vị trí. Trong Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → Trang web Safari, bật Vị trí chính xác và cho phép khi dùng. Giữ trang ở phía trước. Sai số GPS hiện bên dưới là giá trị thiết bị báo, cần xác nhận lại tọa độ hư hỏng.</p></details>
      <div className="scan-views">
        <section className="glass-card">
          <h2>Camera trực tiếp</h2>
          <video ref={videoRef} autoPlay playsInline muted aria-label="Camera trực tiếp" />
          {!cameraReady && <p>Nhấn bắt đầu để bật camera sau và định vị.</p>}
        </section>
        <section className="glass-card">
          <h2>Khung hình đã phân tích</h2>
          {latest ? <>
            <img src={`data:image/jpeg;base64,${latest.annotated_image}`} alt="Đối tượng kèm mã tracking trên khung hình đã chụp" />
            <p>Chụp lúc {new Date(latest.captured_at).toLocaleTimeString('vi-VN')} · {(latest.roundTripMs / 1000).toFixed(1)} giây nhận kết quả · {Math.max(0, Math.round((now - latest.captured_at) / 1000))} giây trước</p>
          </> : <p>Khung nhận diện sẽ xuất hiện ở đây cùng thời điểm chụp.</p>}
        </section>
      </div>
      <div className="scan-actions">
        <button className="btn btn-primary" onClick={toggleScan}>{active ? <StopCircle size={22} /> : <Camera size={22} />}{active ? 'Dừng quét' : 'Bắt đầu quét'}</button>
        <button className="btn btn-secondary" onClick={flush}><UploadCloud size={20} /> Đồng bộ ({pending})</button>
        <Link className="btn btn-secondary" to="/map">Xem bản đồ</Link>
      </div>
      <p role="status">{status}</p>
      <p className="scan-note">Đã gửi {requests}/{SESSION_FRAME_LIMIT} ảnh trong phiên. Giới hạn này giúp tiết kiệm, không đo được quota GPU còn lại của Hugging Face. Xe chạy nhanh có thể đi qua hư hỏng giữa hai lượt chụp.</p>
      <p className="scan-note">Đã đồng bộ {saved} đối tượng trong lần mở trang này · {pending} bản ghi chờ. Khi mất mạng database, hàng đợi được giữ trên trình duyệt này.</p>
      {!supabase && <p className="scan-error">Chưa cấu hình Supabase; ảnh và bản ghi chỉ được giữ trong hàng đợi trên thiết bị.</p>}
      {saveIssue && <p className="scan-error" role="alert">{saveIssue}</p>}
      <p className="scan-note">Marker tự động là vị trí GPS của camera lúc chụp, chưa phải tọa độ chính xác ổ gà phía trước xe. Bản đồ cho phép xác nhận lại điểm. ZeroGPU có thể chờ lượt và làm ngắt tracking; không đảm bảo quét liên tục khi xe chạy.</p>
      <div className="scan-logs" aria-live="polite">{logs.map((log, index) => <p key={`${index}-${log}`}>{log}</p>)}</div>
    </main>
  );
}
