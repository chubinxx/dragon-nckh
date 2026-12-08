import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveFrame, DAILY_FRAME_LIMIT, cameraError, triggerPolicy, sceneChanged, motionDistance, captureDue } from '../src/lib/scan-policy.js';

test('speed trigger uses fresh reliable GPS and pauses above demo limit', () => {
  const now = 100000;
  const gps = { timestamp: now, accuracy: 5, speed: 0 };
  assert.equal(triggerPolicy(gps, now).intervalMs, 15000);
  assert.equal(triggerPolicy({ ...gps, speed: 10 / 3.6 }, now).intervalMs, 3600);
  assert.equal(triggerPolicy({ ...gps, speed: 25 / 3.6 }, now).intervalMs, 2000);
  assert.equal(triggerPolicy({ ...gps, speed: 40 / 3.6 }, now).stopped, true);
  assert.deepEqual(triggerPolicy({ ...gps, speed: 100, timestamp: now - 3000 }, now), { speedKmh: null, stopped: false, intervalMs: 10000 });
  assert.equal(triggerPolicy({ ...gps, speed: 100, accuracy: 50 }, now).intervalMs, 10000);
  assert.equal(triggerPolicy({ ...gps, speed: 40 / 3.6 }, now, 5).stopped, true);
});

test('integrates reliable speed and waits for both distance and minimum elapsed time', () => {
  const a = { speed: 5, accuracy: 4, timestamp: 1000 };
  const b = { ...a, timestamp: 2000 };
  assert.equal(motionDistance(a, b), 5);
  assert.equal(motionDistance(a, { ...b, speed: null }), 0);
  assert.equal(motionDistance(a, { ...b, timestamp: 5000 }), 0);
  const base = { lastAt: 1000, now: 3000, speedKmh: 18, distanceM: 10, targetDistanceM: 10 };
  assert.equal(captureDue(base), true);
  assert.equal(captureDue({ ...base, distanceM: 4 }), false);
  assert.equal(captureDue({ ...base, now: 2500 }), false);
  assert.equal(captureDue({ ...base, speedKmh: null }), false);
  assert.equal(captureDue({ ...base, speedKmh: null, now: 11000 }), true);
});

test('skip identical or nearly static scenes but retain changed scenes', () => {
  const image = new Uint8Array([20, 30, 40]);
  assert.equal(sceneChanged(null, image), true);
  assert.equal(sceneChanged(image, image), false);
  assert.equal(sceneChanged(image, new Uint8Array([21, 30, 40])), false);
  assert.equal(sceneChanged(image, new Uint8Array([40, 60, 80])), true);
});

test('request cap survives new sessions and resets only on a new local budget day', () => {
  const records = new Map();
  const storage = { getItem: key => records.get(key), setItem: (key, value) => records.set(key, value) };
  const now = Date.parse('2026-12-08T10:00:00Z');
  for (let i = 1; i <= DAILY_FRAME_LIMIT; i++) assert.equal(reserveFrame(storage, now), i);
  assert.throws(() => reserveFrame(storage, now + 3600000), /60 ảnh/);
  assert.equal(reserveFrame(storage, now + 86400000), 1);
});

test('camera denial gives actionable instructions', () => {
  assert.match(cameraError({ name: 'NotAllowedError' }), /Quyền trang web/);
  assert.match(cameraError({ name: 'NotReadableError' }), /ứng dụng khác/);
});
