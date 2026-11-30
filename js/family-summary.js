/*
 * Summaries of the people a conversation mentions (the Family tab). For one person:
 *
 *   1. Find every message that mentions them (any of the words they were found under).
 *   2. Take the 15 messages before and after each mention, within that conversation
 *      (the app's conversations: messages with no silence longer than the gap), merging
 *      windows that touch. That's what the model reads, never the rest of the chat.
 *   3. Pack those excerpts, in date order, into parts that fit LM Studio's context.
 *   4. Each part: the model writes notes on the person (relationship, dated facts,
 *      connections, tone), constrained to FAMILY_NOTES_SCHEMA.
 *   5. The notes are combined, in rounds when they don't fit one request, into one
 *      profile (FAMILY_PROFILE_SCHEMA).
 *
 * Pure helpers, unit tested in Node. The Family tab (js/panels/family.js) runs them.
 */

/** Messages kept before and after each mention. */
const FAMILY_WINDOW = 15;
/** A part is at most this many tokens of excerpts: about a minute of reading for a 27B model. */
const FAMILY_PART_TOKENS = 20000;
/** Tokens kept free in a request besides the reply: the instructions and some slack. */
const FAMILY_PROMPT_TOKENS = 1000;
/** Reply limits: a part's notes, and the combined profile. */
const FAMILY_NOTES_TOKENS = 1500;
const FAMILY_PROFILE_TOKENS = 2500;

/**
 * Characters of excerpts (or notes) one request can hold, for a model loaded with
 * `context` tokens at `charsPerToken`, leaving `replyTokens` for the answer.
 */
function familyPartChars(context, charsPerToken, replyTokens = FAMILY_PROFILE_TOKENS) {
  const tokens = Math.min(FAMILY_PART_TOKENS, context - FAMILY_PROMPT_TOKENS - replyTokens);
  return Math.max(2000, Math.floor(tokens * charsPerToken * 0.95));
}

/**
 * Indexes of the messages in `msgs` that mention someone written as any of `words`
 * (findNamesSteps' words: lowercased, no "'s"). A generator: yields 0–1 now and then.
 */
function* familyMentionsSteps(msgs, words) {
  const want = new Set(words);
  const out = [];
  for (let i = 0; i < msgs.length; i++) {
    const body = msgs[i].b;
    if (body) {
      for (const raw of wordsOf(body)) {
        if (want.has(nameToken(raw))) {
          out.push(i);
          break;
        }
      }
    }
    if (i % (STEP_MSGS * 10) === STEP_MSGS * 10 - 1) yield (i + 1) / msgs.length;
  }
  return out;
}

/**
 * The message ranges ([start, end], inclusive) around `mentions` (sorted indexes into
 * `msgs`): `win` messages each side, cut at the edges of the conversation the mention
 * is in (a silence longer than `gap` ms starts a new one). Ranges that overlap or touch
 * in one conversation are merged.
 */
function familyWindows(msgs, mentions, { gap = CONVO_GAP, win = FAMILY_WINDOW } = {}) {
  const out = [];
  let convStart = 0, scanned = 0;
  for (const i of mentions) {
    // Walk forward to the conversation holding i: where the last long silence before it ends.
    for (; scanned < i; scanned++) if (msgs[scanned + 1].t - msgs[scanned].t > gap) convStart = scanned + 1;
    let convEnd = i;
    while (convEnd - i < win && convEnd + 1 < msgs.length && msgs[convEnd + 1].t - msgs[convEnd].t <= gap) convEnd++;
    const a = Math.max(convStart, i - win), b = convEnd;
    const prev = out[out.length - 1];
    if (prev && a <= prev[1] + 1 && prev[2] === convStart) prev[1] = Math.max(prev[1], b);
    else out.push([a, b, convStart]);
  }
  return out.map(([a, b]) => [a, b]);
}

/** How many conversations the ranges come from (merged ranges never span two). */
function familyConversationCount(msgs, ranges, gap = CONVO_GAP) {
  let n = 0, lastEnd = -1;
  for (const [a, b] of ranges) {
    let same = lastEnd >= 0;
    for (let i = lastEnd; same && i < a; i++) if (msgs[i + 1].t - msgs[i].t > gap) same = false;
    if (!same) n++;
    lastEnd = b;
  }
  return n;
}

/** One message as a transcript line: "14:02 Alex: text [photo]". */
function familyLine(m, speakerOf) {
  return familyLines(m, speakerOf, Infinity)[0];
}

/**
 * One message as transcript lines of at most `max` characters: one line, or for a
 * message too long for that, its text in pieces, each after the time and who said it
 * ("14:02 Alex (continued): …"), so nothing is cut.
 */
function familyLines(m, speakerOf, max) {
  const dt = new Date(m.t);
  const who = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())} ${m.o ? 'You' : speakerOf(m)}`;
  const text = [(m.b || '').replace(/\s*\n\s*/g, ' / ').trim(), attachmentTags(m)].filter(Boolean).join(' ');
  if (who.length + 2 + text.length <= max) return [`${who}: ${text}`];
  const out = [];
  for (let i = 0; i < text.length;) {
    const head = i ? `${who} (continued): ` : `${who}: `;
    const room = Math.max(1, max - head.length);
    // Break after a space when there's one in the last fifth, not inside a word.
    let end = Math.min(text.length, i + room);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > i + room * 0.8) end = space + 1;
    }
    out.push(head + text.slice(i, end).trimEnd());
    i = end;
  }
  return out;
}

/**
 * The excerpts as text, packed into parts of at most `maxChars` (a range longer than
 * that is cut into pieces, and so is a message: familyLines). Each part is
 * { text, first, last } (days, "YYYY-MM-DD"): excerpts separated by "---", each under
 * day headers.
 */
function familyParts(msgs, ranges, { maxChars, speakerOf = () => 'Them' }) {
  const parts = [];
  let cur = null;
  const close = () => {
    if (cur && cur.lines.length) parts.push({ text: cur.lines.join('\n'), first: cur.first, last: cur.last });
    cur = null;
  };
  for (const [a, b] of ranges) {
    let day = null;
    let started = false;
    for (let i = a; i <= b; i++) {
      const m = msgs[i];
      if (!(m.b && m.b.trim()) && !attachmentTags(m)) continue;
      const d = isoDay(m.t);
      const dayHead = `## ${d} (${WEEKDAY[new Date(m.t).getDay()]})`;
      // Room for "---" and the day header in a new part, so each piece fits one.
      for (const line of familyLines(m, speakerOf, maxChars - 6 - dayHead.length)) {
        const cost = () => (started ? 0 : 4) + (d !== day ? dayHead.length + 1 : 0) + line.length + 1;
        if (cur && cur.size + cost() > maxChars && cur.lines.length) {
          close();
          day = null;
          started = false;
        }
        const add = cost();
        if (!cur) cur = { lines: [], size: 0, first: d, last: d };
        if (!started) {
          if (cur.lines.length) cur.lines.push('---');
          started = true;
        }
        if (d !== day) {
          cur.lines.push(dayHead);
          day = d;
        }
        cur.lines.push(line);
        cur.size += add;
        cur.last = d;
      }
    }
  }
  close();
  return parts;
}

const FAMILY_FACTS = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: { date: { type: 'string' }, fact: { type: 'string' } },
    required: ['date', 'fact'],
  },
};
/** The profile's details: like the notes' facts, as `detail`. */
const FAMILY_DETAILS = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: { date: { type: 'string' }, detail: { type: 'string' } },
    required: ['date', 'detail'],
  },
};
const FAMILY_CONNECTIONS = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: { person: { type: 'string' }, relation: { type: 'string' } },
    required: ['person', 'relation'],
  },
};

/** What the model notes about the person from one part (or several parts' notes combined). */
const FAMILY_NOTES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    relationship: { type: 'string' },
    facts: FAMILY_FACTS,
    connections: FAMILY_CONNECTIONS,
    tone: { type: 'string' },
    unsure: { type: 'string' },
  },
  required: ['relationship', 'facts', 'connections', 'tone', 'unsure'],
};

/**
 * How the person is related to others, for the family tree: "<person> is the
 * <relation> of <to>", with a relationship word from TREE_WORDS (js/family-tree.js).
 */
const FAMILY_RELATIONS = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      relation: { type: 'string', enum: TREE_WORDS },
      to: { type: 'string' },
      date: { type: 'string' },
      evidence: { type: 'string' },
    },
    required: ['relation', 'to', 'date', 'evidence'],
  },
};

/** The person's profile, from every part's notes. */
const FAMILY_PROFILE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string' },
    relationship: { type: 'string' },
    details: FAMILY_DETAILS,
    relations: FAMILY_RELATIONS,
    unsure: { type: 'string' },
  },
  required: ['summary', 'relationship', 'details', 'relations', 'unsure'],
};

/**
 * Who the model is reading about: `person` { label, words, roles }, in a conversation
 * between You and `others` (a name, or several in a group chat), with `people` the
 * other confirmed people's names (for connections).
 */
function familyIntro({ person, others, people = [] }) {
  const called = [...new Set(person.words)].map((w) => `"${w}"`).join(', ');
  const kin = person.roles.length
    ? ` Some of those are family or friend words, so work out whose ${person.roles.map((r) => r.toLowerCase()).join(' or ')} they are: yours, or ${others}'s.`
    : '';
  const known = people.length ? ` Other people in these messages include ${people.join(', ')}: use those names for them.` : '';
  return `You're learning about one person, ${person.label}, from a text conversation between You and ${others}. In the messages they're called ${called} (in any capitals).${kin}${known} Some mentions may be about someone else with the same name: leave those out and say so in "unsure".`;
}

/** Instructions for one part's notes. */
function familyNotesSystem(ctx) {
  return `${familyIntro(ctx)}

You get excerpts of the conversation around the messages that mention them, separated by "---". Days start with "## YYYY-MM-DD" headers. Use only what the excerpts show; don't guess.

Reply with a JSON object:
- relationship: who ${ctx.person.label} is to You and to ${ctx.others} ("Your mother", "${ctx.others}'s coworker"), or "" if the excerpts don't say.
- facts: up to 12 significant details about ${ctx.person.label}: family, where they live, work, school, health, milestones, plans, events, what they like. Each with the date (YYYY-MM-DD, from the day headers) it came up, and as one short sentence.
- connections: up to 8 other people ${ctx.person.label} is connected to, and how ("married to", "sister of", "works with").
- tone: one sentence on how You and ${ctx.others} talk about ${ctx.person.label}, or "".
- unsure: mentions that seem to be about someone else, or anything unclear, or "".`;
}

/** Instructions for combining notes: into notes again (`final` false) or the profile. */
function familyCombineSystem(ctx, final) {
  const what = final
    ? `Reply with a JSON object:
- summary: 3 to 6 sentences on who ${ctx.person.label} is, how they're related, what's going on in their life, and how that changed over time.
- relationship: who they are to You and to ${ctx.others}, in a few words, or "" if the notes don't say.
- details: up to 15 of the most significant facts, oldest first, each with its date (YYYY-MM-DD) and as one short sentence.
- relations: up to 12 ways ${ctx.person.label} is related to someone, each read as "${ctx.person.label} is the <relation> of <to>". relation is one of the listed words (use "other" only when none fits). to is "You", ${familyToNames(ctx)}, or the name of someone else the notes name. date is when the notes show it (YYYY-MM-DD) or "", and evidence is the fact that shows it, in a few words. Only relations the notes show; leave out guesses.
- unsure: what the notes say may be someone else or unclear, or "".`
    : `Reply with a JSON object in the same form as the notes: relationship, facts (up to 20, oldest first, each with its date), connections (up to 10), tone, unsure.`;
  return `${familyIntro(ctx)}

You get notes on ${ctx.person.label}, each from a different part of the conversation, oldest first. Combine them: drop repeats, keep the most significant facts, and where something changed over time (a move, a new job) keep the latest and say when it changed. Use only the notes; don't guess.

${what}`;
}

/** The names a relation can be "to", besides You and new names: the chat's others and the confirmed people. */
function familyToNames(ctx) {
  return [ctx.others, ...(ctx.people || [])].map((n) => `"${n}"`).join(', ');
}

/** The user message for a part: its excerpts. */
function familyPartPrompt(part) {
  return `# Excerpts from ${part.first} to ${part.last}\n\n${part.text}`;
}

/** Notes (parseFamilyNotes) as text for combining. */
function familyNotesText(notes, i) {
  const lines = [`# Notes ${i + 1} (${notes.first} to ${notes.last})`];
  if (notes.relationship) lines.push(`Relationship: ${notes.relationship}`);
  if (notes.facts.length) lines.push('Facts:', ...notes.facts.map((f) => `- ${f.date}: ${f.fact}`));
  if (notes.connections.length) lines.push('Connections:', ...notes.connections.map((c) => `- ${c.person}: ${c.relation}`));
  if (notes.tone) lines.push(`Tone: ${notes.tone}`);
  if (notes.unsure) lines.push(`Unsure: ${notes.unsure}`);
  return lines.join('\n');
}

/** The JSON object in a model's reply (code fences and text around it tolerated). */
function familyJson(raw) {
  const s = String(raw || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new AiError("The model's reply wasn't the JSON asked for. Try again, or try another model.");
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch (e) {
    throw new AiError("The model's reply wasn't valid JSON. Try again, or try another model.");
  }
}

const familyStr = (x) => (typeof x === 'string' ? x.trim() : '');

/** True when `s` is a real day "YYYY-MM-DD" (not February 31) within [first, last]. */
function familyDay(s, first, last) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m || s < first || s > last) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * Dated facts, checked: a real day in YYYY-MM-DD within [first, last] (others are dropped
 * and counted), text present. Sorted oldest first.
 */
function familyFacts(list, key, first, last) {
  let dropped = 0;
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    const date = familyStr(f && f.date), text = familyStr(f && f[key]);
    if (!text) continue;
    if (!familyDay(date, first, last)) {
      dropped++;
      continue;
    }
    out.push({ date, [key]: text });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { out, dropped };
}

function familyConnections(list) {
  return (Array.isArray(list) ? list : [])
    .map((c) => ({ person: familyStr(c && c.person), relation: familyStr(c && c.relation) }))
    .filter((c) => c.person && c.relation);
}

/**
 * Relations, checked: a relationship word from the list, someone it's to, and a date
 * only when it's YYYY-MM-DD within [first, last] (else none; the relation stays).
 */
function familyRelations(list, first, last) {
  return (Array.isArray(list) ? list : []).map((r) => {
    const date = familyStr(r && r.date);
    return {
      relation: familyStr(r && r.relation).toLowerCase(),
      to: familyStr(r && r.to),
      date: familyDay(date, first, last) ? date : '',
      evidence: familyStr(r && r.evidence),
    };
  }).filter((r) => TREE_WORDS.includes(r.relation) && r.to);
}

/** A part's (or a round's) notes, checked: facts dated inside [first, last] only. */
function parseFamilyNotes(raw, { first, last }) {
  const o = familyJson(raw);
  const facts = familyFacts(o.facts, 'fact', first, last);
  return {
    first,
    last,
    relationship: familyStr(o.relationship),
    facts: facts.out,
    connections: familyConnections(o.connections),
    tone: familyStr(o.tone),
    unsure: familyStr(o.unsure),
    dropped: facts.dropped,
  };
}

/** The profile, checked like the notes. Throws AiError when it has no summary. */
function parseFamilyProfile(raw, { first, last }) {
  const o = familyJson(raw);
  const summary = familyStr(o.summary);
  if (!summary) throw new AiError("The model's reply was missing the summary. Try again, or try another model.");
  const details = familyFacts(o.details, 'detail', first, last);
  return {
    summary,
    relationship: familyStr(o.relationship),
    details: details.out,
    relations: familyRelations(o.relations, first, last),
    unsure: familyStr(o.unsure),
    dropped: details.dropped,
  };
}

/**
 * `notes` grouped, in order, so each group's text (familyNotesText, joined) fits in
 * `maxChars`. A note that fills a request on its own is a group of its own.
 */
function familyNoteGroups(notes, maxChars) {
  const out = [];
  let cur = [], size = 0;
  notes.forEach((n, i) => {
    const len = familyNotesText(n, i).length + 2;
    if (cur.length && size + len > maxChars) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(n);
    size += len;
  });
  if (cur.length) out.push(cur);
  return out;
}

/** At most this many timeline entries are saved for a person (storage is small). */
const FAMILY_TIMELINE_MAX = 500;

/**
 * Every checked, dated fact about the person, for the timeline: the profile's details
 * (from: 'summary') and every part's notes (from: 'notes'), repeats in one row dropped,
 * oldest first. The summary's come first when there are too many to keep.
 */
function familyTimeline(partNotes, profile) {
  const out = [];
  const seen = new Set();
  const add = (date, text, from) => {
    const key = `${from}|${date}|${text.toLowerCase()}`;
    if (seen.has(key) || out.length >= FAMILY_TIMELINE_MAX) return;
    seen.add(key);
    out.push({ date, text, from });
  };
  for (const d of profile.details) add(d.date, d.detail, 'summary');
  for (const n of partNotes) for (const f of n.facts) add(f.date, f.fact, 'notes');
  const row = { summary: 0, notes: 1 };
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : row[a.from] - row[b.from]));
}

/**
 * A summary's timeline: saved with it, or (summaries saved before there were timelines)
 * its profile's details.
 */
function familyTimelineOf(summary) {
  if (Array.isArray(summary.timeline)) return summary.timeline;
  return familyTimeline([], summary.profile);
}

/** The timeline by day and row: [{ date, from, facts: [text] }], oldest first. */
function familyTimelineDays(timeline) {
  const byDay = new Map();
  for (const t of timeline) {
    const key = `${t.from}|${t.date}`;
    const d = byDay.get(key) || byDay.set(key, { date: t.date, from: t.from, facts: [] }).get(key);
    d.facts.push(t.text);
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
