/* The family tree's people and relationships (js/family-tree.js). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from '../helpers/load.mjs';

const {
  newTree, readTree, treeEdge, treeKey, treeNodes, treeResolve, treeSuggestionsFrom, treeMergeSuggestions,
  treeWordSuggestions, TreeEdit, treeElements, treeSentence, TREE_WORDS, FAMILY_PROFILE_SCHEMA, parseFamilyProfile, treeLoosePositions,
  treeKeepLayout, treeMigrate,
} = loadApp([
  'treeKeepLayout', 'treeMigrate',
  'treeLoosePositions',
  'newTree', 'readTree', 'treeEdge', 'treeKey', 'treeNodes', 'treeResolve', 'treeSuggestionsFrom', 'treeMergeSuggestions',
  'treeWordSuggestions', 'TreeEdit', 'treeElements', 'treeSentence', 'TREE_WORDS', 'FAMILY_PROFILE_SCHEMA', 'parseFamilyProfile',
]);

/** A confirmed person, as curateNames gives them. */
const unit = (id, label, words = [id], keys = words) => ({ id, label, words, keys, roles: [] });
const PEOPLE = [unit('linda', 'Linda', ['linda', 'mom', 'mommy'], ['linda', 'mom']), unit('sarah', 'Sarah'), unit('tom', 'Tom')];
const nodesOf = (tree = newTree(), chat = ['Alex Rivera'], people = PEOPLE) => treeNodes({ people, chat, tree });
const link = (a, word, b, extra = {}) => ({ a, b, word, status: 'confirmed', source: 'you', by: null, date: '', evidence: '', names: {}, ...extra });

describe('spec 029 relationships', () => {
  it('AC25: read "a is the <word> of b", with the parent first, either way it was said', () => {
    assert.deepEqual(treeEdge(link('p:linda', 'mother', 'you')), { type: 'parent', from: 'p:linda', to: 'you' });
    assert.deepEqual(treeEdge(link('you', 'son', 'p:linda')), { type: 'parent', from: 'p:linda', to: 'you' });
    // A pet hangs under its owner, whichever way it's said.
    assert.deepEqual(treeEdge(link('new:rex', 'pet', 'p:linda')), { type: 'pet', from: 'p:linda', to: 'new:rex' });
    assert.deepEqual(treeEdge(link('p:linda', 'owner', 'new:rex')), { type: 'pet', from: 'p:linda', to: 'new:rex' });
    assert.equal(treeKey(link('p:linda', 'mother', 'you')), treeKey(link('you', 'daughter', 'p:linda')));
    // Partners and siblings read the same both ways.
    assert.equal(treeKey(link('p:tom', 'husband', 'p:linda')), treeKey(link('p:linda', 'wife', 'p:tom')));
    assert.notEqual(treeKey(link('p:tom', 'husband', 'p:linda')), treeKey(link('p:tom', 'brother', 'p:linda')));
  });

  it('AC25: are what the summary may answer with', () => {
    assert.deepEqual(FAMILY_PROFILE_SCHEMA.properties.relations.items.properties.relation.enum, TREE_WORDS);
    const p = parseFamilyProfile(JSON.stringify({
      summary: 'x', relationship: '', details: [], unsure: '',
      relations: [{ relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' }, { relation: 'pope', to: 'You', date: '', evidence: '' }, { relation: 'wife', to: 'Tom', date: '1999-01-01', evidence: '' }],
    }), { first: '2024-01-01', last: '2024-12-31' });
    assert.deepEqual(p.relations, [{ relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' }, { relation: 'wife', to: 'Tom', date: '', evidence: '' }]);
  });
});

describe('spec 029 people', () => {
  it('AC26: are You, the others in the chat, the confirmed people, extras and new names in links', () => {
    const tree = newTree();
    TreeEdit.addPerson(tree, 'Aunt Bea');
    tree.links.push(link('p:linda', 'wife', 'new:george', { status: 'suggested', names: { 'new:george': 'George' } }));
    tree.links.push(link('p:linda', 'sister', 'new:gone', { status: 'denied' }));
    assert.deepEqual(nodesOf(tree).map((n) => [n.id, n.name, n.kind]), [
      ['you', 'You', 'you'], ['chat:alex rivera', 'Alex Rivera', 'chat'], ['p:linda', 'Linda', 'person'], ['p:sarah', 'Sarah', 'person'],
      ['p:tom', 'Tom', 'person'], ['x:aunt bea', 'Aunt Bea', 'extra'], ['new:george', 'George', 'new'],
    ]);
  });

  it('AC26: a confirmed person named like a chat member is that member', () => {
    const nodes = nodesOf(newTree(), ['Sarah Jones', 'Alex']);
    assert.deepEqual(nodes.map((n) => n.id), ['you', 'chat:alex', 'p:linda', 'p:sarah', 'p:tom']);
    assert.equal(nodes.find((n) => n.id === 'p:sarah').chat, true);
  });

  it('AC26: what the tree said about a chat member moves to the person confirmed as them', () => {
    // Before Sarah was confirmed, Sarah Jones was drawn on her own, with a friend and a place.
    const tree = newTree();
    tree.links.push(
      link('chat:sarah jones', 'friend', 'you'),
      link('p:linda', 'mother', 'chat:sarah jones'),
      link('p:sarah', 'friend', 'you', { status: 'suggested', source: 'summary', by: 'p:sarah' }),
    );
    tree.layout.everyone['chat:sarah jones'] = [300, 40];
    const nodes = nodesOf(tree, ['Sarah Jones']);
    assert.deepEqual(nodes.find((n) => n.id === 'p:sarah').aliases, ['chat:sarah jones']);
    assert.equal(treeMigrate(tree, nodes), true);
    // The confirmed friendship wins over the suggestion that now says the same.
    assert.deepEqual(tree.links.map((l) => [l.a, l.word, l.b, l.status]), [['p:sarah', 'friend', 'you', 'confirmed'], ['p:linda', 'mother', 'p:sarah', 'confirmed']]);
    assert.deepEqual(tree.layout.everyone, { 'p:sarah': [300, 40] });
    const drawn = treeElements(nodes, tree.links, { mode: 'everyone' }).filter((e) => e.group === 'edges' && !e.classes.includes('helper'));
    assert.equal(drawn.length, 2);
    assert.equal(treeMigrate(tree, nodes), false); // nothing left to move
  });

  it('AC26: what the tree said about an entry moves to the person it is grouped into', () => {
    const tree = newTree();
    tree.links.push(link('p:sarah', 'friend', 'you'));
    tree.layout.family['p:sarah'] = [10, 20];
    // Sarah grouped under Sally, the more mentioned: the person is p:sally now.
    const nodes = nodesOf(tree, ['Alex Rivera'], [unit('sally', 'Sally', ['sally', 'sarah'], ['sally', 'sarah'])]);
    assert.deepEqual(nodes.find((n) => n.id === 'p:sally').aliases, ['p:sarah']);
    assert.equal(treeMigrate(tree, nodes), true);
    assert.deepEqual(tree.links.map((l) => [l.a, l.b]), [['p:sally', 'you']]);
    assert.deepEqual(tree.layout.family, { 'p:sally': [10, 20] });
  });

  it('AC27: names from a summary find the right person, or a new one', () => {
    const nodes = nodesOf();
    assert.equal(treeResolve('You', nodes), 'you');
    assert.equal(treeResolve('me', nodes), 'you');
    assert.equal(treeResolve('Mom', nodes), 'p:linda'); // a word she was found under
    assert.equal(treeResolve('Alex', nodes), 'chat:alex rivera');
    assert.equal(treeResolve("Sarah's", nodes), 'p:sarah');
    assert.equal(treeResolve('George Smith', nodes), 'new:george smith');
    assert.equal(treeResolve('', nodes), '');
    assert.equal(treeResolve('42', nodes), '');
  });
});

describe('spec 029 suggestions', () => {
  const profile = { relations: [
    { relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' },
    { relation: 'wife', to: 'George', date: '', evidence: '' },
    { relation: 'mother', to: 'Linda', date: '', evidence: 'about herself' },
  ] };

  it('AC27: come from a summary, one per relation, never to the person themselves', () => {
    const s = treeSuggestionsFrom(profile, 'p:linda', nodesOf());
    assert.deepEqual(s.map((l) => [l.a, l.word, l.b, l.status, l.source, l.by]), [
      ['p:linda', 'mother', 'you', 'suggested', 'summary', 'p:linda'], ['p:linda', 'wife', 'new:george', 'suggested', 'summary', 'p:linda'],
    ]);
    assert.deepEqual(s[1].names, { 'new:george': 'George' });
  });

  it("AC27: replace the person's earlier ones, and never repeat what the tree already says or was denied", () => {
    const tree = newTree();
    tree.links.push(link('you', 'daughter', 'p:linda')); // the same as "Linda is the mother of You", confirmed
    tree.links.push(link('p:linda', 'sister', 'p:sarah', { status: 'suggested', source: 'summary', by: 'p:linda' }));
    tree.links.push(link('p:tom', 'husband', 'p:linda', { status: 'denied', source: 'summary', by: 'p:tom' }));
    treeMergeSuggestions(tree, 'p:linda', [...treeSuggestionsFrom(profile, 'p:linda', nodesOf()), link('p:linda', 'wife', 'p:tom', { status: 'suggested', source: 'summary', by: 'p:linda' })]);
    assert.deepEqual(tree.links.map((l) => [treeSentence(l, nodesOf(tree)), l.status]), [
      ['You is the daughter of Linda', 'confirmed'], ['Tom is the husband of Linda', 'denied'], ['Linda is the wife of George', 'suggested'],
    ]);
  });

  it('AC28: come from family words, for people with no relationship to the chat yet', () => {
    const tree = newTree();
    let s = treeWordSuggestions(tree, nodesOf(tree));
    assert.deepEqual(s.map((l) => treeSentence(l, nodesOf(tree))), ['Linda is the mother of You']);
    assert.equal(s[0].source, 'words');
    TreeEdit.deny(tree, s[0]);
    s = treeWordSuggestions(tree, nodesOf(tree));
    assert.deepEqual(s, []);
  });
});

describe('spec 029 editing', () => {
  it('AC29: approving a suggestion that names someone new adds them, everywhere they are named', () => {
    const tree = newTree();
    const a = link('p:linda', 'wife', 'new:george', { status: 'suggested', source: 'summary', by: 'p:linda', names: { 'new:george': 'George' } });
    const b = link('new:george', 'father', 'p:sarah', { status: 'suggested', source: 'summary', by: 'p:sarah', names: { 'new:george': 'George' } });
    tree.links.push(a, b);
    TreeEdit.approve(tree, a);
    assert.deepEqual(tree.extras, [{ id: 'x:george', name: 'George' }]);
    assert.deepEqual(tree.links.map((l) => [l.a, l.word, l.b, l.status]), [['x:george', 'father', 'p:sarah', 'suggested'], ['p:linda', 'wife', 'x:george', 'confirmed']]);
  });

  it('AC29: two links that come to say the same thing keep the decision, and denying the other leaves it', () => {
    const tree = newTree();
    const fromLinda = link('p:linda', 'wife', 'new:george', { status: 'suggested', source: 'summary', by: 'p:linda', names: { 'new:george': 'George' } });
    const fromSarah = link('new:george', 'father', 'p:sarah', { status: 'suggested', source: 'summary', by: 'p:sarah', names: { 'new:george': 'George' } });
    tree.links.push(fromLinda, fromSarah);
    // George added by hand, and his link to Sarah confirmed, before Linda's suggestion is approved.
    const george = TreeEdit.addPerson(tree, 'George');
    TreeEdit.link(tree, george.id, 'father', 'p:sarah');
    TreeEdit.approve(tree, fromLinda);
    const sarahs = tree.links.filter((l) => l.b === 'p:sarah');
    assert.deepEqual(sarahs.map((l) => [l.a, l.status]), [['x:george', 'confirmed']]);
    // Sarah's suggestion, as the page still held it, denied: the confirmed link stays.
    TreeEdit.deny(tree, { ...fromSarah, a: 'x:george' });
    assert.deepEqual(tree.links.filter((l) => l.b === 'p:sarah').map((l) => [l.a, l.word, l.status]), [['x:george', 'father', 'confirmed']]);
    // Taking the confirmed one out is what removes it, kept as denied (AC30).
    TreeEdit.deny(tree, tree.links.find((l) => l.b === 'p:sarah'));
    assert.deepEqual(tree.links.filter((l) => l.b === 'p:sarah').map((l) => [l.a, l.word, l.status]), [['x:george', 'father', 'denied']]);
  });

  it('AC28: a family word can be approved about the other person instead', () => {
    const tree = newTree();
    const [s] = treeWordSuggestions(tree, nodesOf(tree));
    TreeEdit.approve(tree, s, 'chat:alex rivera');
    assert.deepEqual(tree.links.map((l) => [l.a, l.word, l.b, l.status]), [['p:linda', 'mother', 'chat:alex rivera', 'confirmed']]);
  });

  it('AC30: adding replaces what the tree said about the same pair, removing keeps it denied, and people added by hand can go', () => {
    const tree = newTree();
    tree.links.push(link('p:linda', 'mother', 'you', { status: 'suggested', source: 'summary', by: 'p:linda' }));
    TreeEdit.link(tree, 'you', 'son', 'p:linda');
    assert.deepEqual(tree.links.map((l) => [l.word, l.status, l.source]), [['son', 'confirmed', 'you']]);
    TreeEdit.deny(tree, tree.links[0]);
    assert.equal(tree.links[0].status, 'denied');
    const bea = TreeEdit.addPerson(tree, 'Bea');
    assert.equal(TreeEdit.addPerson(tree, 'bea').id, 'x:bea-2');
    TreeEdit.link(tree, bea.id, 'aunt', 'you');
    TreeEdit.removePerson(tree, bea.id);
    assert.deepEqual(tree.extras.map((x) => x.id), ['x:bea-2']);
    assert.equal(tree.links.length, 1);
  });

  it('AC33: reads back a saved tree, dropping what is malformed', () => {
    const t = readTree({ extras: [{ id: 'x:bea', name: 'Bea' }, { id: 'bad', name: 'x' }], links: [link('p:a', 'mother', 'you'), link('p:a', 'pope', 'you'), link('you', 'mother', 'you'), { ...link('p:a', 'aunt', 'you'), status: 'maybe' }] });
    assert.deepEqual(t.extras, [{ id: 'x:bea', name: 'Bea' }]);
    assert.equal(t.links.length, 1);
    assert.deepEqual(readTree(null), newTree());
  });
});

describe('spec 029 treeElements', () => {
  const tree = newTree();
  tree.links.push(
    link('p:linda', 'mother', 'you'),
    link('p:tom', 'husband', 'p:linda'),
    link('p:sarah', 'friend', 'you'),
    link('p:linda', 'grandmother', 'new:kid', { status: 'suggested', names: { 'new:kid': 'Kid' } }),
  );
  const nodes = nodesOf(tree);
  const ids = (els, group) => els.filter((e) => e.group === group && !e.classes.includes('helper')).map((e) => e.data.id);

  it('AC31: the family view lays parents above children, puts partners side by side, and leaves friends out', () => {
    const els = treeElements(nodes, tree.links, { mode: 'family' });
    assert.deepEqual(ids(els, 'nodes'), ['you', 'p:linda', 'p:tom', 'new:kid']);
    const edge = (key) => els.find((e) => e.data.key === key);
    assert.equal(edge(treeKey(tree.links[0])).classes, 'parent confirmed');
    assert.equal(edge(treeKey(tree.links[3])).data.minLen, 2); // a grandparent is two generations up
    assert.equal(edge(treeKey(tree.links[1])).classes, 'partner confirmed nolayout');
    // The partners hang from one invisible helper, so the layout keeps them on one level.
    const helper = els.filter((e) => e.classes === 'helper' && e.group === 'edges').map((e) => e.data.target).sort();
    assert.deepEqual(helper, ['p:linda', 'p:tom']);
  });

  it('AC31: everyone shows friends too; suggestions can be hidden', () => {
    assert.ok(ids(treeElements(nodes, tree.links, { mode: 'everyone' }), 'nodes').includes('p:sarah'));
    assert.ok(ids(treeElements(nodes, tree.links, { mode: 'everyone' }), 'nodes').includes('chat:alex rivera'));
    const els = treeElements(nodes, tree.links, { mode: 'family', suggestions: false });
    assert.ok(!els.some((e) => e.data.status === 'suggested'));
    // Someone with no family relationship drawn is loose: put beside the tree, not in it.
    const all = treeElements(nodes, tree.links, { mode: 'everyone' });
    assert.deepEqual(all.filter((e) => e.group === 'nodes' && e.classes.includes('loose')).map((e) => e.data.id), ['chat:alex rivera', 'p:sarah']);
    assert.ok(all.find((e) => e.data.key === treeKey(tree.links[2])).classes.includes('nolayout'));
  });

  it('AC31: draws a pet in the family view, a generation under its owner', () => {
    const t = newTree();
    t.links.push(link('new:rex', 'pet', 'you', { names: { 'new:rex': 'Rex' } }));
    const els = treeElements(nodesOf(t), t.links, { mode: 'family' });
    assert.deepEqual(ids(els, 'nodes'), ['you', 'new:rex']);
    const e = els.find((x) => x.data.key === treeKey(t.links[0]));
    assert.deepEqual([e.data.source, e.data.target, e.data.minLen, e.classes], ['you', 'new:rex', 1, 'pet confirmed']);
  });

  it('AC31: puts loose people in a column beside the tree, each next to whom they know', () => {
    const pos = { you: { x: 0, y: 200 }, 'p:linda': { x: 0, y: 100 } };
    const linked = new Map([['p:sarah', ['you']], ['p:kim', ['you']], ['p:lone', []], ['p:ann', ['p:linda']]]);
    assert.deepEqual(treeLoosePositions(['p:sarah', 'p:kim', 'p:lone', 'p:ann'], linked, pos, 300, 50), {
      'p:ann': { x: 440, y: 100 }, 'p:kim': { x: 440, y: 200 }, 'p:sarah': { x: 440, y: 250 }, 'p:lone': { x: 440, y: 300 },
    });
  });
});

describe('spec 029 keeping the layout', () => {
  const neighbors = new Map([['p:new', ['you']], ['p:lone', []]]);

  it('AC32: keeps saved places, and puts a new person where the fresh layout did, next to someone kept', () => {
    const saved = { you: [500, 400], 'p:mom': [500, 200] };
    const fresh = { you: { x: 0, y: 100 }, 'p:mom': { x: 0, y: 0 }, 'p:new': { x: 0, y: 200 }, 'p:lone': { x: 300, y: 0 } };
    const at = treeKeepLayout(['you', 'p:mom', 'p:new', 'p:lone'], saved, fresh, neighbors);
    assert.deepEqual(at.you, { x: 500, y: 400 });
    assert.deepEqual(at['p:mom'], { x: 500, y: 200 });
    assert.deepEqual(at['p:new'], { x: 500, y: 500 }); // below You, as the fresh layout had it
    assert.deepEqual(at['p:lone'], { x: 660, y: 200 }); // no one kept to go by: beside everything
  });

  it('AC32: puts a new person past everyone when every place on their row is taken', () => {
    // 25 people dragged 100 apart on one row: every 40px step from x=0 covers someone.
    const saved = { you: [0, 200] };
    for (let i = 0; i < 25; i++) saved[`p:n${i}`] = [i * 100, 0];
    const fresh = { you: { x: 0, y: 200 }, 'p:new': { x: 0, y: 0 } };
    const ids = [...Object.keys(saved), 'p:new'];
    const at = treeKeepLayout(ids, saved, fresh, new Map([['p:new', ['you']]]), () => 80);
    assert.equal(at['p:new'].y, 0);
    for (const id of Object.keys(saved)) {
      const covered = Math.abs(at[id].x - at['p:new'].x) < 92 && Math.abs(at[id].y - at['p:new'].y) < 40;
      assert.ok(!covered, `covers ${id} at ${at['p:new'].x}`);
    }
  });

  it("AC32: moves a new person right until they cover no one", () => {
    const saved = { you: [0, 0], 'p:x': [0, 100] };
    const fresh = { you: { x: 0, y: 0 }, 'p:new': { x: 0, y: 100 } };
    const at = treeKeepLayout(['you', 'p:x', 'p:new'], saved, fresh, neighbors, () => 80);
    assert.equal(at['p:new'].y, 100);
    assert.ok(at['p:new'].x >= 92, String(at['p:new'].x));
  });

  it('AC32, AC33: is saved with the tree, and read back checked', () => {
    const t = readTree({ links: [], extras: [], layout: { family: { you: [1, 2], bad: [1], worse: ['a', 2] }, everyone: null } });
    assert.deepEqual(t.layout, { family: { you: [1, 2] }, everyone: {} });
  });
});
