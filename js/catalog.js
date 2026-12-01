// Satellite catalogue: which CelesTrak groups we load, how we categorise them, and TLE parsing.
// No browser APIs here, so the same file is used by the page, the download script and the tests.

export const CATEGORIES = {
  stations: { label: 'Estações espaciais', emoji: '🏠', color: '#ffd34d', size: 5 },
  cubesat:  { label: 'CubeSats',           emoji: '🧊', color: '#52f2a1', size: 3 },
  amateur:  { label: 'Radioamador',        emoji: '📻', color: '#3fd0ff', size: 3 },
  gps:      { label: 'GPS',                emoji: '🧭', color: '#7d95ff', size: 3 },
  weather:  { label: 'Meteorológicos',     emoji: '⛅', color: '#c99bff', size: 3 },
  visual:   { label: 'Brilhantes',         emoji: '✨', color: '#ffffff', size: 3 },
  starlink: { label: 'Starlink',           emoji: '📡', color: '#8fa3b8', size: 2 },
  other:    { label: 'Outros',             emoji: '🛰️', color: '#b0b0b0', size: 2 },
  debris:   { label: 'Lixo espacial',      emoji: '🗑️', color: '#ff5a5a', size: 2 },
};

// Lower index wins when the same object appears in more than one group.
export const CATEGORY_ORDER = Object.keys(CATEGORIES);

export const ORIGINS = {
  fengyun: 'Destroço do satélite chinês Fengyun-1C, destruído num teste antissatélite em 2007.',
  collision2009: 'Destroço da colisão entre o Iridium 33 e o Cosmos 2251 em 2009, a primeira colisão acidental entre dois satélites.',
};

export const GROUPS = [
  { id: 'stations', query: 'GROUP=stations', cat: 'stations' },
  { id: 'cubesat', query: 'GROUP=cubesat', cat: 'cubesat' },
  { id: 'amateur', query: 'GROUP=amateur', cat: 'amateur' },
  { id: 'gps', query: 'GROUP=gps-ops', cat: 'gps' },
  { id: 'weather', query: 'GROUP=weather', cat: 'weather' },
  { id: 'visual', query: 'GROUP=visual', cat: 'visual' },
  { id: 'starlink', query: 'GROUP=starlink', cat: 'starlink' },
  // Debris clouds, by launch (international designator). Intact objects from the same launch go to "other".
  { id: 'deb-fengyun-1c', query: 'INTDES=1999-025', cat: 'debris', origin: 'fengyun' },
  { id: 'deb-cosmos-2251', query: 'INTDES=1993-036', cat: 'debris', origin: 'collision2009' },
  { id: 'deb-iridium-33', query: 'INTDES=1997-051', cat: 'debris', origin: 'collision2009' },
].map((g) => ({ ...g, file: `${g.id}.txt` }));

export function celestrakUrl(group) {
  return `https://celestrak.org/NORAD/elements/gp.php?${group.query}&FORMAT=tle`;
}

// TLE checksum: sum of digits, '-' counts as 1, modulo 10, compared with column 69.
export function tleChecksumOk(line) {
  if (line.length < 69) return false;
  let sum = 0;
  for (let i = 0; i < 68; i++) {
    const c = line[i];
    if (c >= '0' && c <= '9') sum += c.charCodeAt(0) - 48;
    else if (c === '-') sum += 1;
  }
  return sum % 10 === Number(line[68]);
}

// Parses 3-line (name + 2 lines) or bare 2-line TLE text.
export function parseTLE(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length);
  const sats = [];
  let invalid = 0;
  for (let i = 0; i < lines.length; i++) {
    const l1 = lines[i], l2 = lines[i + 1];
    if (!(l1?.startsWith('1 ') && l2?.startsWith('2 '))) continue;
    const prev = lines[i - 1];
    const name = prev && !prev.startsWith('1 ') && !prev.startsWith('2 ') ? prev.trim().replace(/^0 /, '') : `NORAD ${l1.slice(2, 7).trim()}`;
    i++;
    if (!tleChecksumOk(l1) || !tleChecksumOk(l2) || l1.slice(2, 7) !== l2.slice(2, 7)) { invalid++; continue; }
    sats.push({ name, norad: Number(l1.slice(2, 7)), l1, l2 });
  }
  return { sats, invalid };
}

export function categorize(group, name) {
  if (group.cat === 'debris' && !/\bDEB\b/.test(name)) return 'other';
  return group.cat;
}

// texts: { [groupId]: tleText } -> deduplicated list of { name, norad, l1, l2, cat, origin }
export function mergeCatalog(texts) {
  const byId = new Map();
  for (const group of GROUPS) {
    const text = texts[group.id];
    if (!text) continue;
    for (const s of parseTLE(text).sats) {
      const cat = categorize(group, s.name);
      const rec = { ...s, cat, origin: cat === 'debris' ? group.origin : undefined };
      const old = byId.get(s.norad);
      if (!old || CATEGORY_ORDER.indexOf(cat) < CATEGORY_ORDER.indexOf(old.cat)) byId.set(s.norad, rec);
    }
  }
  return [...byId.values()];
}
