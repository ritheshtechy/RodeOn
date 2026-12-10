// Bridge to the Android app (Capacitor). Everything here is a no-op in a normal browser.
const C = window.Capacitor;
export const isNative = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
const reg = name => (isNative ? C.registerPlugin(name) : null);
export const BG = reg('BackgroundGeolocation');
export const Widget = reg('RodeOnWidget');
export const App = reg('App');
export const LN = reg('LocalNotifications');
export const Browser = reg('Browser');
export const FS = reg('Filesystem');
export const Share = reg('Share');

// Save a file into the app cache and open Android's share sheet (WebView cannot download blobs).
export async function shareFile(name, blob) {
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  const { uri } = await FS.writeFile({ path: name, data, directory: 'CACHE' });
  await Share.share({ title: name, files: [uri], dialogTitle: 'Save or send ' + name });
}

const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 2000000000; };

// Document expiry reminders as real Android alarms, so they fire even if RodeOn is never opened.
let lastSig = '';
export async function scheduleDocReminders(docs, offsets, enabled, label) {
  if (!LN) return;
  const items = [];
  if (enabled) {
    const now = Date.now();
    for (const d of docs) {
      if (!d.expiryDate) continue;
      const [y, m, dd] = d.expiryDate.split('-').map(Number);
      for (const o of offsets) {
        const at = new Date(y, m - 1, dd - o, 9, 0, 0);
        if (at.getTime() <= now) continue;
        items.push({ id: hash(`${d.id}|${d.expiryDate}|${o}`), title: `${label(d)} ${o ? `expires in ${o} day${o > 1 ? 's' : ''}` : 'expires today'}`, body: 'Renew it and upload the new copy in RodeOn.', schedule: { at, allowWhileIdle: true }, smallIcon: 'ic_stat_rodeon', extra: { url: '#vehicle' } });
      }
    }
  }
  const sig = JSON.stringify(items.map(i => [i.id, +i.schedule.at]));
  if (sig === lastSig) return;
  lastSig = sig;
  try {
    const pending = await LN.getPending();
    if (pending.notifications?.length) await LN.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    if (!items.length) return;
    let perm = await LN.checkPermissions();
    if (perm.display !== 'granted') perm = await LN.requestPermissions();
    if (perm.display === 'granted') await LN.schedule({ notifications: items.slice(0, 60) });
  } catch (e) { console.warn('reminders', e); }
}
