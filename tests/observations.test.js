import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { locationAtCapture, eligibleObservation, observationRow, validCoordinates } from '../src/lib/geo.js';
import { pendingObservations, uploadObservation } from '../src/lib/observation-store.js';

const capturedAt = 1800000000000;
const gps = { latitude: 21.0285, longitude: 105.8542, accuracy: 5, timestamp: capturedAt - 100, speed: 8, heading: 90 };
const detection = { track_id: 'epoch:1', observations: 2, class_name: 'O_ga', confidence: 0.9, bbox: { x1: 10, y1: 40, x2: 100, y2: 90 } };
const imageSize = { width: 200, height: 100 };

test('GPS belongs to capture time even when the vehicle moves during inference', () => {
  const later = { ...gps, latitude: 21.03, timestamp: capturedAt + 5000 };
  const selected = locationAtCapture([gps, later], capturedAt);
  const row = observationRow({ id: 'one', userId: 'user', sessionId: 'session', detection, imageSize, gps: selected, capturedAt, modelVersion: 'new' });
  assert.equal(row.latitude, gps.latitude);
  assert.equal(row.gps_age_ms, 100);
  assert.equal(row.location_status, 'approximate');
  assert.equal(row.location_source, 'camera_gps');
  assert.equal(row.captured_at, new Date(capturedAt).toISOString());
});

test('reject stale, inaccurate, absent, future-only or non-finite GPS', () => {
  for (const sample of [{ ...gps, timestamp: capturedAt - 2001 }, { ...gps, accuracy: 16 }, { ...gps, accuracy: NaN }, { ...gps, latitude: NaN }, { ...gps, timestamp: capturedAt + 1 }]) {
    assert.equal(locationAtCapture([sample], capturedAt), null);
  }
  assert.equal(locationAtCapture([], capturedAt), null);
  assert.equal(validCoordinates(null, 105), false);
  assert.equal(validCoordinates(0, 105), true);
});

test('require repeated tracking and near-field observation, never fake missing GPS', () => {
  assert.equal(eligibleObservation(detection, imageSize, gps), true);
  assert.equal(eligibleObservation({ ...detection, observations: 1 }, imageSize, gps), false);
  assert.equal(eligibleObservation({ ...detection, bbox: { ...detection.bbox, y2: 50 } }, imageSize, gps), false);
  assert.equal(eligibleObservation(detection, imageSize, null), false);
  assert.throws(() => observationRow({ detection, imageSize, gps: null }), /GPS/);
});

test('queue preserves JPEG and row until an acknowledged, idempotent upload', async () => {
  const item = { id: 'retry-id', row: { id: 'retry-id', user_id: 'user', latitude: 21 }, blob: new Blob(['jpeg'], { type: 'image/jpeg' }) };
  await pendingObservations.put(item);
  await pendingObservations.put(item);
  assert.equal((await pendingObservations.all()).length, 1);
  const calls = [];
  let fail = true;
  const client = {
    storage: { from: () => ({
      upload: async (path, blob, options) => { calls.push({ path, size: blob.size, options }); return { error: fail ? new Error('offline') : null }; },
      getPublicUrl: path => ({ data: { publicUrl: 'https://example.test/' + path } }),
    }) },
    from: () => ({ upsert: async (row, options) => { calls.push({ row, options }); return { error: null }; } }),
  };
  await assert.rejects(uploadObservation(client, item, 'storage'), /offline/);
  assert.equal((await pendingObservations.all()).length, 1);
  fail = false;
  await uploadObservation(client, item, 'storage');
  await uploadObservation(client, item, 'storage');
  const writes = calls.filter(c => c.row);
  assert.deepEqual(writes.map(c => c.row.id), ['retry-id', 'retry-id']);
  assert.equal(writes[0].options.onConflict, 'id');
  assert.equal(calls[0].path, 'detections/user/retry-id.jpg');
  assert.equal(calls[0].options.upsert, false);
  await pendingObservations.remove(item.id);
  assert.equal((await pendingObservations.all()).length, 0);
});

test('a previously committed JPEG can be reused without storage UPDATE permission', async () => {
  let databaseWrites = 0;
  const client = {
    storage: { from: () => ({
      upload: async () => ({ error: { statusCode: '409', message: 'The resource already exists' } }),
      getPublicUrl: path => ({ data: { publicUrl: 'https://example.test/' + path } }),
    }) },
    from: () => ({ upsert: async () => { databaseWrites += 1; return { error: null }; } }),
  };
  await uploadObservation(client, { id: 'ack-lost', row: { id: 'ack-lost', user_id: 'user' }, blob: new Blob(['jpeg']) }, 'storage');
  assert.equal(databaseWrites, 1);
});

test('database image mode preserves bytes and ignores duplicate rows after a lost acknowledgement', async () => {
  const bytes = Uint8Array.from([0xff, 0xd8, 1, 2, 0xff, 0xd9]);
  const item = { id: 'demo', row: { id: 'demo', user_id: 'user' }, blob: new Blob([bytes], { type: 'image/jpeg' }) };
  let saved;
  const client = { from: () => ({ upsert: async (row, options) => { saved = { row, options }; return { error: null }; } }) };
  await uploadObservation(client, item);
  assert.equal(saved.row.image_url, 'data:image/jpeg;base64,/9gBAv/Z');
  assert.deepEqual(saved.options, { onConflict: 'id', ignoreDuplicates: true });
  await assert.rejects(uploadObservation(client, { ...item, blob: new Blob([new Uint8Array(1000001)]) }), /1 MB/);
});
