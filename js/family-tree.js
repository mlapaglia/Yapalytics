/*
 * The family tree's people and relationships, per conversation, as data: what the Tree
 * view (js/panels/family-tree.js) draws with Cytoscape. No DOM, so it's unit tested.
 *
 * People (nodes) are You, the others in the chat, the people confirmed in the family
 * tree dialog, people added here by hand ("extras"), and people a summary named who
 * aren't any of those yet ("new:" until approved).
 *
 * A relationship (link) reads "a is the <word> of b" ("Linda is the mother of You").
 * Saved as { a, b, word, status, source, by, date, evidence, names }:
 *   status   'confirmed', 'suggested' or 'denied' (kept so it isn't suggested again)
 *   source   'you' (added here), 'summary' (from `by`'s summary) or 'words' (from a
 *            family word the person was found under, worked out when drawn, never saved
 *            until approved or denied)
 *   names    { "new:tom": "Tom" }: the names of new people the link refers to
 *
 * `layout` keeps where each person is drawn, per view ('family', 'everyone'), as
 * { id: [x, y] }: the arrangement the person made (dragging) stays when the tree changes.
 */

/** Relationship words: what each means in the tree, and whether it reads the other way ("son": b is the parent). */
const TREE_RELATIONS = [
  ['mother', 'parent'], ['father', 'parent'], ['parent', 'parent'],
  ['son', 'parent', true], ['daughter', 'parent', true], ['child', 'parent', true],
  ['stepmother', 'parent'], ['stepfather', 'parent'], ['stepson', 'parent', true], ['stepdaughter', 'parent', true],
  ['wife', 'partner'], ['husband', 'partner'], ['partner', 'partner'], ['fiance', 'partner'],
  ['boyfriend', 'partner'], ['girlfriend', 'partner'], ['ex', 'ex'],
  ['sister', 'sibling'], ['brother', 'sibling'], ['sibling', 'sibling'],
  ['grandmother', 'grandparent'], ['grandfather', 'grandparent'], ['grandparent', 'grandparent'],
  ['grandson', 'grandparent', true], ['granddaughter', 'grandparent', true], ['grandchild', 'grandparent', true],
  ['aunt', 'auntuncle'], ['uncle', 'auntuncle'], ['niece', 'auntuncle', true], ['nephew', 'auntuncle', true],
  ['cousin', 'cousin'], ['in-law', 'inlaw'],
  ['friend', 'friend'], ['best friend', 'friend'], ['coworker', 'coworker'], ['boss', 'coworker'],
  ['roommate', 'roommate'], ['neighbor', 'neighbor'],
  ['pet', 'pet', true], ['owner', 'pet'], ['other', 'other'],
];
const TREE_WORDS = TREE_RELATIONS.map(([w]) => w);
const TREE_RELATION = new Map(TREE_RELATIONS.map(([w, type, rev]) => [w, { type, rev: !!rev }]));
/** Types that read the same both ways. */
const TREE_SYMMETRIC = new Set(['partner', 'ex', 'sibling', 'cousin', 'inlaw', 'friend', 'coworker', 'roommate', 'neighbor', 'other']);
/** Types that make the family tree (the rest are drawn only with "Everyone"). Pets are family. */
const TREE_FAMILY = new Set(['parent', 'partner', 'ex', 'sibling', 'grandparent', 'auntuncle', 'cousin', 'inlaw', 'pet']);

/** A family word a person was found under, as a relationship word ("mom" -> "mother"). */
const KIN_RELATION = {
  mom: 'mother', mommy: 'mother', momma: 'mother', mama: 'mother', mamma: 'mother', mum: 'mother', mummy: 'mother', ma: 'mother', mother: 'mother',
  dad: 'father', daddy: 'father', dada: 'father', father: 'father', pops: 'father', parent: 'parent',
  stepmom: 'stepmother', stepmother: 'stepmother', stepdad: 'stepfather', stepfather: 'stepfather',
  grandma: 'grandmother', grandmother: 'grandmother', granny: 'grandmother', gran: 'grandmother', gram: 'grandmother', grams: 'grandmother', gramma: 'grandmother', grammy: 'grandmother', grandmama: 'grandmother',
  nana: 'grandmother', nanna: 'grandmother', nan: 'grandmother', mamaw: 'grandmother', mawmaw: 'grandmother', meemaw: 'grandmother', mimi: 'grandmother', oma: 'grandmother', abuela: 'grandmother', abuelita: 'grandmother',
  grandpa: 'grandfather', grandfather: 'grandfather', gramps: 'grandfather', grampa: 'grandfather', grandpop: 'grandfather', granddad: 'grandfather', grandad: 'grandfather', granddaddy: 'grandfather',
  papa: 'grandfather', papaw: 'grandfather', pawpaw: 'grandfather', peepaw: 'grandfather', poppy: 'grandfather', poppop: 'grandfather', opa: 'grandfather', abuelo: 'grandfather', abuelito: 'grandfather', grandparent: 'grandparent',
  sister: 'sister', sis: 'sister', sissy: 'sister', brother: 'brother', bro: 'brother', bubba: 'brother', sibling: 'sibling',
  son: 'son', daughter: 'daughter', stepson: 'stepson', stepdaughter: 'stepdaughter',
  wife: 'wife', wifey: 'wife', husband: 'husband', hubby: 'husband', fiance: 'fiance', 'fiancé': 'fiance', fiancee: 'fiance', 'fiancée': 'fiance',
  boyfriend: 'boyfriend', bf: 'boyfriend', girlfriend: 'girlfriend', gf: 'girlfriend',
  aunt: 'aunt', auntie: 'aunt', aunty: 'aunt', 'tía': 'aunt', uncle: 'uncle', unc: 'uncle', 'tío': 'uncle',
  cousin: 'cousin', niece: 'niece', nephew: 'nephew', grandson: 'grandson', granddaughter: 'granddaughter', grandkid: 'grandchild', grandchild: 'grandchild', grandchildren: 'grandchild',
  inlaws: 'in-law', bestie: 'best friend', bff: 'best friend', bestfriend: 'best friend', roommate: 'roommate', roomie: 'roommate',
  boss: 'boss', coworker: 'coworker', neighbor: 'neighbor', neighbour: 'neighbor',
};

/** A new, empty tree. */
function newTree() {
  return { extras: [], links: [], layout: { family: {}, everyone: {} } };
}

/** True when `tree` holds nothing worth saving. */
const treeEmpty = (tree) => !tree.extras.length && !tree.links.length && !Object.keys(tree.layout.family).length && !Object.keys(tree.layout.everyone).length;

/** A saved tree, checked: anything malformed is dropped. */
function readTree(raw) {
  const tree = newTree();
  if (!raw || typeof raw !== 'object') return tree;
  const str = (x) => (typeof x === 'string' ? x : '');
  for (const p of Array.isArray(raw.extras) ? raw.extras : []) {
    if (p && /^x:/.test(str(p.id)) && str(p.name).trim()) tree.extras.push({ id: p.id, name: p.name.trim() });
  }
  for (const l of Array.isArray(raw.links) ? raw.links : []) {
    if (!l || !str(l.a) || !str(l.b) || l.a === l.b || !TREE_RELATION.has(l.word)) continue;
    if (!['confirmed', 'suggested', 'denied'].includes(l.status)) continue;
    tree.links.push({
      a: l.a, b: l.b, word: l.word, status: l.status,
      source: ['you', 'summary', 'words'].includes(l.source) ? l.source : 'you',
      by: str(l.by) || null, date: str(l.date), evidence: str(l.evidence),
      names: l.names && typeof l.names === 'object' ? Object.fromEntries(Object.entries(l.names).filter(([k, v]) => /^new:/.test(k) && str(v))) : {},
    });
  }
  for (const mode of ['family', 'everyone']) {
    const saved = raw.layout && raw.layout[mode];
    if (!saved || typeof saved !== 'object') continue;
    for (const [id, p] of Object.entries(saved)) {
      if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) tree.layout[mode][id] = [p[0], p[1]];
    }
  }
  return tree;
}

/**
 * Where to draw `ids` so the arrangement the person made stays: a node with a `saved`
 * position ([x, y]) keeps it; a new one goes where the `fresh` layout ({ id: { x, y } })
 * put it relative to a neighbour (from `neighbors`, a Map of id -> ids) that has a saved
 * place, or else to the right of everything, then right again until it covers no one.
 * `width(id)` is a node's width. Returns { id: { x, y } }.
 */
function treeKeepLayout(ids, saved, fresh, neighbors, width = () => 80, height = 30) {
  const out = {};
  for (const id of ids) if (saved[id]) out[id] = { x: saved[id][0], y: saved[id][1] };
  const kept = Object.values(out);
  const right = kept.length ? Math.max(...kept.map((p) => p.x)) : 0;
  const top = kept.length ? Math.min(...kept.map((p) => p.y)) : 0;
  const covers = (id, p) => Object.entries(out).some(([o, q]) => o !== id
    && Math.abs(q.x - p.x) < (width(o) + width(id)) / 2 + 12 && Math.abs(q.y - p.y) < height + 10);
  let spare = 0;
  for (const id of ids) {
    if (out[id]) continue;
    const anchor = (neighbors.get(id) || []).find((n) => saved[n] && fresh[n]);
    let p = anchor && fresh[id]
      ? { x: out[anchor].x + (fresh[id].x - fresh[anchor].x), y: out[anchor].y + (fresh[id].y - fresh[anchor].y) }
      : { x: right + 160, y: top + 46 * spare++ };
    for (let i = 0; i < 60 && covers(id, p); i++) p = { x: p.x + 40, y: p.y };
    // Still on someone after all that: past everyone placed, on the same row.
    if (covers(id, p)) p = { x: Math.max(...Object.entries(out).map(([o, q]) => q.x + width(o) / 2)) + width(id) / 2 + 40, y: p.y };
    out[id] = p;
  }
  return out;
}

/** What a link means: { type, from, to } with `from` the parent (or elder, or owner) for one-way types. */
function treeEdge(link) {
  const r = TREE_RELATION.get(link.word) || { type: 'other', rev: false };
  const [from, to] = r.rev ? [link.b, link.a] : [link.a, link.b];
  if (TREE_SYMMETRIC.has(r.type) && from > to) return { type: r.type, from: to, to: from };
  return { type: r.type, from, to };
}

/** A link's identity: two links with the same key say the same thing (one per tree). */
function treeKey(link) {
  const e = treeEdge(link);
  return `${e.type}|${e.from}|${e.to}`;
}

/** A name as a node id part: lowercased, single spaces. */
const treeSlug = (name) => String(name).trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The tree's people: You, `chat` (the others in the conversation, by name), the
 * confirmed `people` (curateNames units), the tree's extras and the new people its
 * links name. A confirmed person whose words include a chat member's first name is that
 * member. A person's `aliases` are the ids the tree may still hold for them: the
 * member's own ("chat:sarah jones") and their other entries' ("p:sarah" once Sarah is
 * grouped under Sally, the more mentioned). treeMigrate moves links and places from
 * those. Returns [{ id, name, kind: 'you'|'chat'|'person'|'extra'|'new', unit, chat, aliases }].
 */
function treeNodes({ people = [], chat = [], tree }) {
  const nodes = [{ id: 'you', name: 'You', kind: 'you' }];
  const taken = new Map(); // chat member -> the person who is them
  const persons = people.map((u) => ({
    id: `p:${u.id}`, name: u.label, kind: 'person', unit: u, chat: false,
    aliases: u.keys.filter((k) => k !== u.id).map((k) => `p:${k}`),
  }));
  for (const name of chat) {
    const first = treeSlug(name).split(' ')[0];
    const p = persons.find((x) => !x.chat && x.unit.words.includes(first));
    if (p) {
      p.chat = true;
      p.aliases.push(`chat:${treeSlug(name)}`);
      taken.set(name, p);
    }
  }
  for (const name of chat) if (!taken.has(name)) nodes.push({ id: `chat:${treeSlug(name)}`, name, kind: 'chat' });
  nodes.push(...persons);
  for (const x of tree.extras) nodes.push({ id: x.id, name: x.name, kind: 'extra' });
  const have = new Set(nodes.map((n) => n.id));
  for (const l of tree.links) {
    for (const id of [l.a, l.b]) {
      if (!have.has(id) && id.startsWith('new:') && l.status !== 'denied') {
        have.add(id);
        nodes.push({ id, name: (l.names && l.names[id]) || id.slice(4), kind: 'new' });
      }
    }
  }
  return nodes;
}

/**
 * The node `name` means, from what a model wrote: You ("you", "me"), a chat member or
 * confirmed person by name or any word they were found under, an extra, or else a new
 * person ("new:<name>"). '' when it isn't a usable name.
 */
function treeResolve(name, nodes) {
  const n = treeSlug(name).replace(/^(?:the user|user|me|myself|yourself)$/, 'you').replace(/'s$/, '');
  if (!n || n.length > 40 || !/\p{L}/u.test(n)) return '';
  if (n === 'you') return 'you';
  const first = n.split(' ')[0];
  for (const node of nodes) {
    if (node.kind === 'you') continue;
    const names = [treeSlug(node.name), ...(node.unit ? node.unit.words : [])];
    if (names.includes(n)) return node.id;
  }
  for (const node of nodes) {
    if (node.kind === 'chat' && treeSlug(node.name).split(' ')[0] === first) return node.id;
    if (node.kind === 'person' && node.unit.words.includes(first) && first.length >= 3) return node.id;
  }
  return `new:${n}`;
}

/**
 * Links that say the same thing (one key) made one: a decision (confirmed or denied)
 * wins over a suggestion, and the latest decision over an earlier one.
 */
function treeDedupe(tree) {
  const keep = new Map(); // key -> index in tree.links
  tree.links.forEach((l, i) => {
    const k = treeKey(l);
    const j = keep.get(k);
    if (j === undefined || l.status !== 'suggested' || tree.links[j].status === 'suggested') keep.set(k, i);
  });
  const kept = new Set(keep.values());
  tree.links = tree.links.filter((_, i) => kept.has(i));
}

/**
 * A person keeps what the tree said about them under another id (treeNodes' `aliases`:
 * a chat member confirmed as them, an entry grouped into them): links and places move
 * to the person's id. Returns true when something moved (the tree should be saved).
 */
function treeMigrate(tree, nodes) {
  const to = new Map(nodes.flatMap((n) => (n.aliases || []).map((a) => [a, n.id])));
  let moved = false;
  for (const l of tree.links) {
    for (const end of ['a', 'b']) {
      if (to.has(l[end])) {
        l[end] = to.get(l[end]);
        moved = true;
      }
    }
  }
  tree.links = tree.links.filter((l) => l.a !== l.b);
  for (const mode of ['family', 'everyone']) {
    const places = tree.layout[mode];
    for (const [from, id] of to) {
      if (!places[from]) continue;
      if (!places[id]) places[id] = places[from];
      delete places[from];
      moved = true;
    }
  }
  if (moved) treeDedupe(tree);
  return moved;
}

/** The link with `key` in `tree`, or undefined. */
function treeFind(tree, key) {
  return tree.links.find((l) => treeKey(l) === key);
}

/**
 * The links `profile` (a summary's, its relations: { relation, to, date, evidence })
 * suggests for person node `personId`: "<person> is the <relation> of <to>".
 */
function treeSuggestionsFrom(profile, personId, nodes) {
  const out = [];
  for (const r of profile.relations || []) {
    const b = treeResolve(r.to, nodes);
    if (!b || b === personId || !TREE_RELATION.has(r.relation)) continue;
    const link = { a: personId, b, word: r.relation, status: 'suggested', source: 'summary', by: personId, date: r.date || '', evidence: r.evidence || '', names: {} };
    if (b.startsWith('new:')) link.names[b] = r.to.trim();
    out.push(link);
  }
  return out;
}

/**
 * Put a summary's suggestions in the tree: the person's earlier summary suggestions
 * still waiting are replaced, and nothing the tree already says (confirmed, waiting or
 * denied) is suggested again.
 */
function treeMergeSuggestions(tree, personId, suggestions) {
  tree.links = tree.links.filter((l) => !(l.source === 'summary' && l.by === personId && l.status === 'suggested'));
  const have = new Set(tree.links.map(treeKey));
  for (const s of suggestions) {
    const k = treeKey(s);
    if (have.has(k)) continue;
    have.add(k);
    tree.links.push(s);
  }
}

/**
 * Suggestions from the family words people were found under ("mom" grouped under Linda:
 * "Linda is the mother of You"), for people with no relationship to You or a chat member
 * yet, in any status. Worked out when drawn; not saved.
 */
function treeWordSuggestions(tree, nodes) {
  const chatIds = new Set(nodes.filter((n) => n.kind === 'you' || n.kind === 'chat' || n.chat).map((n) => n.id));
  const linked = new Set();
  for (const l of tree.links) {
    if (chatIds.has(l.a)) linked.add(l.b);
    if (chatIds.has(l.b)) linked.add(l.a);
  }
  const out = [];
  for (const n of nodes) {
    if (n.kind !== 'person' || n.chat || linked.has(n.id)) continue;
    const word = n.unit.keys.map((k) => KIN_RELATION[k]).find(Boolean);
    if (word) out.push({ a: n.id, b: 'you', word, status: 'suggested', source: 'words', by: null, date: '', evidence: `Found as "${n.unit.keys.filter((k) => KIN_RELATION[k]).join('", "')}"`, names: {} });
  }
  return out;
}

/*
 * Changes to a tree. Each changes `tree` in place.
 */
const TreeEdit = {
  /** Add "a is the <word> of b" as confirmed (replacing whatever the tree said about it). Returns its key. */
  link(tree, a, word, b, names = {}) {
    const link = { a, b, word, status: 'confirmed', source: 'you', by: null, date: '', evidence: '', names };
    const k = treeKey(link);
    tree.links = tree.links.filter((l) => treeKey(l) !== k);
    tree.links.push(link);
    return k;
  },

  /**
   * Approve a suggestion (`link`, saved or worked out). A new person it names becomes an
   * extra (one with that name already there is reused), in every link that names them.
   * `b` approves it about someone else instead ("Linda is the mother of Alex").
   */
  approve(tree, link, b = null) {
    const l = { ...link, b: b || link.b, names: { ...link.names }, status: 'confirmed' };
    for (const id of [l.a, l.b]) {
      if (!id.startsWith('new:')) continue;
      const name = l.names[id] || id.slice(4);
      const extra = tree.extras.find((x) => treeSlug(x.name) === treeSlug(name)) || TreeEdit.addPerson(tree, name);
      for (const other of tree.links) {
        if (other.a === id) other.a = extra.id;
        if (other.b === id) other.b = extra.id;
      }
      if (l.a === id) l.a = extra.id;
      if (l.b === id) l.b = extra.id;
    }
    const was = treeKey(link);
    const k = treeKey(l);
    tree.links = tree.links.filter((x) => treeKey(x) !== was && treeKey(x) !== k);
    tree.links.push(l);
    // Links renamed to the new person may now say what another link says: keep one,
    // the decision over a suggestion.
    treeDedupe(tree);
    return k;
  },

  /**
   * Turn a suggestion down, or take a relationship out: kept as denied so it isn't
   * suggested again. Turning down a suggestion the tree already has confirmed leaves the
   * confirmed one (only taking it out removes it).
   */
  deny(tree, link) {
    const k = treeKey(link);
    if (link.status === 'suggested' && tree.links.some((l) => l.status === 'confirmed' && treeKey(l) === k)) {
      tree.links = tree.links.filter((l) => !(l.status === 'suggested' && treeKey(l) === k));
      return;
    }
    tree.links = tree.links.filter((l) => treeKey(l) !== k);
    tree.links.push({ ...link, status: 'denied' });
  },

  /** A person added by hand. Returns { id, name }. */
  addPerson(tree, name) {
    const base = `x:${treeSlug(name)}`;
    let id = base;
    for (let i = 2; tree.extras.some((x) => x.id === id); i++) id = `${base}-${i}`;
    const extra = { id, name: name.trim() };
    tree.extras.push(extra);
    return extra;
  },

  /** Take out a person added by hand, and every relationship they're in. */
  removePerson(tree, id) {
    tree.extras = tree.extras.filter((x) => x.id !== id);
    tree.links = tree.links.filter((l) => l.a !== id && l.b !== id);
  },
};

/**
 * Cytoscape's elements for the tree: the nodes and the links to draw (confirmed, and
 * waiting ones with `suggestions`). `mode` 'family' draws family relationships only,
 * between the people they connect, with You always there; 'everyone' draws everyone,
 * and the people with no family relationship drawn are 'loose': the view puts them
 * beside the tree, next to whoever they're linked to.
 * For the layered layout, one-way links (parent, grandparent, aunt/uncle, pet) are laid out
 * top to bottom, `minLen` ranks apart; family links within a generation (partners,
 * siblings, cousins) get an invisible helper node above both, so they land side by side.
 * Links that aren't laid out are 'nolayout'.
 */
function treeElements(nodes, links, { mode = 'family', suggestions = true } = {}) {
  const shown = links.filter((l) => l.status === 'confirmed' || (suggestions && l.status === 'suggested'));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = [];
  const family = new Set(['you']); // people with a family relationship drawn
  for (const l of shown) {
    const e = treeEdge(l);
    if (mode === 'family' && !TREE_FAMILY.has(e.type)) continue;
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    if (TREE_FAMILY.has(e.type)) {
      family.add(e.from);
      family.add(e.to);
    }
    edges.push({ l, e });
  }
  const els = [];
  for (const n of nodes) {
    if (mode === 'family' && !family.has(n.id)) continue;
    els.push({ group: 'nodes', data: { id: n.id, label: n.name, kind: n.kind }, classes: `${n.kind}${n.chat ? ' chat' : ''}${family.has(n.id) ? '' : ' loose'}` });
  }
  const ONE_WAY = { parent: 1, grandparent: 2, auntuncle: 1, pet: 1 }; // a pet goes under its owner
  for (const { l, e } of edges) {
    const key = treeKey(l);
    const oneWay = ONE_WAY[e.type];
    els.push({
      group: 'edges',
      data: { id: `e:${key}`, key, source: e.from, target: e.to, type: e.type, word: l.word, status: l.status, minLen: oneWay || 1 },
      classes: `${e.type} ${l.status}${oneWay ? '' : ' nolayout'}`,
    });
    if (!oneWay && TREE_FAMILY.has(e.type)) {
      const h = `h:${key}`;
      els.push({ group: 'nodes', data: { id: h, label: '' }, classes: 'helper' });
      for (const t of [e.from, e.to]) els.push({ group: 'edges', data: { id: `${h}>${t}`, source: h, target: t, minLen: 1, word: '' }, classes: 'helper' });
    }
  }
  return els;
}

/**
 * Where the loose people go (treeElements), beside a laid out tree: one column to the
 * right of it, each next to the first person they're linked to, in that person's order
 * from the top, `gap` apart, then the unlinked ones. `pos` maps node ids to { x, y };
 * `right` is the tree's right edge. Returns { id: { x, y } }.
 */
function treeLoosePositions(loose, linkedTo, pos, right, gap = 46) {
  const anchorY = (id) => {
    const to = (linkedTo.get(id) || []).find((t) => pos[t]);
    return to ? pos[to].y : Infinity;
  };
  const order = [...loose].sort((a, b) => anchorY(a) - anchorY(b) || (a < b ? -1 : 1));
  const out = {};
  let y = -Infinity;
  const top = Math.min(...Object.values(pos).map((p) => p.y), 0);
  for (const id of order) {
    const want = anchorY(id);
    y = Math.max(Number.isFinite(want) ? want : y + gap, Number.isFinite(y) ? y + gap : top);
    out[id] = { x: right + 140, y };
  }
  return out;
}

/** "Linda is the mother of You", for lists. */
function treeSentence(link, nodes) {
  const name = (id) => (nodes.find((n) => n.id === id) || {}).name || (link.names && link.names[id]) || id.replace(/^\w+:/, '');
  return `${name(link.a)} is the ${link.word} of ${name(link.b)}`;
}
