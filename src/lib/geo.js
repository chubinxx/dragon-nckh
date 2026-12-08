export const MAX_GPS_AGE_MS = 2000;
export const MAX_GPS_ACCURACY_M = 15;

export function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

export function gpsSample(position) {
  const { latitude, longitude, accuracy, speed, heading } = position.coords;
  return { latitude, longitude, accuracy, speed, heading, timestamp: position.timestamp };
}

// Bind location to exposure time, never to the time the cloud finishes inference.
export function locationAtCapture(samples, capturedAt) {
  const before = samples.filter(p => p.timestamp <= capturedAt)
    .sort((a, b) => b.timestamp - a.timestamp)[0];
  if (!before || !validCoordinates(before.latitude, before.longitude)) return null;
  if (!Number.isFinite(before.accuracy) || before.accuracy <= 0 || before.accuracy > MAX_GPS_ACCURACY_M) return null;
  const ageMs = capturedAt - before.timestamp;
  if (ageMs > MAX_GPS_AGE_MS) return null;
  return { ...before, ageMs };
}

export function observationRow({ id, userId, sessionId, detection, imageSize, gps, capturedAt, modelVersion }) {
  if (!gps || !validCoordinates(gps.latitude, gps.longitude)) throw new Error('Không có GPS hợp lệ lúc chụp.');
  return {
    id, user_id: userId, session_id: sessionId, track_id: detection.track_id,
    class_name: detection.class_name, confidence: detection.confidence,
    bbox: detection.bbox, frame_width: imageSize.width, frame_height: imageSize.height,
    latitude: gps.latitude, longitude: gps.longitude,
    camera_latitude: gps.latitude, camera_longitude: gps.longitude,
    gps_accuracy_m: gps.accuracy, gps_age_ms: gps.ageMs,
    gps_timestamp: new Date(gps.timestamp).toISOString(),
    captured_at: new Date(capturedAt).toISOString(),
    speed_mps: gps.speed ?? null, heading_deg: gps.heading ?? null,
    observation_count: detection.observations,
    model_version: modelVersion, location_source: 'camera_gps',
    location_status: 'approximate', severity: 'unknown',
  };
}

export function eligibleObservation(detection, imageSize, gps, confidence = 0.25) {
  return !!gps && Number.isInteger(detection.observations) && detection.observations >= 2
    && detection.confidence >= confidence && imageSize.height > 0
    && typeof detection.track_id === 'string' && detection.track_id.length > 0
    // Observe close to the vehicle; this is still camera GPS, not ground projection.
    && detection.bbox.y2 / imageSize.height >= 0.7;
}

