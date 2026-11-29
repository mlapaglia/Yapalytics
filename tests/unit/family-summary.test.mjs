/* Summaries of the people a conversation mentions (js/family-summary.js). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, makeMessage, messageLib } from '../helpers/load.mjs';

const lib = messageLib();
const {
  familyMentionsSteps, familyWindows, familyConversationCount, familyParts, familyPartChars,
  familyNotesSystem, familyCombineSystem, parseFamilyNotes, parseFamilyProfile, familyNoteGroups, familyNotesText,
  familyTimeline, familyTimelineOf, familyTimelineDays,
  runSteps, FAMILY_WINDOW, AiError,
} = loadApp([
  'familyTimeline', 'familyTimelineOf', 'familyTimelineDays',
  'familyMentionsSteps', 'familyWindows', 'familyConversationCount', 'familyParts', 'familyPartChars',
  'familyNotesSystem', 'familyCombineSystem', 'parseFamilyNotes', 'parseFamilyProfile', 'familyNoteGroups', 'familyNotesText',
  'runSteps', 'FAMILY_WINDOW', 'AiError',
]);

const MIN = 60e3;
const HOUR = 3600e3;
const START = Date.parse('2024-03-01T09:00:00Z');
/** Messages at these minute offsets from START, with these bodies. */
const at = (list) => list.map(([min, body, o = 0]) => makeMessage(lib, { at: new Date(START + min * MIN).toISOString(), o, body }));
/** `n` messages a minute apart from minute `from`, saying `body` (or "msg i"). */
const run = (from, n, body = null) => Array.from({ length: n }, (_, i) => [from + i, body || `msg ${from + i}`]);

describe('familyMentionsSteps', () => {
  it('finds the messages that use any of the words, as whole words with "\'s"', () => {
    const msgs = at([[0, "Mom's birthday"], [1, 'a moment'], [2, 'tell MOMMY'], [3, 'nothing'], [4, 'mom and mommy']]);
    assert.deepEqual(runSteps(familyMentionsSteps(msgs, ['mom', 'mommy'])), [0, 2, 4]);
  });
});

describe('familyWindows', () => {
  it(`keeps ${15} messages each side of a mention, cut at the edges of its conversation`, () => {
    assert.equal(FAMILY_WINDOW, 15);
    // One conversation of 100 messages, then a 10-hour silence, then another of 100.
    const msgs = at([...run(0, 100), ...run(100 + 600, 100)]);
    assert.deepEqual(familyWindows(msgs, [50], { gap: 6 * HOUR }), [[35, 65]]);
    // Near the end of the first conversation: the window stops at its last message.
    assert.deepEqual(familyWindows(msgs, [95], { gap: 6 * HOUR }), [[80, 99]]);
    // At the start of the second: it doesn't reach back into the first.
    assert.deepEqual(familyWindows(msgs, [102], { gap: 6 * HOUR }), [[100, 117]]);
  });

  it('merges windows that overlap or touch in one conversation, never across two', () => {
    const msgs = at([...run(0, 100), ...run(100 + 600, 100)]);
    assert.deepEqual(familyWindows(msgs, [20, 40, 51], { gap: 6 * HOUR }), [[5, 66]]);
    assert.deepEqual(familyWindows(msgs, [20, 60], { gap: 6 * HOUR }), [[5, 35], [45, 75]]);
    assert.deepEqual(familyWindows(msgs, [98, 101], { gap: 6 * HOUR }), [[83, 99], [100, 116]]);
    assert.equal(familyConversationCount(msgs, [[5, 35], [45, 75], [100, 116]], 6 * HOUR), 2);
  });
});

describe('familyParts', () => {
  const msgs = at([[0, 'hi there'], [1, 'mom says hi', 1], [2, ''], [60 * 24, 'next day mom']]);

  it('writes the excerpts under day headers, with who said what, separated by ---', () => {
    const parts = familyParts(msgs, [[0, 1], [3, 3]], { maxChars: 10000, speakerOf: () => 'Alex' });
    assert.equal(parts.length, 1);
    assert.equal(parts[0].first, '2024-03-01');
    assert.equal(parts[0].last, '2024-03-02');
    assert.equal(parts[0].text, [
      '## 2024-03-01 (Fri)', '09:00 Alex: hi there', '09:01 You: mom says hi', '---', '## 2024-03-02 (Sat)', '09:00 Alex: next day mom',
    ].join('\n'));
  });

  it('starts a new part when the next message would go over', () => {
    const many = at(run(0, 40, 'a message about mom that is fairly long'));
    const parts = familyParts(many, [[0, 39]], { maxChars: 400 });
    assert.ok(parts.length > 3);
    for (const p of parts) assert.ok(p.text.length <= 420, String(p.text.length));
    assert.equal(parts.map((p) => p.text.split('\n').filter((l) => /^\d\d:\d\d /.test(l)).length).reduce((a, b) => a + b), 40);
    for (const p of parts) assert.match(p.text, /^## 2024-03-01/); // each part has its day header
  });

  it('holds about 20,000 tokens a part with a big context, and less with a small one', () => {
    assert.equal(familyPartChars(200000, 2.4), Math.floor(20000 * 2.4 * 0.95));
    assert.ok(familyPartChars(8192, 2.4) < familyPartChars(200000, 2.4));
    assert.equal(familyPartChars(2048, 2.4), 2000);
  });
});

describe('prompts', () => {
  it('say who the person is, how they are called, and whose relative a family word may mean', () => {
    const sys = familyNotesSystem({ person: { label: 'Linda', words: ['linda', 'mom'], roles: ['Parent'] }, others: 'Alex', people: ['Tom'] });
    assert.match(sys, /one person, Linda, from a text conversation between You and Alex/);
    assert.match(sys, /"linda", "mom"/);
    assert.match(sys, /whose parent they are: yours, or Alex's/);
    assert.match(sys, /include Tom/);
    assert.match(familyCombineSystem({ person: { label: 'Linda', words: ['linda'], roles: [] }, others: 'Alex' }, true), /summary: 3 to 6 sentences/);
  });
});

describe('parsing replies', () => {
  it('keeps facts dated inside what was read, oldest first, and counts the rest', () => {
    const n = parseFamilyNotes(JSON.stringify({
      relationship: ' Your mother ',
      facts: [{ date: '2024-03-05', fact: 'Retired' }, { date: '2024-03-02', fact: 'Moved' }, { date: '2023-01-01', fact: 'Too early' }, { date: 'soon', fact: 'No date' }, { date: '2024-03-03', fact: '' }],
      connections: [{ person: 'Tom', relation: 'married to' }, { person: '', relation: 'x' }],
      tone: 'warm',
      unsure: '',
    }), { first: '2024-03-01', last: '2024-03-31' });
    assert.equal(n.relationship, 'Your mother');
    assert.deepEqual(n.facts, [{ date: '2024-03-02', fact: 'Moved' }, { date: '2024-03-05', fact: 'Retired' }]);
    assert.equal(n.dropped, 2);
    assert.deepEqual(n.connections, [{ person: 'Tom', relation: 'married to' }]);
    assert.equal(familyNotesText(n, 0), '# Notes 1 (2024-03-01 to 2024-03-31)\nRelationship: Your mother\nFacts:\n- 2024-03-02: Moved\n- 2024-03-05: Retired\nConnections:\n- Tom: married to\nTone: warm');
  });

  it('needs a summary in the profile, and JSON in any reply', () => {
    const p = parseFamilyProfile('```json\n{"summary":"Linda is your mom.","relationship":"","details":[],"connections":[],"unsure":""}\n```', { first: '2024-01-01', last: '2024-12-31' });
    assert.equal(p.summary, 'Linda is your mom.');
    assert.throws(() => parseFamilyProfile('{"summary":""}', { first: '2024-01-01', last: '2024-12-31' }), AiError);
    assert.throws(() => parseFamilyNotes('no json here', { first: '2024-01-01', last: '2024-12-31' }), AiError);
  });

  it('groups notes so each group fits a request', () => {
    const note = (i) => ({ first: '2024-01-01', last: '2024-01-02', relationship: 'x'.repeat(100), facts: [], connections: [], tone: '', unsure: '', i });
    const notes = Array.from({ length: 5 }, (_, i) => note(i));
    const one = familyNotesText(notes[0], 0).length + 2;
    const groups = familyNoteGroups(notes, one * 2);
    assert.deepEqual(groups.map((g) => g.map((n) => n.i)), [[0, 1], [2, 3], [4]]);
    assert.deepEqual(familyNoteGroups(notes, 10).map((g) => g.length), [1, 1, 1, 1, 1]);
  });
});

describe('the timeline', () => {
  const notes = [
    { facts: [{ date: '2022-01-05', fact: 'Retired' }, { date: '2022-01-05', fact: 'Threw a party' }] },
    { facts: [{ date: '2022-01-05', fact: 'retired' }, { date: '2021-06-01', fact: 'Moved' }] },
  ];
  const profile = { details: [{ date: '2022-01-05', detail: 'Retired from teaching' }] };

  it('has every checked fact, from the summary and the notes, repeats dropped, oldest first', () => {
    assert.deepEqual(familyTimeline(notes, profile), [
      { date: '2021-06-01', text: 'Moved', from: 'notes' },
      { date: '2022-01-05', text: 'Retired from teaching', from: 'summary' },
      { date: '2022-01-05', text: 'Retired', from: 'notes' },
      { date: '2022-01-05', text: 'Threw a party', from: 'notes' },
    ]);
  });

  it('groups facts by day and row, and falls back to the details for summaries saved without one', () => {
    const days = familyTimelineDays(familyTimeline(notes, profile));
    assert.deepEqual(days.map((d) => [d.date, d.from, d.facts.length]), [['2021-06-01', 'notes', 1], ['2022-01-05', 'summary', 1], ['2022-01-05', 'notes', 2]]);
    assert.deepEqual(familyTimelineOf({ profile }), [{ date: '2022-01-05', text: 'Retired from teaching', from: 'summary' }]);
  });
});
