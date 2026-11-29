/* The family tree's people and relationships (js/family-tree.js). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from '../helpers/load.mjs';

const {
  newTree, readTree, treeEdge, treeKey, treeNodes, treeResolve, treeSuggestionsFrom, treeMergeSuggestions,
  treeWordSuggestions, TreeEdit, treeElements, treeSentence, TREE_WORDS, FAMILY_PROFILE_SCHEMA, parseFamilyProfile, treeLoosePositions,
  treeKeepLayout,
} = loadApp([
  'treeKeepLayout',
  'treeLoosePositions',
  'newTree', 'readTree', 'treeEdge', 'treeKey', 'treeNodes', 'treeResolve', 'treeSuggestionsFrom', 'treeMergeSuggestions',
  'treeWordSuggestions', 'TreeEdit', 'treeElements', 'treeSentence', 'TREE_WORDS', 'FAMILY_PROFILE_SCHEMA', 'parseFamilyProfile',
]);

/** A confirmed person, as curateNames gives them. */
const unit = (id, label, words = [id], keys = words) => ({ id, label, words, keys, roles: [] });
const PEOPLE = [unit('linda', 'Linda', ['linda', 'mom', 'mommy'], ['linda', 'mom']), unit('sarah', 'Sarah'), unit('tom', 'Tom')];
const nodesOf = (tree = newTree(), chat = ['Alex Rivera'], people = PEOPLE) => treeNodes({ people, chat, tree });
const link = (a, word, b, extra = {}) => ({ a, b, word, status: 'confirmed', source: 'you', by: null, date: '', evidence: '', names: {}, ...extra });

describe('relationships', () => {
  it('read "a is the <word> of b", with the parent first, either way it was said', () => {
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

  it('are what the summary may answer with', () => {
    assert.deepEqual(FAMILY_PROFILE_SCHEMA.properties.relations.items.properties.relation.enum, TREE_WORDS);
    const p = parseFamilyProfile(JSON.stringify({
      summary: 'x', relationship: '', details: [], unsure: '',
      relations: [{ relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' }, { relation: 'pope', to: 'You', date: '', evidence: '' }, { relation: 'wife', to: 'Tom', date: '1999-01-01', evidence: '' }],
    }), { first: '2024-01-01', last: '2024-12-31' });
    assert.deepEqual(p.relations, [{ relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' }, { relation: 'wife', to: 'Tom', date: '', evidence: '' }]);
  });
});

describe('people', () => {
  it('are You, the others in the chat, the confirmed people, extras and new names in links', () => {
    const tree = newTree();
    TreeEdit.addPerson(tree, 'Aunt Bea');
    tree.links.push(link('p:linda', 'wife', 'new:george', { status: 'suggested', names: { 'new:george': 'George' } }));
    tree.links.push(link('p:linda', 'sister', 'new:gone', { status: 'denied' }));
    assert.deepEqual(nodesOf(tree).map((n) => [n.id, n.name, n.kind]), [
      ['you', 'You', 'you'], ['chat:alex rivera', 'Alex Rivera', 'chat'], ['p:linda', 'Linda', 'person'], ['p:sarah', 'Sarah', 'person'],
      ['p:tom', 'Tom', 'person'], ['x:aunt bea', 'Aunt Bea', 'extra'], ['new:george', 'George', 'new'],
    ]);
  });

  it('a confirmed person named like a chat member is that member', () => {
    const nodes = nodesOf(newTree(), ['Sarah Jones', 'Alex']);
    assert.deepEqual(nodes.map((n) => n.id), ['you', 'chat:alex', 'p:linda', 'p:sarah', 'p:tom']);
    assert.equal(nodes.find((n) => n.id === 'p:sarah').chat, true);
  });

  it('names from a summary find the right person, or a new one', () => {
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

describe('suggestions', () => {
  const profile = { relations: [
    { relation: 'mother', to: 'You', date: '2024-01-02', evidence: 'calls you sweetie' },
    { relation: 'wife', to: 'George', date: '', evidence: '' },
    { relation: 'mother', to: 'Linda', date: '', evidence: 'about herself' },
  ] };

  it('come from a summary, one per relation, never to the person themselves', () => {
    const s = treeSuggestionsFrom(profile, 'p:linda', nodesOf());
    assert.deepEqual(s.map((l) => [l.a, l.word, l.b, l.status, l.source, l.by]), [
      ['p:linda', 'mother', 'you', 'suggested', 'summary', 'p:linda'], ['p:linda', 'wife', 'new:george', 'suggested', 'summary', 'p:linda'],
    ]);
    assert.deepEqual(s[1].names, { 'new:george': 'George' });
  });

  it("replace the person's earlier ones, and never repeat what the tree already says or was denied", () => {
    const tree = newTree();
    tree.links.push(link('you', 'daughter', 'p:linda')); // the same as "Linda is the mother of You", confirmed
    tree.links.push(link('p:linda', 'sister', 'p:sarah', { status: 'suggested', source: 'summary', by: 'p:linda' }));
    tree.links.push(link('p:tom', 'husband', 'p:linda', { status: 'denied', source: 'summary', by: 'p:tom' }));
    treeMergeSuggestions(tree, 'p:linda', [...treeSuggestionsFrom(profile, 'p:linda', nodesOf()), link('p:linda', 'wife', 'p:tom', { status: 'suggested', source: 'summary', by: 'p:linda' })]);
    assert.deepEqual(tree.links.map((l) => [treeSentence(l, nodesOf(tree)), l.status]), [
      ['You is the daughter of Linda', 'confirmed'], ['Tom is the husband of Linda', 'denied'], ['Linda is the wife of George', 'suggested'],
    ]);
  });

  it('come from family words, for people with no relationship to the chat yet', () => {
    const tree = newTree();
    let s = treeWordSuggestions(tree, nodesOf(tree));
    assert.deepEqual(s.map((l) => treeSentence(l, nodesOf(tree))), ['Linda is the mother of You']);
    assert.equal(s[0].source, 'words');
    TreeEdit.deny(tree, s[0]);
    s = treeWordSuggestions(tree, nodesOf(tree));
    assert.deepEqual(s, []);
  });
});

describe('editing', () => {
  it('approving a suggestion that names someone new adds them, everywhere they are named', () => {
    const tree = newTree();
    const a = link('p:linda', 'wife', 'new:george', { status: 'suggested', source: 'summary', by: 'p:linda', names: { 'new:george': 'George' } });
    const b = link('new:george', 'father', 'p:sarah', { status: 'suggested', source: 'summary', by: 'p:sarah', names: { 'new:george': 'George' } });
    tree.links.push(a, b);
    TreeEdit.approve(tree, a);
    assert.deepEqual(tree.extras, [{ id: 'x:george', name: 'George' }]);
    assert.deepEqual(tree.links.map((l) => [l.a, l.word, l.b, l.status]), [['x:george', 'father', 'p:sarah', 'suggested'], ['p:linda', 'wife', 'x:george', 'confirmed']]);
  });

  it('a family word can be approved about the other person instead', () => {
    const tree = newTree();
    const [s] = treeWordSuggestions(tree, nodesOf(tree));
    TreeEdit.approve(tree, s, 'chat:alex rivera');
    assert.deepEqual(tree.links.map((l) => [l.a, l.word, l.b, l.status]), [['p:linda', 'mother', 'chat:alex rivera', 'confirmed']]);
  });

  it('adding replaces what the tree said about the same pair, removing keeps it denied, and people added by hand can go', () => {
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

  it('reads back a saved tree, dropping what is malformed', () => {
    const t = readTree({ extras: [{ id: 'x:bea', name: 'Bea' }, { id: 'bad', name: 'x' }], links: [link('p:a', 'mother', 'you'), link('p:a', 'pope', 'you'), link('you', 'mother', 'you'), { ...link('p:a', 'aunt', 'you'), status: 'maybe' }] });
    assert.deepEqual(t.extras, [{ id: 'x:bea', name: 'Bea' }]);
    assert.equal(t.links.length, 1);
    assert.deepEqual(readTree(null), newTree());
  });
});

describe('treeElements', () => {
  const tree = newTree();
  tree.links.push(
    link('p:linda', 'mother', 'you'),
    link('p:tom', 'husband', 'p:linda'),
    link('p:sarah', 'friend', 'you'),
    link('p:linda', 'grandmother', 'new:kid', { status: 'suggested', names: { 'new:kid': 'Kid' } }),
  );
  const nodes = nodesOf(tree);
  const ids = (els, group) => els.filter((e) => e.group === group && !e.classes.includes('helper')).map((e) => e.data.id);

  it('the family view lays parents above children, puts partners side by side, and leaves friends out', () => {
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

  it('everyone shows friends too; suggestions can be hidden', () => {
    assert.ok(ids(treeElements(nodes, tree.links, { mode: 'everyone' }), 'nodes').includes('p:sarah'));
    assert.ok(ids(treeElements(nodes, tree.links, { mode: 'everyone' }), 'nodes').includes('chat:alex rivera'));
    const els = treeElements(nodes, tree.links, { mode: 'family', suggestions: false });
    assert.ok(!els.some((e) => e.data.status === 'suggested'));
    // Someone with no family relationship drawn is loose: put beside the tree, not in it.
    const all = treeElements(nodes, tree.links, { mode: 'everyone' });
    assert.deepEqual(all.filter((e) => e.group === 'nodes' && e.classes.includes('loose')).map((e) => e.data.id), ['chat:alex rivera', 'p:sarah']);
    assert.ok(all.find((e) => e.data.key === treeKey(tree.links[2])).classes.includes('nolayout'));
  });

  it('draws a pet in the family view, a generation under its owner', () => {
    const t = newTree();
    t.links.push(link('new:rex', 'pet', 'you', { names: { 'new:rex': 'Rex' } }));
    const els = treeElements(nodesOf(t), t.links, { mode: 'family' });
    assert.deepEqual(ids(els, 'nodes'), ['you', 'new:rex']);
    const e = els.find((x) => x.data.key === treeKey(t.links[0]));
    assert.deepEqual([e.data.source, e.data.target, e.data.minLen, e.classes], ['you', 'new:rex', 1, 'pet confirmed']);
  });

  it('puts loose people in a column beside the tree, each next to whom they know', () => {
    const pos = { you: { x: 0, y: 200 }, 'p:linda': { x: 0, y: 100 } };
    const linked = new Map([['p:sarah', ['you']], ['p:kim', ['you']], ['p:lone', []], ['p:ann', ['p:linda']]]);
    assert.deepEqual(treeLoosePositions(['p:sarah', 'p:kim', 'p:lone', 'p:ann'], linked, pos, 300, 50), {
      'p:ann': { x: 440, y: 100 }, 'p:kim': { x: 440, y: 200 }, 'p:sarah': { x: 440, y: 250 }, 'p:lone': { x: 440, y: 300 },
    });
  });
});

describe('keeping the layout', () => {
  const neighbors = new Map([['p:new', ['you']], ['p:lone', []]]);

  it('keeps saved places, and puts a new person where the fresh layout did, next to someone kept', () => {
    const saved = { you: [500, 400], 'p:mom': [500, 200] };
    const fresh = { you: { x: 0, y: 100 }, 'p:mom': { x: 0, y: 0 }, 'p:new': { x: 0, y: 200 }, 'p:lone': { x: 300, y: 0 } };
    const at = treeKeepLayout(['you', 'p:mom', 'p:new', 'p:lone'], saved, fresh, neighbors);
    assert.deepEqual(at.you, { x: 500, y: 400 });
    assert.deepEqual(at['p:mom'], { x: 500, y: 200 });
    assert.deepEqual(at['p:new'], { x: 500, y: 500 }); // below You, as the fresh layout had it
    assert.deepEqual(at['p:lone'], { x: 660, y: 200 }); // no one kept to go by: beside everything
  });

  it("moves a new person right until they cover no one", () => {
    const saved = { you: [0, 0], 'p:x': [0, 100] };
    const fresh = { you: { x: 0, y: 0 }, 'p:new': { x: 0, y: 100 } };
    const at = treeKeepLayout(['you', 'p:x', 'p:new'], saved, fresh, neighbors, () => 80);
    assert.equal(at['p:new'].y, 100);
    assert.ok(at['p:new'].x >= 92, String(at['p:new'].x));
  });

  it('is saved with the tree, and read back checked', () => {
    const t = readTree({ links: [], extras: [], layout: { family: { you: [1, 2], bad: [1], worse: ['a', 2] }, everyone: null } });
    assert.deepEqual(t.layout, { family: { you: [1, 2] }, everyone: {} });
  });
});
