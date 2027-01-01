'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWriteJson, clampText } = require('./runtime');

const idOf = value => /^[a-z0-9][a-z0-9_-]{5,63}$/.test(value || '');
const digest = body => crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');

// Persists one debate as a tamper-evident JSON receipt on disk.
function saveReceipt(dir, { topic, seats, rounds, consensus, outcome = '', id }) {
  const body = {
    id: id || `debate-${crypto.randomBytes(6).toString('hex')}`,
    topic: clampText(topic, 500),
    seats: [...seats],
    rounds: rounds.map(round => ({
      round: round.round, seat: round.seat, stance: round.stance, text: clampText(round.text, 1000),
    })),
    consensus: Boolean(consensus),
    outcome: clampText(outcome, 500),
  };
  if (!idOf(body.id)) throw new Error('Invalid receipt id');
  if (!body.topic || !body.seats.length) throw new Error('A receipt needs a topic and seats');
  const receipt = { ...body, digest: digest(body) };
  atomicWriteJson(path.join(dir, `${body.id}.json`), receipt);
  return receipt;
}

function loadReceipt(dir, id) {
  if (!idOf(id)) throw new Error('Invalid receipt id');
  return JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
}

function verifyReceipt(receipt) {
  const { digest: stored, ...body } = receipt;
  return stored === digest(body);
}

function listReceipts(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => name.slice(0, -5));
}

module.exports = { saveReceipt, loadReceipt, verifyReceipt, listReceipts };
