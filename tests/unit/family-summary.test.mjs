/* Summaries of the people a conversation mentions (js/family-summary.js). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, makeMessage, messageLib } from '../helpers/load.mjs';

const lib = messageLib();
const {
  familyMentionsSteps, familyWindows, familyConversationCount, familyParts, familyPartChars,
  familyNotesSystem, familyCombineSystem, parseFamilyNotes, parseFamilyProfile, familyNoteGroups, familyNotesText,
  familyTimeline, familyTimelineOf, familyTimelineDays,
  runSteps, FAMILY_WINDOW, AiError, FAMILY_PROFILE_SCHEMA,
} = loadApp([
  'FAMILY_PROFILE_SCHEMA',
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

describe('spec 029 familyMentionsSteps', () => {
  it('AC16: finds the messages that use any of the words, as whole words with "\'s"', () => {
    const msgs = at([[0, "Mom's birthday"], [1, 'a moment'], [2, 'tell MOMMY'], [3, 'nothing'], [4, 'mom and mommy']]);
    assert.deepEqual(runSteps(familyMentionsSteps(msgs, ['mom', 'mommy'])), [0, 2, 4]);
  });
});

describe('spec 029 familyWindows', () => {
  it(`AC16: keeps ${15} messages each side of a mention, cut at the edges of its conversation`, () => {
    assert.equal(FAMILY_WINDOW, 15);
    // One conversation of 100 messages, then a 10-hour silence, then another of 100.
    const msgs = at([...run(0, 100), ...run(100 + 600, 100)]);
    assert.deepEqual(familyWindows(msgs, [50], { gap: 6 * HOUR }), [[35, 65]]);
    // Near the end of the first conversation: the window stops at its last message.
    assert.deepEqual(familyWindows(msgs, [95], { gap: 6 * HOUR }), [[80, 99]]);
    // At the start of the second: it doesn't reach back into the first.
    assert.deepEqual(familyWindows(msgs, [102], { gap: 6 * HOUR }), [[100, 117]]);
  });

  it('AC16: merges windows that overlap or touch in one conversation, never across two', () => {
    const msgs = at([...run(0, 100), ...run(100 + 600, 100)]);
    assert.deepEqual(familyWindows(msgs, [20, 40, 51], { gap: 6 * HOUR }), [[5, 66]]);
    assert.deepEqual(familyWindows(msgs, [20, 60], { gap: 6 * HOUR }), [[5, 35], [45, 75]]);
    assert.deepEqual(familyWindows(msgs, [98, 101], { gap: 6 * HOUR }), [[83, 99], [100, 116]]);
    assert.equal(familyConversationCount(msgs, [[5, 35], [45, 75], [100, 116]], 6 * HOUR), 2);
  });
});

describe('spec 029 familyParts', () => {
  const msgs = at([[0, 'hi there'], [1, 'mom says hi', 1], [2, ''], [60 * 24, 'next day mom']]);

  it('AC17: writes the excerpts under day headers, with who said what, separated by ---', () => {
    const parts = familyParts(msgs, [[0, 1], [3, 3]], { maxChars: 10000, speakerOf: () => 'Alex' });
    assert.equal(parts.length, 1);
    assert.equal(parts[0].first, '2024-03-01');
    assert.equal(parts[0].last, '2024-03-02');
    assert.equal(parts[0].text, [
      '## 2024-03-01 (Fri)', '09:00 Alex: hi there', '09:01 You: mom says hi', '---', '## 2024-03-02 (Sat)', '09:00 Alex: next day mom',
    ].join('\n'));
  });

  it('AC17: starts a new part when the next message would go over', () => {
    const many = at(run(0, 40, 'a message about mom that is fairly long'));
    const parts = familyParts(many, [[0, 39]], { maxChars: 400 });
    assert.ok(parts.length > 3);
    for (const p of parts) assert.ok(p.text.length <= 420, String(p.text.length));
    assert.equal(parts.map((p) => p.text.split('\n').filter((l) => /^\d\d:\d\d /.test(l)).length).reduce((a, b) => a + b), 40);
    for (const p of parts) assert.match(p.text, /^## 2024-03-01/); // each part has its day header
  });

  it('AC17: splits a message longer than a part into pieces, all of it sent', () => {
    const long = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
    const parts = familyParts(at([[0, 'before'], [1, long], [2, 'after']]), [[0, 2]], { maxChars: 600, speakerOf: () => 'Alex' });
    assert.ok(parts.length > 3);
    for (const p of parts) assert.ok(p.text.length <= 600, String(p.text.length));
    for (const p of parts) assert.match(p.text, /^## 2024-03-01/);
    const lines = parts.flatMap((p) => p.text.split('\n').filter((l) => /^\d\d:\d\d /.test(l)));
    assert.equal(lines[0], '09:00 Alex: before');
    assert.match(lines[1], /^09:01 Alex: word0 word1 /);
    assert.match(lines[2], /^09:01 Alex \(continued\): word\d+ /);
    assert.equal(lines[lines.length - 1], '09:02 Alex: after');
    const pieces = lines.slice(1, -1).map((l) => l.replace(/^09:01 Alex(?: \(continued\))?: /, ''));
    assert.equal(pieces.join(' '), long);
  });

  it('AC17: holds about 20,000 tokens a part with a big context, and less with a small one', () => {
    assert.equal(familyPartChars(200000, 2.4), Math.floor(20000 * 2.4 * 0.95));
    assert.ok(familyPartChars(8192, 2.4) < familyPartChars(200000, 2.4));
    assert.equal(familyPartChars(2048, 2.4), 2000);
  });
});

describe('spec 029 prompts', () => {
  it('AC18: say who the person is, how they are called, and whose relative a family word may mean', () => {
    const sys = familyNotesSystem({ person: { label: 'Linda', words: ['linda', 'mom'], roles: ['Parent'] }, others: 'Alex', people: ['Tom'] });
    assert.match(sys, /one person, Linda, from a text conversation between You and Alex/);
    assert.match(sys, /"linda", "mom"/);
    assert.match(sys, /whose parent they are: yours, or Alex's/);
    assert.match(sys, /include Tom/);
    assert.match(familyCombineSystem({ person: { label: 'Linda', words: ['linda'], roles: [] }, others: 'Alex' }, true), /summary: 3 to 6 sentences/);
  });
});

describe('spec 029 parsing replies', () => {
  it('AC20: keeps facts dated inside what was read, oldest first, and counts the rest', () => {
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

  it("AC20: drops days that don't exist, and keeps February 29 in a leap year", () => {
    const range = { first: '2023-01-01', last: '2024-12-31' };
    const n = parseFamilyNotes(JSON.stringify({
      relationship: '', connections: [], tone: '', unsure: '',
      facts: [{ date: '2024-02-31', fact: 'No such day' }, { date: '2024-02-29', fact: 'Leap day' }, { date: '2023-02-29', fact: 'Not a leap year' }, { date: '2024-13-01', fact: 'No such month' }],
    }), range);
    assert.deepEqual(n.facts, [{ date: '2024-02-29', fact: 'Leap day' }]);
    assert.equal(n.dropped, 3);
    const p = parseFamilyProfile(JSON.stringify({
      summary: 'Linda is your mom.', relationship: '', details: [], unsure: '',
      relations: [{ relation: 'mother', to: 'You', date: '2024-04-31', evidence: '' }, { relation: 'wife', to: 'Tom', date: '2024-04-30', evidence: '' }],
    }), range);
    assert.deepEqual(p.relations.map((r) => r.date), ['', '2024-04-30']); // the relation stays, without the date
  });

  it('AC20: a profile in the form its schema asks for keeps its details', () => {
    // Built from the schema's own field names, as a server enforcing it would reply.
    const detail = Object.fromEntries(FAMILY_PROFILE_SCHEMA.properties.details.items.required.map((k) => [k, k === 'date' ? '2024-03-02' : 'Moved to the lake']));
    const p = parseFamilyProfile(JSON.stringify({ summary: 'Linda is your mom.', relationship: '', details: [detail], relations: [], unsure: '' }), { first: '2024-01-01', last: '2024-12-31' });
    assert.deepEqual(p.details, [{ date: '2024-03-02', detail: 'Moved to the lake' }]);
  });

  it('AC20: needs a summary in the profile, and JSON in any reply', () => {
    const p = parseFamilyProfile('```json\n{"summary":"Linda is your mom.","relationship":"","details":[],"connections":[],"unsure":""}\n```', { first: '2024-01-01', last: '2024-12-31' });
    assert.equal(p.summary, 'Linda is your mom.');
    assert.throws(() => parseFamilyProfile('{"summary":""}', { first: '2024-01-01', last: '2024-12-31' }), AiError);
    assert.throws(() => parseFamilyNotes('no json here', { first: '2024-01-01', last: '2024-12-31' }), AiError);
  });

  it('AC19: groups notes so each group fits a request', () => {
    const note = (i) => ({ first: '2024-01-01', last: '2024-01-02', relationship: 'x'.repeat(100), facts: [], connections: [], tone: '', unsure: '', i });
    const notes = Array.from({ length: 5 }, (_, i) => note(i));
    const one = familyNotesText(notes[0], 0).length + 2;
    const groups = familyNoteGroups(notes, one * 2);
    assert.deepEqual(groups.map((g) => g.map((n) => n.i)), [[0, 1], [2, 3], [4]]);
    assert.deepEqual(familyNoteGroups(notes, 10).map((g) => g.length), [1, 1, 1, 1, 1]);
  });
});

describe('spec 029 the timeline', () => {
  const notes = [
    { facts: [{ date: '2022-01-05', fact: 'Retired' }, { date: '2022-01-05', fact: 'Threw a party' }] },
    { facts: [{ date: '2022-01-05', fact: 'retired' }, { date: '2021-06-01', fact: 'Moved' }] },
  ];
  const profile = { details: [{ date: '2022-01-05', detail: 'Retired from teaching' }] };

  it('AC21: has every checked fact, from the summary and the notes, repeats dropped, oldest first', () => {
    assert.deepEqual(familyTimeline(notes, profile), [
      { date: '2021-06-01', text: 'Moved', from: 'notes' },
      { date: '2022-01-05', text: 'Retired from teaching', from: 'summary' },
      { date: '2022-01-05', text: 'Retired', from: 'notes' },
      { date: '2022-01-05', text: 'Threw a party', from: 'notes' },
    ]);
  });

  it('AC21: groups facts by day and row, and falls back to the details for summaries saved without one', () => {
    const days = familyTimelineDays(familyTimeline(notes, profile));
    assert.deepEqual(days.map((d) => [d.date, d.from, d.facts.length]), [['2021-06-01', 'notes', 1], ['2022-01-05', 'summary', 1], ['2022-01-05', 'notes', 2]]);
    assert.deepEqual(familyTimelineOf({ profile }), [{ date: '2022-01-05', text: 'Retired from teaching', from: 'summary' }]);
  });
});
