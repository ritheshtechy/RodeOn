// Journey START/STOP tracking with the browser Geolocation API.
// Accuracy rules:
//  * Always ask for fresh, high-accuracy fixes (enableHighAccuracy, maximumAge 0). Never reuse a cached fix.
//  * A fix worse than the accuracy limit (default 25 m) is never used for location, distance or speed.
//    ±1000–3000 m fixes come from Wi-Fi/cell positioning, usually because "Precise location" is off for the browser.
//  * The start point is the first good fix after START (a GPS lock), not whatever the phone had cached.
//  * Distance only grows when the movement is larger than the combined GPS error and is physically plausible,
//    and not while the GPS reports the bike as stationary, so a parked phone does not drift up kilometres.
//  * Speed uses the GPS Doppler speed (coords.speed) when the device provides it, otherwise the distance
//    between the last two good fixes.
// Every accepted fix is written to IndexedDB immediately, so a reload or crash never loses the ride.
import { db, uid } from './db.js';
import { haversine } from './util.js';
import { isNative, BG } from './native.js';

const listeners = new Set();
let watchId = null, demoTimer = null, wakeLock = null, previewTimer = null;
const live = {}; // journeyId -> { last }
export const gpsState = { status: 'idle', accuracy: null, error: '', lastFix: 0, speed: null, coarse: false, fixes: 0, rejected: 0, mode: 'off', lat: null, lng: null };
let lastGood = null; // last good fix seen by the watch
let hist = []; // good fixes from the last 10 s, for speed and plausibility checks
// Fixes and STOP are processed one at a time, so a late GPS fix can never reopen a stopped ride.
let chain = Promise.resolve();
const serial = fn => (chain = chain.then(fn, fn));

export const onTrack = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (kind = 'fix') => listeners.forEach(fn => { try { fn(kind); } catch (e) { console.error(e); } });

async function settings() { return db.kv('settings', {}); }
const maxAccOf = st => +st.maxAccuracy || 25;

export async function activeJourneys() { return (await db.all('journeys')).filter(j => j.status === 'active'); }

export async function startJourney(vehicleId) {
  const act = await activeJourneys();
  if (act.some(j => j.vehicleId === vehicleId)) throw new Error('This vehicle already has a ride in progress.');
  const st = await settings();
  const j = { id: uid('j_'), vehicleId, status: 'active', startTs: Date.now(), startLoc: null, distanceKm: 0, maxSpeed: 0, pointsCount: 0, classification: null, source: st.demoGps ? 'demo' : 'gps', gps: { fixes: 0, rejected: 0, bestAcc: null, accSum: 0 } };
  // A good fix from the pre-ride GPS check (under 20 s old) becomes the start point straight away.
  if (lastGood && Date.now() - lastGood.ts < 20000 && !st.demoGps) j.startLoc = { lat: lastGood.lat, lng: lastGood.lng, acc: lastGood.acc, ts: lastGood.ts };
  await db.save('journeys', j, false);
  live[j.id] = { last: j.startLoc ? { ...j.startLoc } : null };
  if (j.startLoc) await db.put('points', { journeyId: j.id, ts: j.startLoc.ts, lat: j.startLoc.lat, lng: j.startLoc.lng, acc: Math.round(j.startLoc.acc), spd: 0 });
  stopPreview();
  await ensureWatching();
  emit('start');
  return j;
}

export function stopJourney(id) { return serial(() => doStop(id)); }
async function doStop(id) {
  const j = await db.get('journeys', id);
  if (!j || j.status !== 'active') return j;
  const pts = await db.pointsFor(id);
  const last = pts[pts.length - 1];
  j.status = 'done';
  j.endTs = Date.now();
  j.endLoc = last ? { lat: last.lat, lng: last.lng, acc: last.acc, ts: last.ts } : null;
  j.durationMs = j.endTs - j.startTs; // PRD: duration = STOP − START
  j.avgSpeed = j.durationMs ? j.distanceKm / (j.durationMs / 3600000) : 0;
  if (j.gps?.fixes) j.gps.avgAcc = Math.round(j.gps.accSum / j.gps.fixes);
  j.needsReview = true;
  await db.put('journeys', j);
  delete live[id];
  if (!(await activeJourneys()).length) stopWatching();
  emit('stop');
  return j;
}

export function discardJourney(id) { return serial(() => doDiscard(id)); }
async function doDiscard(id) {
  await db.delPoints(id); await db.del('journeys', id); delete live[id];
  if (!(await activeJourneys()).length) stopWatching();
  emit('stop');
}

// One position from the watch, shared by every active journey.
function onPos(p) { return serial(() => handlePos(p)); }
async function handlePos(p) {
  const st = await settings();
  const maxAcc = maxAccOf(st);
  gpsState.accuracy = p.acc; gpsState.lastFix = Date.now(); gpsState.lat = p.lat; gpsState.lng = p.lng;
  gpsState.coarse = p.acc > 150;
  let good = p.acc <= maxAcc;
  if (good) {
    // Drop recent history older than 10 s, then check the fix is physically plausible.
    hist = hist.filter(h => p.ts - h.ts <= 10000 && h.ts < p.ts);
    const prev = hist[hist.length - 1];
    if (prev && haversine(prev, p) / Math.max(0.5, (p.ts - prev.ts) / 1000) > 50) good = false; // > 180 km/h jump
  }
  if (good) {
    gpsState.fixes++;
    // Speed: Doppler speed from the GPS chip when available; otherwise displacement over the last 3–10 s,
    // counted as zero while the movement is within the GPS error (so a parked bike shows 0, not jitter).
    let spd = Number.isFinite(p.speed) && p.speed >= 0 ? p.speed : null;
    if (spd == null) {
      const base = hist.find(h => p.ts - h.ts >= 3000) || hist[0];
      if (base) { const d = haversine(base, p), dt = (p.ts - base.ts) / 1000; spd = d < Math.hypot(base.acc, p.acc) ? 0 : d / dt; }
    }
    p.spdCalc = spd;
    gpsState.speed = spd == null ? null : spd * 3.6;
    hist.push(p);
    lastGood = p;
    gpsState.status = 'good';
  } else {
    gpsState.rejected++;
    gpsState.status = 'weak';
    if (Date.now() - (lastGood?.ts || 0) > 8000) gpsState.speed = null;
  }
  for (const j of await activeJourneys()) await accept(j, p, good, maxAcc);
  emit('fix');
}

async function accept(j, p, good, maxAcc) {
  j.gps ||= { fixes: 0, rejected: 0, bestAcc: null, accSum: 0 };
  if (!good) { j.gps.rejected++; await db.put('journeys', j); return; }
  j.gps.fixes++; j.gps.accSum += p.acc; j.gps.bestAcc = j.gps.bestAcc == null ? Math.round(p.acc) : Math.min(j.gps.bestAcc, Math.round(p.acc));
  const L = live[j.id] ||= { last: null };
  if (!j.startLoc) j.startLoc = { lat: p.lat, lng: p.lng, acc: p.acc, ts: p.ts }; // first GPS lock
  const spd = p.spdCalc; // m/s or null
  if (spd != null) j.maxSpeed = Math.max(j.maxSpeed || 0, spd * 3.6);
  if (L.last) {
    const d = haversine(L.last, p);
    const dt = Math.max(1, (p.ts - L.last.ts) / 1000);
    const noise = Math.max(5, Math.hypot(p.acc || 0, L.last.acc || 0) * 0.5);
    const stationary = Number.isFinite(p.speed) && p.speed < 0.7 && d < Math.max(20, maxAcc);
    if (d < noise || stationary) { await db.put('journeys', j); return; } // jitter, keep the anchor
    if (d / dt > 50) { j.gps.rejected++; await db.put('journeys', j); return; } // > 180 km/h jump: glitch
    j.distanceKm = (j.distanceKm || 0) + d / 1000;
    if (dt > 120) j.gaps = (j.gaps || 0) + 1; // signal lost for a while; straight line used
  }
  L.last = { lat: p.lat, lng: p.lng, acc: p.acc, ts: p.ts };
  j.pointsCount = (j.pointsCount || 0) + 1;
  j.lastFixTs = p.ts;
  await db.put('points', { journeyId: j.id, ts: p.ts, lat: p.lat, lng: p.lng, acc: Math.round(p.acc || 0), spd: spd == null ? null : +(spd * 3.6).toFixed(1) });
  await db.put('journeys', j);
}

// Android app: a foreground location service keeps GPS running with the screen locked.
let bgGen = 0, bgActive = null; // { gen, id } of the current native watcher
function startNativeWatch(background) {
  if (bgActive) return;
  const gen = ++bgGen;
  bgActive = { gen, id: null };
  gpsState.status = 'searching'; gpsState.error = '';
  BG.addWatcher({
    backgroundMessage: background ? 'Tracking your ride. Tap to open RodeOn.' : undefined,
    backgroundTitle: 'RodeOn · Ride ON',
    requestPermissions: true, stale: false, distanceFilter: 0,
  }, (loc, err) => {
    if (bgActive?.gen !== gen) return;
    if (err) {
      gpsState.status = 'error';
      gpsState.error = err.code === 'NOT_AUTHORIZED' ? 'Location permission denied. Allow precise location for RodeOn in Android settings.' : (err.message || 'Location unavailable');
      emit('status'); return;
    }
    if (loc) onPos({ lat: loc.latitude, lng: loc.longitude, acc: loc.accuracy, speed: loc.speed, ts: loc.time || Date.now() });
  }).then(id => { if (bgActive?.gen === gen) bgActive.id = id; else BG.removeWatcher({ id }).catch(() => {}); })
    .catch(e => { if (bgActive?.gen === gen) bgActive = null; gpsState.status = 'error'; gpsState.error = e.message; emit('status'); });
}
function clearNativeWatch() {
  if (!bgActive) return;
  if (bgActive.id) BG.removeWatcher({ id: bgActive.id }).catch(() => {});
  bgActive = null;
}
export const openLocationSettings = () => BG?.openSettings();

function startWatch(background = true) {
  if (isNative) { startNativeWatch(background); return; }
  if (watchId != null) return;
  if (!('geolocation' in navigator)) { gpsState.status = 'error'; gpsState.error = 'This browser has no location support'; emit('status'); return; }
  gpsState.status = 'searching'; gpsState.error = '';
  watchId = navigator.geolocation.watchPosition(
    pos => onPos({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, speed: pos.coords.speed, heading: pos.coords.heading, ts: pos.timestamp || Date.now() }),
    err => {
      if (err.code === 3) { gpsState.status = 'searching'; emit('status'); return; } // timeout: keep waiting for a lock
      gpsState.status = 'error';
      gpsState.error = err.code === 1 ? 'Location permission denied' : (err.message || 'Location unavailable');
      emit('status');
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}

export async function ensureWatching() {
  const act = await activeJourneys();
  if (!act.length) return;
  for (const j of act) {
    if (!live[j.id]) {
      const pts = await db.pointsFor(j.id);
      const last = pts[pts.length - 1];
      live[j.id] = { last: last ? { lat: last.lat, lng: last.lng, acc: last.acc, ts: last.ts } : null };
    }
  }
  const st = await settings();
  gpsState.mode = 'ride';
  if (st.demoGps) { if (!demoTimer) runDemo(); } else startWatch();
  if (st.keepAwake !== false) requestWakeLock();
  emit('status');
}

// Pre-ride GPS check: watch for a while on the home screen so the rider sees the lock and accuracy before START.
export async function startPreview(ms = 90000) {
  if ((await activeJourneys()).length) return;
  const st = await settings();
  if (st.demoGps) return;
  gpsState.mode = 'preview';
  startWatch(false);
  clearTimeout(previewTimer);
  previewTimer = setTimeout(stopPreview, ms);
  emit('status');
}
export function stopPreview() {
  clearTimeout(previewTimer); previewTimer = null;
  if (gpsState.mode === 'preview') { clearNativeWatch(); if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null; gpsState.mode = 'off'; gpsState.status = 'idle'; emit('status'); }
}

function stopWatching() {
  clearNativeWatch();
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null; clearInterval(demoTimer); demoTimer = null; gpsState.status = 'idle'; gpsState.mode = 'off'; gpsState.speed = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* not allowed */ }
}
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && (await activeJourneys()).length) { const st = await settings(); if (st.keepAwake !== false) requestWakeLock(); } });
export const wakeLockActive = () => !!wakeLock;

// Demo GPS: a simulated ride around Bengaluru, for trying the app on a desktop.
const demo = { pos: null, heading: 0 };
function runDemo() {
  demo.pos = demo.pos || { lat: 12.9352, lng: 77.6245 };
  gpsState.status = 'searching';
  demoTimer = setInterval(() => {
    demo.heading += (Math.random() - 0.5) * 0.6;
    const metres = 30 + Math.random() * 25; // ~36–66 km/h at a 3 s tick
    demo.pos = { lat: demo.pos.lat + (metres / 111320) * Math.cos(demo.heading), lng: demo.pos.lng + (metres / (111320 * Math.cos(demo.pos.lat * Math.PI / 180))) * Math.sin(demo.heading) };
    onPos({ ...demo.pos, acc: 5 + Math.random() * 6, speed: metres / 3, ts: Date.now() });
  }, 3000);
}
export async function restartTracking() { stopWatching(); await ensureWatching(); }
