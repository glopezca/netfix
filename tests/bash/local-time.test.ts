/**
 * PCs and servers keep their owner's clock: the browser's zone, summer time included (CET +0100 in winter, CEST +0200
 * in summer), in any zone; `date -u` and routers stay in UTC.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setDeviceTimeZone, wallMs, zoneAbbr, zoneOffsetText } from '../../src/core/clock.ts';
import { strftime } from '../../src/bash/prompt.ts';
import { makeEnv, runScript } from './harness.ts';

const WINTER = Date.UTC(2026, 0, 15, 17, 30, 0);
const SUMMER = Date.UTC(2026, 6, 15, 17, 30, 0);

afterEach(() => setDeviceTimeZone(undefined));

test('Spain: CET (UTC+1) in winter, CEST (UTC+2) in summer, and back', () => {
  setDeviceTimeZone('Europe/Madrid');
  assert.equal(strftime('%H:%M %Z %z', WINTER), '18:30 CET +0100');
  assert.equal(strftime('%H:%M %Z %z', SUMMER), '19:30 CEST +0200');
  // The changes of 2026: 29 March at 01:00 UTC (02:00 → 03:00) and 25 October at 01:00 UTC (03:00 → 02:00).
  assert.equal(strftime('%H:%M %Z', Date.UTC(2026, 2, 29, 0, 59)), '01:59 CET');
  assert.equal(strftime('%H:%M %Z', Date.UTC(2026, 2, 29, 1, 0)), '03:00 CEST');
  assert.equal(strftime('%H:%M %Z', Date.UTC(2026, 9, 25, 0, 59)), '02:59 CEST');
  assert.equal(strftime('%H:%M %Z', Date.UTC(2026, 9, 25, 1, 0)), '02:00 CET');
  assert.equal(strftime('%H:%M %Z', WINTER, true), '17:30 UTC', 'date -u');
});

test('any zone: its offset (halves included) and its name where tzdata has one', () => {
  const cases: readonly (readonly [string, number, string])[] = [
    ['America/New_York', WINTER, '12:30 EST -0500'], ['America/New_York', SUMMER, '13:30 EDT -0400'],
    ['Asia/Kolkata', WINTER, '23:00 IST +0530'], ['Australia/Sydney', WINTER, '04:30 AEDT +1100'],
    ['America/Sao_Paulo', WINTER, '14:30 -03 -0300'], ['UTC', WINTER, '17:30 UTC +0000'],
  ];
  for (const [zone, at, want] of cases) {
    setDeviceTimeZone(zone);
    assert.equal(strftime('%H:%M %Z %z', at), want, zone);
  }
  setDeviceTimeZone('Asia/Kolkata');
  assert.equal(strftime('%Y-%m-%d', Date.UTC(2026, 0, 15, 20, 0)), '2026-01-16', 'the date turns with the zone');
  assert.equal(new Date(wallMs(WINTER)).getUTCHours(), 23);
  assert.equal(zoneAbbr(WINTER), 'IST');
  assert.equal(zoneOffsetText(WINTER), '+0530');
});

test('date on a PC prints its local time and zone; -u and -R as GNU date', () => {
  setDeviceTimeZone('Europe/Madrid');
  const env = makeEnv();
  const out = runScript('date -d @1784136600; date -u -d @1784136600; date -R -d @1784136600', { env }).out.split('\n');
  assert.deepEqual(out.slice(0, 3), ['Wed Jul 15 19:30:00 CEST 2026', 'Wed Jul 15 17:30:00 UTC 2026', 'Wed, 15 Jul 2026 19:30:00 +0200']);
});
