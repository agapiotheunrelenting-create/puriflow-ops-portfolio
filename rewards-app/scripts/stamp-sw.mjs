/* Gives each build's service worker its own name, so a new version is noticed and the old files are cleared. */
import { readFileSync, writeFileSync } from 'node:fs';
const file = new URL('../dist/sw.js', import.meta.url);
const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
writeFileSync(file, readFileSync(file, 'utf8').replaceAll('__BUILD__', stamp));
console.log(`sw.js stamped ${stamp}`);
