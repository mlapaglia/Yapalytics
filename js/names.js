/*
 * Finding the people a conversation mentions, for the family tree. Every word of every
 * message is looked up, whatever its capitals, in a list of given names
 * (js/data/names.js, loaded when the family tree first opens), the conversation names
 * loaded, and a list of family and friend words ("mom", "grandpa", "bestie").
 * Misspellings of a name the conversation also spells right are counted with it.
 * Everything runs on this device. No DOM, so it's unit tested in Node.
 */

/**
 * Family and friend words, by what they say about someone. Words between bars mean the
 * same ("mom mommy mama"): the family tree suggests grouping them. Plurals count too.
 */
const KIN_TERMS = [
  ['Parent', 'mom mommy momma mama mamma mum mummy ma mother|dad daddy dada father pops|parent|stepmom stepmother|stepdad stepfather'],
  ['Grandparent', 'grandma grandmother granny gran gram grams gramma grammy grandmama|nana nanna nan|mamaw mawmaw|meemaw|mimi|oma|abuela abuelita|grandpa grandfather gramps grampa grandpop granddad grandad granddaddy|papa|papaw pawpaw|peepaw|poppy poppop|opa|abuelo abuelito|grandparent'],
  ['Sibling', 'sister sis sissy|brother bro bubba|sibling|stepsister|stepbrother'],
  ['Child', 'son|daughter|stepson|stepdaughter|kiddo'],
  ['Partner', 'wife wifey|husband hubby|fiance fiancé|fiancee fiancée|boyfriend bf|girlfriend gf'],
  ['Relative', 'aunt auntie aunty tía|uncle unc tío|cousin|niece|nephew|grandson|granddaughter|grandkid grandchild grandchildren|godmother|godfather|godson|goddaughter|inlaws'],
  ['Friend', 'bestie bff bestfriend|roommate roomie'],
  ['Other', 'boss|coworker|neighbor neighbour'],
];

/** Misspellings are only looked for in words at least this long, against names this long. */
const NAME_TYPO_MIN = 4;

/**
 * The name list ready to look words up in. `data` is NAME_DATA; `contactNames` are
 * names from the loaded conversations, found even when the list doesn't have them.
 */
function nameLexicon(data, contactNames = []) {
  const split = (s) => (s ? s.split(' ') : []);
  const nearWords = new Set(split(data.nearWords));
  const names = new Map(); // name -> rank (0 is the most common)
  split(data.names).forEach((n, i) => names.set(n, i));
  const everyday = new Set(split(data.everyday));
  const contacts = new Set();
  for (const raw of contactNames) {
    const n = nameToken(String(raw).toLowerCase());
    if (n.length < 2 || /[^\p{L}]/u.test(n)) continue; // not a name
    // A contact called like a word ("Ocean", "Min") is found, but as an everyday word,
    // for the person to confirm: most uses may be the word.
    if (nearWords.has(n)) everyday.add(n);
    else contacts.add(n);
    if (!names.has(n)) names.set(n, names.size);
  }
  const kin = new Map(); // word -> role
  const kinSame = new Map(); // word -> the words that mean the same
  for (const [role, groups] of KIN_TERMS) {
    for (const group of groups.split('|')) {
      const same = split(group);
      for (const w of same) {
        kin.set(w, role);
        kinSame.set(w, same);
      }
    }
  }
  // "michael mike mikey,elizabeth liz…": a name, then its nicknames. Linked both ways,
  // but two nicknames of one name aren't linked: Liz and Beth are both Elizabeth.
  const nicknames = new Map(); // word -> Set of words
  const link = (a, b) => (nicknames.get(a) || nicknames.set(a, new Set()).get(a)).add(b);
  for (const group of (data.nicknames || '').split(',')) {
    const [name, ...nicks] = split(group);
    for (const n of nicks) {
      link(name, n);
      link(n, name);
    }
  }
  return { names, contacts, kin, kinSame, nicknames, everyday, near: nearWords };
}

/** A word as it's counted: no possessive "'s" and no other apostrophes ("d'angelo" is "dangelo"). */
function nameToken(w) {
  return w.replace(/'s$/, '').replace(/'/g, '');
}

/** "sarahhh" -> ["sarahh", "sarah"]: runs of 3 or more of a letter cut to two, then to one. */
function squeezeRuns(w) {
  return /(\p{L})\1\1/u.test(w) ? [w.replace(/(\p{L})\1{2,}/gu, '$1$1'), w.replace(/(\p{L})\1{2,}/gu, '$1')] : [];
}

/**
 * True when `a` and `b` are one edit apart, starting with the same letter: a letter added,
 * dropped or changed, or two letters next to each other swapped ("micheal", "michael").
 */
function oneEdit(a, b) {
  if (a === b || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let i = 0;
    while (a[i] === b[i]) i++;
    let j = a.length - 1;
    while (a[j] === b[j]) j--;
    return i === j || (j === i + 1 && a[i] === b[j] && a[j] === b[i]);
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.slice(i) === l.slice(i + 1);
}

/** What `w` names: { kind: 'kin' | 'name' | 'everyday', key }, or null. */
function resolveNameWord(w, lex) {
  for (const t of [w, ...squeezeRuns(w)]) {
    if (lex.kin.has(t)) return { kind: 'kin', key: t };
    if (t.length > 2 && t.endsWith('s') && lex.kin.has(t.slice(0, -1))) return { kind: 'kin', key: t.slice(0, -1) };
    if (lex.names.has(t)) return { kind: lex.everyday.has(t) && !lex.contacts.has(t) ? 'everyday' : 'name', key: t };
  }
  return null;
}

/** A name or word as a heading: "sarah" -> "Sarah". */
const nameLabel = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * Finds the people `msgs` mention. A generator (like the word counts, spec 028): it
 * yields how far it is (0–1) and returns
 *   { messages, people: [{ key, label, kind, role, n, first, last, forms, samples }], words }
 * most mentioned first. `kind` is 'name', 'kin' (a family or friend word, with its
 * `role`) or 'everyday' (a name that's also a common word, like "will"). `n` counts
 * mentions; `first` and `last` are message times; `forms` are the other ways it was
 * written ([word, mentions], misspellings included); `samples` are up to 3 message
 * indexes (the first two and the latest). `words` has every word in the messages, as
 * word -> [mentions, first, second and last message index], for curateNames.
 * `status` gets { phase, done, total } as it goes.
 */
function* findNamesSteps(msgs, lex, status = {}) {
  const words = new Map(); // word -> [mentions, first index, second index, last index]
  Object.assign(status, { phase: 'scan', done: 0, total: msgs.length });
  for (let i = 0; i < msgs.length; i++) {
    const body = msgs[i].b;
    if (body) {
      for (const raw of wordsOf(body)) {
        if (/[\d_]/.test(raw)) continue;
        const w = nameToken(raw);
        if (w.length < 2) continue;
        const rec = words.get(w);
        if (!rec) words.set(w, [1, i, -1, i]);
        else {
          if (rec[3] !== i) {
            if (rec[2] < 0) rec[2] = i;
            rec[3] = i;
          }
          rec[0]++;
        }
      }
    }
    if (i % STEP_MSGS === STEP_MSGS - 1) {
      status.done = i + 1;
      yield (0.9 * (i + 1)) / msgs.length;
    }
  }
  status.done = msgs.length;
  status.phase = 'spelling';
  yield 0.9;

  // Every word that names someone, by what it names.
  const people = new Map(); // kind:key -> { key, kind, role, forms: Map(word -> rec) }
  const unknown = [];
  let seen = 0;
  for (const [w, rec] of words) {
    const r = resolveNameWord(w, lex);
    if (r) {
      const id = `${r.kind}:${r.key}`;
      const p = people.get(id) || people.set(id, { key: r.key, kind: r.kind, role: r.kind === 'kin' ? lex.kin.get(r.key) : null, forms: new Map() }).get(id);
      p.forms.set(w, rec);
    } else if (w.length >= NAME_TYPO_MIN && !lex.near.has(w) && /^\p{L}+$/u.test(w)) unknown.push(w);
    if (++seen % STEP_WORDS === 0) yield 0.9;
  }
  const mentions = (p) => {
    let n = 0;
    for (const rec of p.forms.values()) n += rec[0];
    return n;
  };

  // Names the conversation spells right are what misspellings are matched against:
  // indexed by every way of dropping one letter, so a word finds its near names quickly.
  const targets = [...people.values()].filter((p) => p.kind !== 'everyday' && p.key.length >= NAME_TYPO_MIN);
  for (const p of targets) p.n = mentions(p);
  const byDelete = new Map();
  const index = (w, p) => {
    const out = new Set([w]);
    for (let i = 0; i < w.length; i++) out.add(w.slice(0, i) + w.slice(i + 1));
    for (const d of out) (byDelete.get(d) || byDelete.set(d, []).get(d)).push(p);
  };
  for (const p of targets) index(p.key, p);
  const nearest = (w, n, ok) => {
    let best = null;
    const tried = new Set();
    for (const d of [w, ...[...w].map((_, i) => w.slice(0, i) + w.slice(i + 1))]) {
      for (const p of byDelete.get(d) || []) {
        if (tried.has(p)) continue;
        tried.add(p);
        if (oneEdit(w, p.key) && ok(p, n) && (!best || p.n > best.n)) best = p;
      }
    }
    return best;
  };

  // A word that isn't a name or a word one typo from a name, used no more than the
  // name it's one typo from, is that name misspelled.
  for (const w of unknown) {
    const rec = words.get(w);
    const p = nearest(w, rec[0], (t, n) => t.n >= n);
    if (p) p.forms.set(w, rec);
    if (++seen % STEP_WORDS === 0) yield 0.95;
  }

  // A much rarer spelling of a name ("Jenifer", "Micheal": a tenth as common or less in
  // the list), used a third as often as the common one here, is the same name. The 200
  // most common names are never another's spelling: "Mary" isn't "Mark" misspelled. A
  // name with a letter added at the end is a nickname, not a spelling: "Mikey".
  const rank = (p) => lex.names.get(p.key);
  const rare = targets.filter((p) => p.kind === 'name' && rank(p) >= 200 && !lex.contacts.has(p.key)).sort((a, b) => a.n - b.n);
  const endsAdded = (a, b) => (a.length < b.length ? b.startsWith(a) : a.startsWith(b));
  for (const p of rare) {
    const into = nearest(p.key, p.n, (t, n) => t !== p && t.kind === 'name' && t.n >= 3 * n && rank(t) * 10 < rank(p) && !endsAdded(t.key, p.key) && people.has(`name:${t.key}`));
    if (!into) continue;
    for (const [w, rec] of p.forms) into.forms.set(w, rec);
    into.n += p.n;
    people.delete(`name:${p.key}`);
  }

  const out = [];
  for (const p of people.values()) {
    const forms = [...p.forms.keys()].filter((w) => w !== p.key).map((w) => [w, p.forms.get(w)[0]]);
    forms.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    out.push({ key: p.key, label: nameLabel(p.key), kind: p.kind, role: p.role, ...nameWordStats([...p.forms.keys()], words, msgs), forms });
  }
  out.sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1));
  status.phase = 'done';
  return { messages: msgs.length, people: out, words };
}

/**
 * How `ws` (words in `words`, findNamesSteps') were used together: { n } mentions, the
 * `first` and `last` message times, and up to 3 `samples` (message indexes: the first
 * two and the latest).
 */
function nameWordStats(ws, words, msgs) {
  let n = 0, first = Infinity, last = -1;
  const idx = new Set();
  for (const w of ws) {
    const rec = words.get(w);
    if (!rec) continue;
    n += rec[0];
    first = Math.min(first, rec[1]);
    last = Math.max(last, rec[3]);
    for (const i of [rec[1], rec[2], rec[3]]) if (i >= 0) idx.add(i);
  }
  const sorted = [...idx].sort((a, b) => a - b);
  const samples = sorted.length <= 3 ? sorted : [sorted[0], sorted[1], sorted[sorted.length - 1]];
  return { n, first: n ? msgs[first].t : null, last: n ? msgs[last].t : null, samples };
}

/** findNamesSteps in one go. */
function findNames(msgs, lex) {
  return runSteps(findNamesSteps(msgs, lex));
}

/**
 * A regex for `words` (the ways someone was written) as whole words with an optional
 * "'s", and an optional plural "s" when `plural`, for highlighting them in a message.
 */
function nameMentionRe(words, plural = false) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const alts = [...words].sort((a, b) => b.length - a.length).map(esc);
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts.join('|')})${plural ? 's?' : ''}(?:['’]s)?(?![\\p{L}\\p{N}])`, 'iu');
}

// ------------------------------------------------------------------ curating the list

/*
 * What the person decided about one conversation's names. Kept by entry key (the word
 * an entry was found under: "michael", "mom"), never message text:
 *   people     [{ name, keys }]: confirmed people. One key is a name confirmed as a name;
 *              several are grouped ("mike", "michael"). `name` '' shows the most
 *              mentioned key.
 *   removed    keys that aren't names ("grace" the word)
 *   split      other spellings taken out of the entry they were counted with, to be
 *              entries of their own ("micheal" isn't Michael)
 *   added      words the person added: entries of their own, whatever the name list says
 *   dismissed  suggestions turned down, as "a|b" (sorted)
 */
function newCuration() {
  return { people: [], removed: [], split: [], added: [], dismissed: [] };
}

/** A saved curation, checked: anything malformed is dropped. */
function readCuration(raw) {
  const cur = newCuration();
  if (!raw || typeof raw !== 'object') return cur;
  const words = (xs) => (Array.isArray(xs) ? [...new Set(xs.filter((x) => typeof x === 'string' && x))] : []);
  for (const p of Array.isArray(raw.people) ? raw.people : []) {
    const keys = words(p && p.keys);
    if (keys.length) cur.people.push({ name: typeof p.name === 'string' ? p.name : '', keys });
  }
  for (const k of ['removed', 'split', 'added', 'dismissed']) cur[k] = words(raw[k]);
  return cur;
}

/** True when `cur` holds no decisions (nothing worth saving). */
const curationEmpty = (cur) => !cur.people.length && !cur.removed.length && !cur.split.length && !cur.added.length && !cur.dismissed.length;

/** A suggestion's id: its two keys, sorted. */
const pairId = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * The list as the person has curated it. `result` is findNamesSteps' over `msgs`. Returns
 *   people       confirmed people, most mentioned first
 *   review       entries not decided on yet, most mentioned first
 *   removed      entries marked as not names
 *   suggestions  [{ a, b, keys: [a key, b key], why }]: two units (people or entries)
 *                that may be one person, by nickname, short form, spelling or same
 *                family word
 * Each unit is { id, label, name, keys, kind, roles, confirmed, removed, parts, words,
 * forms, n, first, last, samples }: `parts` its entries ({ key, label, n }), `words`
 * every way it was written, `forms` those that aren't an entry's key, with mentions.
 */
function curateNames(result, msgs, cur, lex) {
  const own = new Set([...cur.split, ...cur.added]);
  const entries = new Map(); // key -> { key, label, kind, role, words }
  for (const p of result.people) {
    entries.set(p.key, { key: p.key, label: p.label, kind: p.kind, role: p.role, words: [p.key, ...p.forms.map(([w]) => w).filter((w) => !own.has(w))] });
  }
  for (const w of own) {
    if (!entries.has(w) && result.words.has(w)) entries.set(w, { key: w, label: nameLabel(w), kind: 'name', role: null, words: [w] });
  }
  for (const e of entries.values()) e.n = nameWordStats(e.words, result.words, msgs).n;

  const unit = (keys, name, confirmed, removed = false) => {
    const parts = keys.map((k) => entries.get(k)).sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1));
    const words = parts.flatMap((e) => e.words);
    const keySet = new Set(keys);
    return {
      id: parts[0].key,
      label: name || parts[0].label,
      name,
      keys: parts.map((e) => e.key),
      kind: parts.some((e) => e.kind === 'name') ? 'name' : parts[0].kind,
      roles: [...new Set(parts.map((e) => e.role).filter(Boolean))],
      confirmed,
      removed,
      parts: parts.map((e) => ({ key: e.key, label: e.label, n: e.n })),
      words,
      forms: words.filter((w) => !keySet.has(w)).map((w) => [w, result.words.get(w)[0]]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
      ...nameWordStats(words, result.words, msgs),
    };
  };
  const byMentions = (a, b) => b.n - a.n || (a.id < b.id ? -1 : 1);

  const removedKeys = new Set(cur.removed);
  const taken = new Set();
  const people = [];
  for (const p of cur.people) {
    const keys = p.keys.filter((k) => entries.has(k) && !removedKeys.has(k) && !taken.has(k));
    if (!keys.length) continue;
    for (const k of keys) taken.add(k);
    people.push(unit(keys, p.name, true));
  }
  const review = [];
  const removed = [];
  for (const k of entries.keys()) {
    if (removedKeys.has(k)) removed.push(unit([k], '', false, true));
    else if (!taken.has(k)) review.push(unit([k], '', false));
  }
  people.sort(byMentions);
  review.sort(byMentions);
  removed.sort(byMentions);

  // Suggestions, between people and entries not decided on. An everyday word ("will")
  // is only suggested once it's confirmed as a name: "will" isn't short for William.
  const unitOf = new Map();
  for (const u of [...people, ...review]) {
    if (u.confirmed || u.kind !== 'everyday') for (const k of u.keys) unitOf.set(k, u);
  }
  const dismissed = new Set(cur.dismissed);
  // Turned down for any of the two units' keys: the same two, however they're grouped now.
  const turnedDown = (ua, ub) => ua.keys.some((x) => ub.keys.some((y) => dismissed.has(pairId(x, y))));
  const byPrefix = new Map(); // "jen" -> ["jennifer", "jenny"]
  for (const [k, u] of unitOf) {
    if (u.kind === 'kin' || k.length < 4) continue;
    for (let i = 3; i < k.length; i++) (byPrefix.get(k.slice(0, i)) || byPrefix.set(k.slice(0, i), []).get(k.slice(0, i))).push(k);
  }
  const suggestions = [];
  const seen = new Set();
  const consider = (a, b, why) => {
    const ua = unitOf.get(a), ub = unitOf.get(b);
    if (!ua || !ub || ua === ub || turnedDown(ua, ub)) return;
    const id = pairId(ua.id, ub.id);
    if (seen.has(id)) return;
    seen.add(id);
    const [x, y] = byMentions(ua, ub) <= 0 ? [ua, ub] : [ub, ua];
    suggestions.push({ a: x, b: y, keys: x === ua ? [a, b] : [b, a], why });
  };
  // Spellings one letter apart, when one is a rare name or none ("Jennfier" and
  // "Jennifer"); two common names ("Mary", "Mark") are two people.
  const dropOne = (w) => [...new Set([...w].map((_, i) => w.slice(0, i) + w.slice(i + 1)))];
  const byDelete = new Map();
  for (const [k, u] of unitOf) {
    if (u.kind === 'kin' || k.length < NAME_TYPO_MIN) continue;
    for (const d of [k, ...dropOne(k)]) (byDelete.get(d) || byDelete.set(d, []).get(d)).push(k);
  }
  const rare = (k) => !(lex.names.get(k) < 200);
  for (const [k, u] of unitOf) {
    if (u.kind === 'kin') {
      for (const b of lex.kinSame.get(k) || []) consider(k, b, 'mean the same');
      continue;
    }
    for (const b of lex.nicknames.get(k) || []) consider(k, b, 'nickname');
    if (k.length >= 3) for (const b of byPrefix.get(k) || []) consider(k, b, 'short for');
    if (k.length < NAME_TYPO_MIN) continue;
    for (const d of [k, ...dropOne(k)]) {
      for (const b of byDelete.get(d) || []) if ((rare(k) || rare(b)) && oneEdit(k, b)) consider(k, b, 'spelling');
    }
  }
  suggestions.sort((s, t) => t.a.n + t.b.n - (s.a.n + s.b.n) || (pairId(s.a.id, s.b.id) < pairId(t.a.id, t.b.id) ? -1 : 1));
  return { people, review, removed, suggestions };
}

/** What the person typed, as a word is looked up ("Mikey's" -> "mikey"), or '' when it isn't one word. */
function nameWordOf(text) {
  const w = nameToken(String(text).trim().toLowerCase().replace(/[‘’ʼ]/g, "'"));
  return /^\p{L}{2,}$/u.test(w) ? w : '';
}

/*
 * Changes to a curation. Each changes `cur` in place; keys are entry keys.
 */
const Curate = {
  /** The confirmed person holding `key`, or undefined. */
  personOf(cur, key) {
    return cur.people.find((p) => p.keys.includes(key));
  },

  /** These are names: each becomes a confirmed person of its own, unless it's in one. */
  confirm(cur, keys) {
    cur.removed = cur.removed.filter((k) => !keys.includes(k));
    for (const k of keys) if (!Curate.personOf(cur, k)) cur.people.push({ name: '', keys: [k] });
  },

  /** These aren't names: out of any person, onto the removed list. */
  remove(cur, keys) {
    cur.people = cur.people.map((p) => ({ ...p, keys: p.keys.filter((k) => !keys.includes(k)) })).filter((p) => p.keys.length);
    cur.removed = [...new Set([...cur.removed, ...keys])];
  },

  /** Back from the removed list, to be decided on again. */
  restore(cur, keys) {
    cur.removed = cur.removed.filter((k) => !keys.includes(k));
  },

  /**
   * One person: these keys and everyone in a person with any of them. Keeps the name
   * `name`, or the first one those people had.
   */
  group(cur, keys, name = '') {
    const hit = cur.people.filter((p) => p.keys.some((k) => keys.includes(k)));
    const all = [...new Set([...hit.flatMap((p) => p.keys), ...keys])];
    cur.people = cur.people.filter((p) => !hit.includes(p));
    cur.people.push({ name: name || (hit.find((p) => p.name) || {}).name || '', keys: all });
    cur.removed = cur.removed.filter((k) => !keys.includes(k));
  },

  /** Take `key` out of its group: a confirmed person of its own. */
  takeOut(cur, key) {
    const p = Curate.personOf(cur, key);
    if (!p || p.keys.length < 2) return;
    p.keys = p.keys.filter((k) => k !== key);
    cur.people.push({ name: '', keys: [key] });
  },

  /** Call the person holding `keys[0]` `name` ('' for the default), confirming it if need be. */
  rename(cur, keys, name) {
    if (!Curate.personOf(cur, keys[0])) Curate.group(cur, keys);
    Curate.personOf(cur, keys[0]).name = name.trim();
  },

  /** `word`, counted as another spelling of an entry, is someone else: an entry of its own. */
  split(cur, word) {
    if (!cur.split.includes(word)) cur.split.push(word);
  },

  /**
   * The person typed `word` in as a name or nickname: an entry and a confirmed person of
   * its own. Returns the word as it's looked up, or '' when it isn't one word.
   */
  add(cur, word) {
    const w = nameWordOf(word);
    if (!w) return '';
    if (!cur.added.includes(w)) cur.added.push(w);
    Curate.confirm(cur, [w]);
    return w;
  },

  /** Turn down the suggestion that `a` and `b` are one person. */
  dismiss(cur, a, b) {
    const id = pairId(a, b);
    if (!cur.dismissed.includes(id)) cur.dismissed.push(id);
  },
};
