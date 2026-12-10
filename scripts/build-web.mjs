// Copies the static web app into www/ for the Android (Capacitor) build.
import { rmSync, mkdirSync, cpSync } from 'node:fs';
const out = 'www';
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of ['index.html', 'styles.css', 'sw.js', 'manifest.webmanifest', 'js', 'icons', 'vendor', 'fonts']) cpSync(f, `${out}/${f}`, { recursive: true });
console.log('Web assets copied to www/');
