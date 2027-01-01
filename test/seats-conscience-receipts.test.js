'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const civ = require('../src/index');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-seats-'));

test('default team has five foundational seats with distinct lenses', () => {
  const registry = civ.createSeatRegistry();
  assert.deepEqual(registry.list().map(seat => seat.id), ['memory', 'research', 'build', 'network', 'operations']);
  assert.equal(new Set(registry.list().map(seat => seat.lens)).size, 5);
});

test('teams can be any size and custom seats must bring a new lens', () => {
  const small = civ.createSeatRegistry({ seats: [{ id: 'editor', lens: 'Is this clear to a stranger?' }] });
  assert.equal(small.size(), 1);
  const big = civ.createSeatRegistry({ includeDefaults: true, seats: [{ id: 'safety', lens: 'What is the worst realistic failure?' }] });
  assert.equal(big.size(), 6);
  assert.throws(() => big.add({ id: 'copy', lens: 'what is the worst realistic failure?' }), /repeats the lens/);
  assert.throws(() => big.add({ id: 'Bad Id', lens: 'x' }), /Invalid seat id/);
  assert.throws(() => civ.createSeatRegistry({ seats: [] }), /at least one seat/);
});

test('selection honours @summons, then keyword ranking, and briefs are bounded', () => {
  const registry = civ.createSeatRegistry({ includeDefaults: true });
  assert.deepEqual(registry.select('@Build @operations go or no go?'), ['build', 'operations']);
  assert.equal(registry.select('Compare the benchmark evidence', { max: 1 })[0], 'research');
  const brief = registry.brief('build', { lessons: ['x'.repeat(400)], maxChars: 300 });
  assert.ok(brief.length <= 300);
  assert.equal(registry.brief('build'), registry.brief('build'));
});

test('ledger assimilates trail lessons, dedupes repeats and promotes recurring ones', () => {
  const dir = tmp();
  const registry = civ.createSeatRegistry({ includeDefaults: true });
  const conscience = civ.createConscience({ file: path.join(dir, 'ledger.json'), registry });
  const lesson = 'Measure cold start latency before adding a cache layer.';
  const first = conscience.assimilate([{ project: 'api latency test', lesson }, { outcome: 'no lesson here' }]);
  assert.equal(first.added, 1);
  assert.equal(first.playbook, 0);
  const second = conscience.assimilate([{ seat: 'build', lesson }]);
  assert.equal(second.added, 0);
  assert.equal(second.playbook, 1);
  assert.deepEqual(conscience.lessons('build'), [lesson]);
  assert.match(conscience.brief('build'), /Lessons: - Measure cold start/);
});

test('conscience warns before a repeated mistake and reads JSONL trails', () => {
  const dir = tmp();
  const registry = civ.createSeatRegistry({ includeDefaults: true });
  const conscience = civ.createConscience({ file: path.join(dir, 'ledger.json'), registry });
  const line = JSON.stringify({ seat: 'operations', lesson: 'Price the vendor monitoring cost before signing a contract.' });
  const trail = path.join(dir, 'trail.jsonl');
  fs.writeFileSync(trail, `${line}\nnot json\n${line}\n`);
  assert.equal(conscience.assimilate(trail).playbook, 1);
  const warnings = conscience.check('We plan to sign a vendor contract this week', { seat: 'operations' });
  assert.equal(warnings.length, 1);
  assert.equal(conscience.check('Paint the office walls').length, 0);
});

test('ledger keeps at most eight lessons per seat', () => {
  const dir = tmp();
  const registry = civ.createSeatRegistry({ includeDefaults: true });
  const conscience = civ.createConscience({ file: path.join(dir, 'ledger.json'), registry });
  conscience.assimilate(Array.from({ length: 12 }, (_, i) => ({ seat: 'build', lesson: `Unique lesson number ${i} about deployment` })));
  assert.equal(conscience.lessons('build').length, 8);
});

test('debate receipts persist to disk, reload and detect tampering', () => {
  const dir = tmp();
  const receipt = civ.saveReceipt(dir, {
    id: 'debate-000001', topic: 'Adopt SQLite WAL mode?', seats: ['research', 'build'], consensus: true, outcome: 'Proceed',
    rounds: [{ round: 1, seat: 'research', stance: 'PROCEED', text: 'Benchmarks favour WAL.' }],
  });
  assert.deepEqual(civ.listReceipts(dir), ['debate-000001']);
  const loaded = civ.loadReceipt(dir, 'debate-000001');
  assert.equal(loaded.digest, receipt.digest);
  assert.equal(civ.verifyReceipt(loaded), true);
  loaded.outcome = 'Reject';
  assert.equal(civ.verifyReceipt(loaded), false);
  assert.throws(() => civ.loadReceipt(dir, '../escape'), /Invalid receipt id/);
  assert.throws(() => civ.saveReceipt(dir, { topic: '', seats: [], rounds: [] }), /needs a topic/);
  assert.deepEqual(civ.listReceipts(path.join(dir, 'missing')), []);
});
