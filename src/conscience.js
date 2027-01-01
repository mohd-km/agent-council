'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const { clampText, atomicWriteJson, withFileLock } = require('./runtime');

const LIMITS = { lessonsPerSeat: 8, lessonChars: 180, playbookRules: 50, promoteAt: 2 };

const lessonOf = event => clampText(event?.lesson || event?.correction || '', LIMITS.lessonChars);
const keyOf = text => crypto.createHash('sha256').update(text.toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 16);
const words = text => new Set(String(text).toLowerCase().match(/[a-z0-9]{4,}/g) || []);

function readTrail(trail) {
  if (Array.isArray(trail)) return trail;
  const events = [];
  for (const line of fs.readFileSync(trail, 'utf8').split('\n')) {
    try { if (line.trim()) events.push(JSON.parse(line)); } catch { /* skip a damaged line */ }
  }
  return events;
}

// Living Evolution Ledger: lessons from execution trails, kept per seat and bounded.
// Playbook Conscience: rules that warn a seat before it repeats a known mistake. No model calls.
function createConscience({ file, registry }) {
  if (!file) throw new Error('A ledger file is required');
  const load = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { seats: {}, playbook: [] }; }
  };

  function seatFor(event) {
    const explicit = String(event.seat || '').toLowerCase();
    if (explicit && registry.get(explicit)) return explicit;
    return registry.select([event.project, event.outcome, event.lesson, event.correction].filter(Boolean).join(' '), { max: 1 })[0];
  }

  return {
    // Reads events (array or JSONL path). Counts repeats, drops the oldest lessons past the cap,
    // and promotes a lesson to the playbook once it has recurred.
    assimilate(trail) {
      return withFileLock(file, () => {
        const ledger = load();
        let added = 0;
        for (const event of readTrail(trail)) {
          const text = lessonOf(event);
          if (!text) continue;
          const seat = seatFor(event);
          const list = ledger.seats[seat] ||= [];
          const key = keyOf(text);
          const known = list.find(entry => entry.key === key);
          if (known) {
            known.count += 1;
          } else {
            list.push({ key, text, count: 1 });
            added += 1;
            if (list.length > LIMITS.lessonsPerSeat) {
              list.sort((a, b) => b.count - a.count);
              list.length = LIMITS.lessonsPerSeat;
            }
          }
          const entry = known || list.find(item => item.key === key);
          if (entry && entry.count >= LIMITS.promoteAt && !ledger.playbook.some(rule => rule.key === key)) {
            ledger.playbook.push({ key, seat, rule: text });
            ledger.playbook = ledger.playbook.slice(-LIMITS.playbookRules);
          }
        }
        atomicWriteJson(file, ledger);
        return { added, seats: Object.keys(ledger.seats).length, playbook: ledger.playbook.length };
      });
    },
    lessons(seat) {
      return (load().seats[seat] || []).slice().sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)).map(entry => entry.text);
    },
    // Proactive check: returns playbook rules that overlap a plan before the seat acts.
    check(plan, { seat } = {}) {
      const planWords = words(plan);
      return load().playbook
        .filter(rule => !seat || rule.seat === seat)
        .map(rule => ({ ...rule, overlap: [...words(rule.rule)].filter(word => planWords.has(word)).length }))
        .filter(rule => rule.overlap >= 2)
        .sort((a, b) => b.overlap - a.overlap)
        .map(({ seat: owner, rule }) => ({ seat: owner, rule }));
    },
    brief(seat, options = {}) {
      return registry.brief(seat, { ...options, lessons: this.lessons(seat).slice(0, 5) });
    },
  };
}

module.exports = { LIMITS, createConscience };
