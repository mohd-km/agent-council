'use strict';

const { clampText } = require('./runtime');

const SEAT_ID = /^[a-z][a-z0-9_-]{1,31}$/;
const MAX_SEATS = 64;

// Five foundational seats. Each one has a distinct cognitive lens, not just a different topic.
const DEFAULT_SEATS = Object.freeze([
  {
    id: 'memory', label: 'Memory', lens: 'What did we already learn, and what is being forgotten?',
    persona: 'Archivist who distrusts fresh enthusiasm and checks the record first.',
    keywords: ['remember', 'history', 'previous', 'again', 'lesson', 'decision', 'context', 'recall', 'past'],
  },
  {
    id: 'research', label: 'Research', lens: 'What does the evidence say, and how strong is it?',
    persona: 'Sceptical evidence reader who separates fact from hypothesis.',
    keywords: ['research', 'evidence', 'study', 'benchmark', 'compare', 'data', 'source', 'verify', 'market'],
  },
  {
    id: 'build', label: 'Build', lens: 'What is the simplest thing that works and can be tested today?',
    persona: 'Systems maker who wants a running prototype and a failing test.',
    keywords: ['build', 'code', 'architecture', 'api', 'deploy', 'debug', 'test', 'latency', 'refactor', 'prototype'],
  },
  {
    id: 'network', label: 'Network', lens: 'Who is affected, and how will this land with them?',
    persona: 'Relationship and positioning lead who reads the room before the spreadsheet.',
    keywords: ['partner', 'customer', 'community', 'pitch', 'story', 'positioning', 'audience', 'sales', 'interview'],
  },
  {
    id: 'operations', label: 'Operations', lens: 'What does this cost to run, and what breaks at 3am?',
    persona: 'Risk and unit-economics operator who prices every downside.',
    keywords: ['cost', 'budget', 'risk', 'margin', 'pricing', 'legal', 'compliance', 'vendor', 'monitoring', 'uptime'],
  },
]);

function cleanSeat(raw) {
  const id = typeof raw?.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!SEAT_ID.test(id)) throw new Error(`Invalid seat id: ${raw?.id}`);
  const lens = clampText(raw.lens, 160);
  if (!lens) throw new Error(`Seat ${id} needs a lens`);
  return Object.freeze({
    id,
    label: clampText(raw.label || id[0].toUpperCase() + id.slice(1), 40),
    lens,
    persona: clampText(raw.persona || '', 200),
    keywords: Object.freeze([...new Set((raw.keywords || []).map(word => String(word).toLowerCase().trim()).filter(Boolean))]),
  });
}

function createSeatRegistry({ seats, includeDefaults = false } = {}) {
  const table = new Map();
  function add(raw) {
    const seat = cleanSeat(raw);
    if (table.has(seat.id)) throw new Error(`Seat already exists: ${seat.id}`);
    if (table.size >= MAX_SEATS) throw new Error(`A team is limited to ${MAX_SEATS} seats`);
    for (const other of table.values()) {
      if (other.lens.toLowerCase() === seat.lens.toLowerCase()) {
        throw new Error(`Seat ${seat.id} repeats the lens of ${other.id}`);
      }
    }
    table.set(seat.id, seat);
    return seat;
  }
  for (const seat of seats ? (includeDefaults ? [...DEFAULT_SEATS, ...seats] : seats) : DEFAULT_SEATS) add(seat);
  if (!table.size) throw new Error('A team needs at least one seat');

  function parseSummons(topic) {
    const wanted = [...String(topic || '').matchAll(/@([a-z][a-z0-9_-]{1,31})/gi)].map(m => m[1].toLowerCase());
    return [...new Set(wanted)].filter(id => table.has(id));
  }

  return {
    add,
    remove(id) { return table.delete(id); },
    get: id => table.get(id) || null,
    list: () => [...table.values()],
    size: () => table.size,
    parseSummons,
    // Explicit @Seat summons win. Otherwise seats are ranked by keyword hits, ties broken by seat order.
    select(topic, { max = 3 } = {}) {
      const summoned = parseSummons(topic);
      if (summoned.length) return summoned.slice(0, max);
      const text = String(topic || '').toLowerCase();
      const ranked = [...table.values()]
        .map((seat, order) => ({ id: seat.id, order, score: seat.keywords.filter(word => text.includes(word)).length }))
        .sort((a, b) => b.score - a.score || a.order - b.order);
      const hits = ranked.filter(entry => entry.score > 0);
      return (hits.length ? hits : ranked).slice(0, max).map(entry => entry.id);
    },
    // Timestamp-free, bounded brief so the prefix stays byte-identical between turns.
    brief(id, { lessons = [], maxChars = 900 } = {}) {
      const seat = table.get(id);
      if (!seat) throw new Error(`Unknown seat: ${id}`);
      const head = `Seat: ${seat.label}\nLens: ${seat.lens}\nPersona: ${seat.persona}`;
      const body = lessons.length ? `\nLessons:\n${lessons.map(text => `- ${text}`).join('\n')}` : '';
      return clampText(head + body, maxChars);
    },
  };
}

module.exports = { DEFAULT_SEATS, MAX_SEATS, createSeatRegistry };
