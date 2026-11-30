/* Finding the people a conversation mentions (js/names.js) for the family tree. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, loadScripts, makeMessage, messageLib } from '../helpers/load.mjs';

const lib = messageLib();
const {
  nameLexicon, findNames, findNamesSteps, oneEdit, nameMentionRe, STEP_MSGS,
  newCuration, readCuration, curateNames, Curate, nameWordOf,
} = loadApp([
  'nameLexicon', 'findNames', 'findNamesSteps', 'oneEdit', 'nameMentionRe', 'STEP_MSGS',
  'newCuration', 'readCuration', 'curateNames', 'Curate', 'nameWordOf',
]);
const { NAME_DATA } = loadScripts(['data/names.js'], ['NAME_DATA']);
const LEX = nameLexicon(NAME_DATA);

const DAY = 86400000;
const START = Date.parse('2024-01-01T12:00:00Z');
/** Messages with these bodies, a day apart, alternating sides. */
const chat = (bodies) => bodies.map((body, i) => makeMessage(lib, { at: new Date(START + i * DAY).toISOString(), o: i % 2, body }));
const byKey = (r) => Object.fromEntries(r.people.map((p) => [p.key, p]));

describe('spec 029 the name list', () => {
  it('AC5: has common given names, most common first, and flags names that are everyday words', () => {
    const names = NAME_DATA.names.split(' ');
    assert.ok(names.length > 40000, `${names.length} names`);
    assert.ok(names.indexOf('james') < 10);
    for (const n of ['sarah', 'michael', 'jennifer', 'siobhan', 'mike', 'jack']) assert.ok(names.includes(n), n);
    const everyday = new Set(NAME_DATA.everyday.split(' '));
    for (const n of ['will', 'hope', 'june', 'mark']) assert.ok(everyday.has(n), n);
    for (const n of ['sarah', 'mike', 'jack']) assert.ok(!everyday.has(n), n);
  });

  it('AC5: leaves out rare names that are words, and family words', () => {
    const names = new Set(NAME_DATA.names.split(' '));
    for (const w of ['tell', 'love', 'wanna', 'lotus', 'my', 'mom', 'nana', 'papa']) assert.ok(!names.has(w), w);
  });
});

describe('spec 029 findNames', () => {
  it('AC3: finds names whatever their capitals, with possessives, and counts mentions', () => {
    const r = findNames(chat(['saw sarah today', 'SARAH says hi', "that's Sarah's car", 'and dave too']), LEX);
    const p = byKey(r);
    assert.equal(p.sarah.kind, 'name');
    assert.equal(p.sarah.label, 'Sarah');
    assert.equal(p.sarah.n, 3);
    assert.equal(p.dave.n, 1);
    assert.equal(r.people[0].key, 'sarah'); // most mentioned first
    assert.equal(r.messages, 4);
  });

  it('AC4: finds family words, plurals and possessives included, with what they say about someone', () => {
    const r = findNames(chat(["mom's here", 'call your MOM', 'both moms came', 'papa and gram say hi', 'my sisters', 'grandpa!!']), LEX);
    const p = byKey(r);
    assert.equal(p.mom.kind, 'kin');
    assert.equal(p.mom.n, 3);
    assert.equal(p.mom.role, 'Parent');
    assert.equal(p.papa.role, 'Grandparent');
    assert.equal(p.gram.role, 'Grandparent');
    assert.equal(p.sister.role, 'Sibling');
    assert.equal(p.grandpa.n, 1);
  });

  it('AC5: keeps names that are also everyday words apart', () => {
    const r = findNames(chat(['I will call you', 'will is coming', 'hope so']), LEX);
    const p = byKey(r);
    assert.equal(p.will.kind, 'everyday');
    assert.equal(p.will.n, 2);
    assert.equal(p.hope.kind, 'everyday');
  });

  it('AC6: counts a misspelling with the name the conversation also spells right', () => {
    const r = findNames(chat(['jennifer called', 'jennifer again', 'jennifer!', 'tell jenifer', 'michael is here', 'michael again', 'michael and micheal']), LEX);
    const p = byKey(r);
    assert.equal(p.jennifer.n, 4);
    assert.deepEqual(p.jennifer.forms, [['jenifer', 1]]);
    // "Micheal" is a name of its own, but a rare one: here it's Michael misspelled.
    assert.equal(p.michael.n, 4);
    assert.deepEqual(p.michael.forms, [['micheal', 1]]);
    assert.equal(p.micheal, undefined);
  });

  it('AC6: keeps a rare spelling apart when the conversation uses it about as often as the common one', () => {
    const p = byKey(findNames(chat(['michael', 'micheal']), LEX));
    assert.equal(p.michael.n, 1);
    assert.equal(p.micheal.n, 1);
  });

  it('AC6: counts a misspelling that is no name at all with the name', () => {
    const p = byKey(findNames(chat(['donna', 'donna', 'tell donnna', 'dnona?', 'donma']), LEX));
    assert.equal(p.donna.n, 5);
    assert.deepEqual(p.donna.forms.map(([w]) => w).sort(), ['dnona', 'donma', 'donnna']);
  });

  it('AC3: reads stretched names ("sarahhh") as the name', () => {
    const p = byKey(findNames(chat(['sarah!', 'SARAHHHH', 'mommmm']), LEX));
    assert.equal(p.sarah.n, 2);
    assert.deepEqual(p.sarah.forms, [['sarahhhh', 1]]);
    assert.equal(p.mom.n, 1);
  });

  it("AC6: doesn't read words as misspelled names", () => {
    // "marry" is one letter from "mary", "gonna" from "donna": words, not misspellings.
    const p = byKey(findNames(chat(['mary and donna', 'we gonna marry', 'gonna gonna']), LEX));
    assert.equal(p.mary.n, 1);
    assert.deepEqual(p.mary.forms, []);
    assert.equal(p.donna.n, 1);
    assert.deepEqual(p.donna.forms, []);
  });

  it("AC6: doesn't count a word used more often than the name it's one letter from", () => {
    const lex = nameLexicon({ names: 'robin', everyday: '', nearWords: '' });
    const p = byKey(findNames(chat(['robin', 'robinx robinx']), lex));
    assert.deepEqual(p.robin.forms, []);
    const q = byKey(findNames(chat(['robin robin', 'robinx']), lex));
    assert.deepEqual(q.robin.forms, [['robinx', 1]]);
  });

  it("AC6: keeps two common names one letter apart (Mary, Mark) apart", () => {
    const p = byKey(findNames(chat(['mary mary mary mary', 'mark']), LEX));
    assert.equal(p.mary.n, 4);
    assert.equal(p.mark.n, 1);
  });

  it('AC7: finds names from the loaded conversations that the list lacks', () => {
    const lex = nameLexicon(NAME_DATA, ['Xochiquetzal', '+1 555 123 4567']);
    const p = byKey(findNames(chat(['xochiquetzal is here']), lex));
    assert.equal(p.xochiquetzal.kind, 'name');
  });

  it('AC7: finds a contact named like a word, as an everyday word to confirm', () => {
    const msgs = chat(['ocean called', 'the ocean was cold']);
    assert.equal(byKey(findNames(msgs, LEX)).ocean, undefined); // a word, not on the list
    const p = byKey(findNames(msgs, nameLexicon(NAME_DATA, ['Ocean'])));
    assert.equal(p.ocean.kind, 'everyday');
    assert.equal(p.ocean.n, 2);
  });

  it('AC8: gives when someone was first and last mentioned, and the first two and the latest messages as examples', () => {
    const msgs = chat(['sarah', 'x', 'sarah', 'sarah', 'sarah', 'x']);
    const p = byKey(findNames(msgs, LEX)).sarah;
    assert.equal(p.first, msgs[0].t);
    assert.equal(p.last, msgs[4].t);
    assert.deepEqual(p.samples, [0, 2, 4]);
  });

  it('AC2: runs in steps, saying how far it is', () => {
    const msgs = chat(Array.from({ length: STEP_MSGS * 2 + 5 }, (_, i) => (i % 10 ? 'ok' : 'sarah')));
    const status = {};
    const steps = findNamesSteps(msgs, LEX, status);
    const seen = [];
    let r;
    while (!(r = steps.next()).done) seen.push([r.value, status.phase, status.done]);
    assert.deepEqual(seen.slice(0, 2), [[0.9 * STEP_MSGS / msgs.length, 'scan', STEP_MSGS], [0.9 * 2 * STEP_MSGS / msgs.length, 'scan', 2 * STEP_MSGS]]);
    assert.ok(seen.some(([, phase]) => phase === 'spelling'));
    assert.equal(status.phase, 'done');
    assert.equal(byKey(r.value).sarah.n, 41);
  });
});

describe('spec 029 oneEdit', () => {
  it('AC6: is true for one letter added, dropped, changed or two swapped, with the same first letter', () => {
    for (const [a, b] of [['jenifer', 'jennifer'], ['michael', 'micheal'], ['sarah', 'sara'], ['donna', 'donma']]) assert.ok(oneEdit(a, b), `${a} ${b}`);
    for (const [a, b] of [['donna', 'gonna'], ['sarah', 'sarah'], ['sarah', 'sharon'], ['abcd', 'badc']]) assert.ok(!oneEdit(a, b), `${a} ${b}`);
  });
});

describe('spec 029 nameMentionRe', () => {
  it('AC8: matches every way the person was written, as whole words', () => {
    const re = nameMentionRe(['jennifer', 'jennfier']);
    assert.ok(re.test("Jennifer's here"));
    assert.ok(re.test('tell jennfier'));
    assert.ok(!re.test('jenniferx'));
    const kin = nameMentionRe(['mom'], true);
    assert.ok(kin.test('both MOMS'));
    assert.ok(!kin.test('moment'));
  });
});

describe('spec 029 curating the list', () => {
  const msgs = chat([
    'mike called', 'michael and mike', 'mike again', 'jen is here', 'jennifer too', 'mom and mommy',
    'i will go', 'william says hi', 'grace was great', 'tell jennfier', 'bubs is coming', 'jennifer', 'jennifer', 'mikey!',
  ]);
  const result = findNames(msgs, LEX);
  const view = (cur) => curateNames(result, msgs, cur, LEX);
  const unit = (v, key) => [...v.people, ...v.review, ...v.removed].find((u) => u.keys.includes(key));
  const pairs = (v) => v.suggestions.map((s) => [s.a.id, s.b.id].sort().join('+'));

  it('AC10: starts with everything to check, most mentioned first', () => {
    const v = view(newCuration());
    assert.deepEqual(v.people, []);
    assert.equal(v.review[0].id, 'jennifer');
    assert.equal(unit(v, 'mike').n, 3);
    assert.equal(unit(v, 'mike').confirmed, false);
    assert.equal(unit(v, 'will').kind, 'everyday');
  });

  it('AC10: confirms names and sets aside words that are not names', () => {
    const cur = newCuration();
    Curate.confirm(cur, ['mike']);
    Curate.remove(cur, ['grace']);
    const v = view(cur);
    assert.deepEqual(v.people.map((u) => u.id), ['mike']);
    assert.deepEqual(v.removed.map((u) => u.id), ['grace']);
    assert.ok(!v.review.some((u) => u.id === 'mike' || u.id === 'grace'));
    Curate.restore(cur, ['grace']);
    assert.ok(view(cur).review.some((u) => u.id === 'grace'));
  });

  it('AC11: groups the ways one person is called, counting them together', () => {
    const cur = newCuration();
    Curate.group(cur, ['mike', 'michael']);
    let p = unit(view(cur), 'michael');
    assert.equal(p.confirmed, true);
    assert.deepEqual(p.keys, ['mike', 'michael']); // most mentioned first
    assert.equal(p.label, 'Mike');
    assert.equal(p.n, 4);
    assert.deepEqual(p.samples, [0, 1, 2]);
    Curate.rename(cur, p.keys, 'Michael Scott');
    // Grouping more into a person keeps its name.
    Curate.group(cur, ['michael', 'william']);
    p = unit(view(cur), 'william');
    assert.equal(p.label, 'Michael Scott');
    assert.deepEqual(p.keys, ['mike', 'michael', 'william']);
    Curate.takeOut(cur, 'william');
    const v = view(cur);
    assert.deepEqual(unit(v, 'mike').keys, ['mike', 'michael']);
    assert.deepEqual(unit(v, 'william').keys, ['william']);
    assert.equal(unit(v, 'william').confirmed, true);
  });

  it('AC14: takes a spelling counted with a name apart, as an entry of its own', () => {
    const cur = newCuration();
    assert.deepEqual(unit(view(cur), 'jennifer').forms, [['jennfier', 1]]);
    Curate.split(cur, 'jennfier');
    const v = view(cur);
    assert.equal(unit(v, 'jennifer').n, 3);
    assert.equal(unit(v, 'jennfier').n, 1);
    assert.equal(unit(v, 'jennfier').confirmed, false);
  });

  it('AC14: adds a nickname the name list lacks', () => {
    assert.equal(unit(view(newCuration()), 'bubs'), undefined);
    const cur = newCuration();
    assert.equal(Curate.add(cur, "Bubs's"), 'bubs');
    const p = unit(view(cur), 'bubs');
    assert.equal(p.confirmed, true);
    assert.equal(p.n, 1);
    assert.equal(Curate.add(cur, 'two words'), '');
    assert.equal(nameWordOf('  Mikey’s '), 'mikey');
  });

  it('AC12: suggests nicknames, short forms and family words that mean the same', () => {
    const v = view(newCuration());
    assert.ok(pairs(v).includes('michael+mike'), pairs(v));
    assert.ok(pairs(v).includes('jen+jennifer'), pairs(v));
    assert.ok(pairs(v).includes('mom+mommy'), pairs(v));
    const why = Object.fromEntries(v.suggestions.map((s) => [[s.a.id, s.b.id].sort().join('+'), s.why]));
    assert.equal(why['michael+mike'], 'nickname');
    assert.equal(why['mike+mikey'], 'short for');
    assert.equal(why['mom+mommy'], 'mean the same');
  });

  it('AC12: suggests spellings one letter apart, unless both are common names', () => {
    const cur = newCuration();
    Curate.split(cur, 'jennfier');
    const v = view(cur);
    const s = v.suggestions.find((x) => [x.a.id, x.b.id].sort().join('+') === 'jennfier+jennifer');
    assert.equal(s.why, 'spelling');
    const m = curateNames(findNames(chat(['mary', 'mark']), LEX), chat(['mary', 'mark']), newCuration(), LEX);
    assert.deepEqual(m.suggestions, []);
  });

  it('AC13: suggests an everyday word only once it is confirmed as a name, and never what was turned down or grouped', () => {
    const cur = newCuration();
    assert.ok(!pairs(view(cur)).includes('will+william'));
    Curate.confirm(cur, ['will']);
    assert.ok(pairs(view(cur)).includes('will+william'));
    Curate.dismiss(cur, 'william', 'will');
    Curate.group(cur, ['mike', 'michael']);
    const p = pairs(view(cur));
    assert.ok(!p.includes('will+william'));
    assert.ok(!p.some((x) => x.includes('michael') && x.includes('mike')));
  });

  it('AC13: a pair turned down stays turned down through any of their spellings', () => {
    const cur = newCuration();
    Curate.group(cur, ['mike', 'mikey']);
    const before = view(cur).suggestions.find((s) => s.keys.includes('michael'));
    assert.ok(before, 'Michael is suggested with Mike');
    Curate.dismiss(cur, before.keys[0], before.keys[1]);
    const id = (u) => u.keys.join('+');
    const mike = unit(view(cur), 'mike'), michael = unit(view(cur), 'michael');
    assert.ok(!view(cur).suggestions.some((s) => [id(s.a), id(s.b)].sort().join() === [id(mike), id(michael)].sort().join()));
    // Taken apart again, Mikey alone may still be Michael: only the pair turned down is.
    Curate.takeOut(cur, 'mikey');
    assert.ok(pairs(view(cur)).some((p) => p.includes('michael') && p.includes('mikey')));
  });

  it('AC10: reads back a saved curation, dropping what is malformed', () => {
    const cur = readCuration({ people: [{ name: 'Mo', keys: ['mom', 'mom', 3] }, { keys: [] }, null], removed: ['grace', ''], split: 'x', dismissed: ['a|b'] });
    assert.deepEqual(cur, { people: [{ name: 'Mo', keys: ['mom'] }], removed: ['grace'], split: [], added: [], dismissed: ['a|b'] });
    assert.deepEqual(readCuration(null), newCuration());
  });
});
