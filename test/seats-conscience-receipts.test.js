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

test('runCouncil uses default seats when requested and keeps default fallback intact', async () => {
  const dir = tmp();
  const seenAgents = [];
  const runner = async (_prompt, meta) => {
    seenAgents.push({ agent: meta.agent, kind: meta.kind, round: meta.round });
    if (meta.kind === 'verdict') {
      return JSON.stringify({
        consensus: 'Proceed with bounded rollout.',
        key_disagreement: 'None material.',
        recommended_move: 'Ship WAL mode.',
        next_action: 'Enable in staging.',
        summary: 'Ship WAL mode in staging.',
      });
    }
    return 'STANCE: PROCEED\nEvidence supports this move.';
  };

  const legacyThread = await civ.runCouncil('@research @build Should we adopt SQLite WAL mode?', {
    dataDir: dir,
    runner,
  });
  assert.equal(legacyThread.status, 'completed');
  assert.deepEqual(legacyThread.specialists, ['research', 'build']);
  assert.equal(legacyThread.receipt, undefined);

  seenAgents.length = 0;
  const defaultSeatThread = await civ.runCouncil('@Memory @Build Should we revisit our caching lesson?', {
    dataDir: dir,
    seats: 'default',
    runner,
  });
  assert.equal(defaultSeatThread.status, 'completed');
  assert.deepEqual(defaultSeatThread.specialists, ['memory', 'build']);
  assert.equal(defaultSeatThread.consensusShortCircuited, true);
  assert.ok(seenAgents.some(call => call.agent === 'memory' && call.kind === 'stance'));
  assert.ok(seenAgents.some(call => call.agent === 'build' && call.kind === 'stance'));
});

test('runCouncil runs custom seat registry and persists verifiable SHA-256 receipts', async () => {
  const dir = tmp();
  const receiptsDir = path.join(dir, 'receipts');
  const registry = civ.createSeatRegistry({
    includeDefaults: true,
    seats: [
      {
        id: 'safety',
        label: 'Safety',
        lens: 'What is the worst realistic failure mode?',
        persona: 'Incident reviewer who prioritizes blast radius.',
        keywords: ['failure', 'incident', 'rollback', 'outage'],
      },
    ],
  });

  const prompts = [];
  const runner = async (prompt, meta) => {
    prompts.push({ agent: meta.agent, round: meta.round, kind: meta.kind, prompt });
    if (meta.kind === 'verdict') {
      return JSON.stringify({
        consensus: 'Run rollback drill before shipping.',
        key_disagreement: 'Safety wants a delay while Build wants to ship.',
        recommended_move: 'Ship after rollback drill passes.',
        next_action: 'Schedule Friday morning drill.',
        summary: 'Ship after rollback drill passes.',
      });
    }
    if (meta.agent === 'safety') {
      return 'STANCE: REJECT\nUnverified rollback path creates outage risk.';
    }
    return 'STANCE: PROCEED\nBuild is tested and ready to ship.';
  };

  const thread = await civ.runCouncil('@Build @Safety Should we ship on Friday?', {
    dataDir: dir,
    seatRegistry: registry,
    receiptsDir,
    runner,
  });

  assert.equal(thread.status, 'completed');
  assert.deepEqual(thread.specialists, ['build', 'safety']);
  assert.equal(thread.consensusShortCircuited, false);
  assert.ok(prompts.some(p => p.agent === 'safety' && p.round === 1 && p.prompt.includes('What is the worst realistic failure mode?')));
  assert.ok(prompts.some(p => p.agent === 'safety' && p.round === 2));

  // Verify custom seat did not inflate orchestrator debate count.
  const orchState = civ.loadAgentState('orchestrator', { dataDir: dir });
  assert.equal(orchState.stats.council_debates, 1);

  // Verify SHA-256 receipt persistence and tamper detection.
  assert.ok(thread.receipt && thread.receipt.id === thread.id);
  assert.deepEqual(civ.listReceipts(receiptsDir), [thread.id]);
  const loaded = civ.loadReceipt(receiptsDir, thread.id);
  assert.equal(civ.verifyReceipt(loaded), true);
  assert.deepEqual(loaded.seats, ['build', 'safety']);
  assert.equal(loaded.consensus, false);
  assert.equal(loaded.rounds.length, 4);
  loaded.outcome = 'Tampered outcome';
  assert.equal(civ.verifyReceipt(loaded), false);
});

test('runCouncil supports seats array, CIVILIZATION_SEATS_FILE and persistReceipt default directory', async () => {
  const dir = tmp();
  const seatsFile = path.join(dir, 'seats.json');
  fs.writeFileSync(seatsFile, JSON.stringify([
    { id: 'editor', label: 'Editor', lens: 'Is this clear to a stranger?', keywords: ['copy', 'clarity'] },
  ]));

  const runner = async (_prompt, meta) => {
    if (meta.kind === 'verdict') {
      return JSON.stringify({
        consensus: 'Clarity check complete.',
        key_disagreement: 'None.',
        recommended_move: 'Publish draft.',
        next_action: 'Review final wording.',
        summary: 'Publish draft.',
      });
    }
    return 'STANCE: PROCEED\nClear enough for readers.';
  };

  const prevSeatsEnv = process.env.CIVILIZATION_SEATS_FILE;
  process.env.CIVILIZATION_SEATS_FILE = seatsFile;
  try {
    const dry = await civ.runCouncil('Check copy clarity', { dataDir: dir, dryRun: true });
    assert.equal(dry.seatRegistry, true);
    assert.deepEqual(dry.specialists, ['editor']);

    const thread = await civ.runCouncil('Check copy clarity', {
      dataDir: dir,
      persistReceipt: true,
      runner,
    });
    const defaultReceiptsDir = path.join(dir, 'receipts');
    assert.deepEqual(civ.listReceipts(defaultReceiptsDir), [thread.id]);
    assert.equal(civ.verifyReceipt(civ.loadReceipt(defaultReceiptsDir, thread.id)), true);
  } finally {
    if (prevSeatsEnv === undefined) delete process.env.CIVILIZATION_SEATS_FILE;
    else process.env.CIVILIZATION_SEATS_FILE = prevSeatsEnv;
  }
});
