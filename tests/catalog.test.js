import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, CATEGORIES, celestrakUrl, tleChecksumOk, parseTLE, mergeCatalog } from '../js/catalog.js';

export const ISS_TLE = `ISS (ZARYA)
1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927
2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537`;

test('checksum accepts a valid TLE and rejects a corrupted one', () => {
  const [, l1, l2] = ISS_TLE.split('\n');
  assert.equal(tleChecksumOk(l1), true);
  assert.equal(tleChecksumOk(l2), true);
  assert.equal(tleChecksumOk(l1.replace('51782528', '51782529')), false);
});

test('parses 3-line TLEs with CRLF and blank lines', () => {
  const text = `\r\n${ISS_TLE.replace(/\n/g, '\r\n')}\r\n\r\n`;
  const { sats, invalid } = parseTLE(text);
  assert.equal(invalid, 0);
  assert.equal(sats.length, 1);
  assert.equal(sats[0].name, 'ISS (ZARYA)');
  assert.equal(sats[0].norad, 25544);
});

test('parses bare 2-line TLEs and names them by NORAD id', () => {
  const { sats } = parseTLE(ISS_TLE.split('\n').slice(1).join('\n'));
  assert.equal(sats[0].name, 'NORAD 25544');
});

test('drops TLEs with bad checksums', () => {
  const { sats, invalid } = parseTLE(ISS_TLE.replace('2927', '2928'));
  assert.equal(sats.length, 0);
  assert.equal(invalid, 1);
});

test('merge deduplicates and keeps the most specific category', () => {
  const merged = mergeCatalog({ visual: ISS_TLE, stations: ISS_TLE });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].cat, 'stations');
});

test('debris groups: pieces are debris, intact objects are "other"', () => {
  const deb = ISS_TLE.replace('ISS (ZARYA)', 'FENGYUN 1C DEB');
  assert.equal(mergeCatalog({ 'deb-fengyun-1c': deb })[0].cat, 'debris');
  assert.equal(mergeCatalog({ 'deb-fengyun-1c': deb })[0].origin, 'fengyun');
  const intact = ISS_TLE.replace('ISS (ZARYA)', 'IRIDIUM 32');
  assert.equal(mergeCatalog({ 'deb-iridium-33': intact })[0].cat, 'other');
});

test('every group maps to a known category and a CelesTrak URL', () => {
  const ids = new Set();
  for (const g of GROUPS) {
    assert.ok(CATEGORIES[g.cat], g.id);
    assert.ok(!ids.has(g.id)); ids.add(g.id);
    assert.match(celestrakUrl(g), /^https:\/\/celestrak\.org\/NORAD\/elements\/gp\.php\?(GROUP|INTDES)=[\w-]+&FORMAT=tle$/);
  }
});
