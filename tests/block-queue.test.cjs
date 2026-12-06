'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'audio', 'block-queue.mjs')).href);

function render(q, f0, n) {
  const log = [];
  q.process(f0, n, function (v) { log.push(['fire', v]); }, function (off, len) { log.push(['run', off, len]); });
  return log;
}

test('BlockQueue splits a block exactly at event frames', async function () {
  const { BlockQueue } = await load();
  const q = new BlockQueue();
  q.push(1000 + 10, 'a'); q.push(1000 + 10, 'b'); q.push(1000 + 100, 'c'); q.push(1000 + 128, 'next block');
  assert.deepEqual(render(q, 1000, 128), [['run', 0, 10], ['fire', 'a'], ['fire', 'b'], ['run', 10, 90], ['fire', 'c'], ['run', 100, 28]]);
  assert.equal(q.length, 1);
  assert.deepEqual(render(q, 1128, 128), [['fire', 'next block'], ['run', 0, 128]]);
});

test('BlockQueue fires late events at the start of the block and keeps insertion order', async function () {
  const { BlockQueue } = await load();
  const q = new BlockQueue();
  q.push(50, 'late'); q.push(20, 'later still'); q.push(500, 'future'); q.push(500, 'future 2');
  assert.deepEqual(render(q, 100, 128), [['fire', 'later still'], ['fire', 'late'], ['run', 0, 128]]);
  assert.deepEqual(render(q, 500, 128).filter(function (x) { return x[0] === 'fire'; }).map(function (x) { return x[1]; }), ['future', 'future 2']);
});

test('BlockQueue clear drops pending events and survives compaction of a large backlog', async function () {
  const { BlockQueue, frameOf } = await load();
  const q = new BlockQueue();
  for (let i = 0; i < 5000; i++) q.push(0, i);
  let seen = 0;
  q.process(0, 128, function () { seen++; }, function () {});
  assert.equal(seen, 5000);
  assert.equal(q.length, 0);
  q.push(1e6, 'x'); q.clear();
  assert.equal(q.length, 0);
  assert.equal(frameOf(0, 48000, 777), 777);
  assert.equal(frameOf(2, 48000, 777), 96000);
  assert.equal(frameOf(0.001, 48000, 777), 777);
});
