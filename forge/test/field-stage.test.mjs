// @ts-check
// The field map's playback, without a canvas: what a delivery of events leaves on the stage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvent, emptyField } from '../static/app/src/field/state.js';

// browser code: loaded by address, so the backend's typecheck (no DOM) does not read it; the UI's own typecheck does
const { Stage } = await import(new URL('../static/app/src/field/stage.js', import.meta.url).href);

/** A stage that lays out and draws nothing, but plays events as the real one does. @returns {any} */
function stage() {
  const s = Object.create(Stage.prototype);
  return Object.assign(s, { w: 800, h: 400, target: emptyField(), shown: emptyField(), queue: [], effects: [], beacons: [], springs: new Map(), agents: new Map(), heat: new Map(), reduced: false,
    laid: 0, ready() { s.laid = s.shown.files.length; }, labelSprings() {}, wake() {} });
}

test('the start and the file list in one delivery: the map still gets its files', () => {
  /** @type {any[]} */
  const events = [
    { seq: 1, at_ms: 0, type: 'run.started', data: { repo: 'acme/shop', ref: 'a'.repeat(40), tickets: [{ key: 'SHOP-1', title: 'One' }] } },
    { seq: 2, at_ms: 5, type: 'repo.mapped', data: { files: [['src/a.js', 10], ['src/b.js', 20]], total_files: 2 } },
  ];
  const s = stage();
  s.setState(events.reduce(applyEvent, emptyField()));
  assert.equal(s.queue.length, 2);
  while (s.queue.length) s.play(s.queue.shift().event, 0);
  assert.equal(s.shown.lastSeq, 2, 'both events were played');
  assert.equal(s.laid, 2, 'and the files are laid out');
});
