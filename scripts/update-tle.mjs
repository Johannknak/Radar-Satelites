// Downloads the TLE groups listed in js/catalog.js from CelesTrak into data/.
// Runs in GitHub Actions before every deploy (and every 6 h), or locally with `npm run tle`.
import { mkdir, writeFile } from 'node:fs/promises';
import { GROUPS, celestrakUrl, parseTLE } from '../js/catalog.js';

const outDir = new URL('../data/', import.meta.url);
await mkdir(outDir, { recursive: true });

const manifest = { updated: new Date().toISOString(), source: 'CelesTrak (https://celestrak.org)', groups: {} };
let ok = 0;

for (const group of GROUPS) {
  const url = celestrakUrl(group);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'radar-satelites (GitHub Actions)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const { sats, invalid } = parseTLE(text);
    if (!sats.length) throw new Error(`no TLEs in response: ${text.slice(0, 80).trim()}`);
    await writeFile(new URL(group.file, outDir), text);
    manifest.groups[group.id] = { count: sats.length, invalid };
    ok++;
    console.log(`✔ ${group.id.padEnd(18)} ${String(sats.length).padStart(5)} objects`);
  } catch (err) {
    console.warn(`✘ ${group.id.padEnd(18)} ${err.message}  (${url})`);
  }
  await new Promise((r) => setTimeout(r, 1500)); // be polite to CelesTrak
}

await writeFile(new URL('manifest.json', outDir), JSON.stringify(manifest, null, 2));
console.log(`${ok}/${GROUPS.length} groups downloaded.`);
if (!ok) process.exit(1);
