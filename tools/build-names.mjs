/*
 * Builds js/data/names.js, the name list the family tree's name search uses. The site
 * has no build step: the output is checked in, and this script only reruns when the
 * sources change.
 *
 * Sources:
 *   - US Social Security Administration baby names, national data (yob1880.txt …
 *     yob2024.txt, "Name,Sex,Count" per line). A US government work, public domain.
 *     https://www.ssa.gov/oact/babynames/limits.html → "National data".
 *   - Nicknames from carltonnorthern/nicknames (names.csv, "name1,relationship,name2"),
 *     Apache-2.0: https://github.com/carltonnorthern/nicknames. Only the pairs whose
 *     two names are both in the list are kept.
 *   - SCOWL word lists by Kevin Atkinson, as packaged in wordlist-english 1.2.1 (MIT;
 *     SCOWL's own notice is in the package's Copyright file). Only used to decide which
 *     names are also everyday words and which words are one typo from a name. No word
 *     list ships with the site.
 *
 *   mkdir ssa && (cd ssa && curl -O https://www.ssa.gov/oact/babynames/names.zip && unzip names.zip)
 *   npm pack wordlist-english@1.2.1 && tar xzf wordlist-english-1.2.1.tgz   # makes package/
 *   curl -O https://raw.githubusercontent.com/carltonnorthern/nicknames/master/names.csv
 *   node tools/build-names.mjs ssa package names.csv
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [ssaDir, scowlDir, nicknameCsv] = process.argv.slice(2);
if (!ssaDir || !scowlDir || !nicknameCsv) {
  console.error('usage: node tools/build-names.mjs <ssa yob*.txt dir> <wordlist-english package dir> <nicknames names.csv>');
  process.exit(1);
}

// A name has to have been given at least this many times (all years, both sexes) to be
// listed: about 51,000 names. Rarer ones are mostly spellings no one would type in a chat.
const MIN_BIRTHS = 50;
// Names and words this short are never read as typos (too many neighbours).
const TYPO_MIN = 4;

// Words people type in chats that word lists don't have. They're never names here
// ("Ty", "Kay"), and never typos of one ("gonna" isn't "Donna").
const CHAT_WORDS = `lol lmao lmfao rofl haha hahaha hahah hehe heh omg omfg wtf idk ikr tbh smh ngl fr rn ty thx
  tysm pls plz gonna wanna gotta kinda sorta dunno lemme gimme yall y'all tho thru nite cuz coz bc yeah yea yep yup
  nope nah ok okay okey kk hmm hmmm ugh omw brb ttyl bday bff hun hon bae boo dude bro sis fam lil gurl girlie
  xoxo xo jk np nvm ppl srsly prob probs def totes legit yass yasss ayy ayye aww awww ooh oops yay woo whoa
  mmm mhm uh um umm ya yo yah ye yeh sup wassup wyd hbu wbu imo imho irl dm dms ig insta fb snap tiktok
  min mins hr hrs sec secs vid vids pic pics selfie emoji gif gifs meme memes noob bruh fml lit sus cap ily ilysm luv bby babe babes`;

// Names that are also words a word list leaves out, because it lists them capitalized:
// months, places, brands and assistants. They're kept, but flagged like "will" and "hope".
const PROPER_WORDS = `january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday
  christian christmas easter
  paris london berlin madrid rome milan venice florence vienna sydney melbourne dublin
  austin dallas houston denver phoenix orlando savannah charlotte jackson memphis nashville raleigh
  aurora madison lincoln jordan brooklyn chelsea camden kingston aspen sierra nevada dakota montana
  georgia virginia carolina indiana india china africa asia america kenya sahara
  alexa siri google tesla mercedes porsche lexus harley chevy ford dodge jeep kia
  target nike adidas apple amazon disney netflix canon`;

// Family and friend words: the family tree looks for these itself (js/names.js).
const KIN_TERMS = new Function(`${readFileSync(new URL('../js/names.js', import.meta.url), 'utf8')}\nreturn KIN_TERMS;`)();
const KIN_WORDS = new Set(KIN_TERMS.flatMap(([, w]) => w.split(/[ |]/)));

const words = (s) => s.split(/\s+/).filter(Boolean);

// Births per name, all years.
const births = new Map();
for (const f of readdirSync(ssaDir).filter((f) => /^yob\d{4}\.txt$/.test(f))) {
  for (const line of readFileSync(join(ssaDir, f), 'utf8').split(/\r?\n/)) {
    const [name, , count] = line.split(',');
    if (!name) continue;
    const k = name.toLowerCase();
    births.set(k, (births.get(k) || 0) + Number(count));
  }
}
const ranked = [...births]
  .filter(([n, c]) => c >= MIN_BIRTHS && n.length >= 2 && !KIN_WORDS.has(n))
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  .map(([n]) => n);

// Less common words that are often typed as words in chats all the same.
const CHAT_NOUNS = 'buddy candy kitty princess diamond cherry valentine honey';
// Common words that, in a chat, almost always mean the person: "tell jack", not "jack up the car".
const MOSTLY_NAMES = 'don ken gene sue pat ray bob nick frank jack wade chuck';

// SCOWL: levels 10 and 20 are everyday words; up to 70 is everything a chat might hold.
const scowl = (levels, dialects = ['english', 'american', 'british', 'canadian', 'australian']) => {
  const out = new Set();
  for (const dialect of dialects) {
    for (const l of levels) for (const w of JSON.parse(readFileSync(join(scowlDir, `${dialect}-words-${l}.json`), 'utf8'))) out.add(w);
  }
  return out;
};
const common = scowl([10, 20], ['english', 'american']);
for (const w of words(`${CHAT_WORDS} ${PROPER_WORDS} ${CHAT_NOUNS}`)) common.add(w);
for (const w of words(MOSTLY_NAMES)) common.delete(w);
const all = scowl([10, 20, 35, 40, 50, 55, 60, 70]);
for (const w of words(CHAT_WORDS)) all.add(w);
const rarer = scowl([35, 40, 50, 55, 60, 70], ['english', 'american']);

// A name that's also a word is left out when the name is rare: in a chat, "tell",
// "love", "lotus" and "wanna" are the word. Names past EVERYDAY_RANK are left out when
// they're an everyday word, past WORD_RANK when they're any word; one in between ("Kale")
// is kept, flagged as an everyday word like "Will". KEEP_NAMES are kept and flagged anyway.
const EVERYDAY_RANK = 3000;
const WORD_RANK = 6000;
const KEEP_NAMES = new Set(words('art rob'));
const names = ranked.filter((n, i) => KEEP_NAMES.has(n) || !(
  words(CHAT_WORDS).includes(n) || (i >= EVERYDAY_RANK && common.has(n)) || (i >= WORD_RANK && rarer.has(n))
));
const nameSet = new Set(names);
const everyday = names.filter((n) => KEEP_NAMES.has(n) || common.has(n) || rarer.has(n) && ranked.indexOf(n) >= EVERYDAY_RANK);

// Optimal string alignment distance of 1: one letter added, dropped, changed, or two
// next to each other swapped. Same first letter only, as in js/names.js.
function oneEdit(a, b) {
  if (a === b || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
    return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.slice(i) === l.slice(i + 1);
}

// Words one edit from a name or family word: never read as that name misspelled
// ("marry" isn't "Mary", "farther" isn't "father").
const deletes = (w) => {
  const out = new Set([w]);
  for (let i = 0; i < w.length; i++) out.add(w.slice(0, i) + w.slice(i + 1));
  return out;
};
const byDelete = new Map();
for (const n of [...names, ...KIN_WORDS]) {
  if (n.length < TYPO_MIN) continue;
  for (const d of deletes(n)) (byDelete.get(d) || byDelete.set(d, []).get(d)).push(n);
}
const nearWords = [];
for (const w of all) {
  if (w.length < TYPO_MIN || nameSet.has(w) || KIN_WORDS.has(w) || !/^[a-z]+$/.test(w)) continue;
  const near = new Set();
  for (const d of deletes(w)) for (const n of byDelete.get(d) || []) near.add(n);
  if ([...near].some((n) => oneEdit(w, n))) nearWords.push(w);
}
nearWords.sort();

// Nicknames: "michael mike mikey,elizabeth liz…", each name then its nicknames.
const nicks = new Map();
for (const line of readFileSync(nicknameCsv, 'utf8').split(/\r?\n/).slice(1)) {
  const [a, rel, b] = line.trim().toLowerCase().split(',');
  if (rel !== 'has_nickname' || a === b || !nameSet.has(a) || !nameSet.has(b)) continue;
  (nicks.get(a) || nicks.set(a, new Set()).get(a)).add(b);
}
const nicknames = [...nicks].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([a, bs]) => [a, ...[...bs].sort()].join(' ')).join(',');

const out = `/*
 * Generated by tools/build-names.mjs: don't edit by hand.
 *
 * Given names from the US Social Security Administration's baby names data (public
 * domain): the ${names.length.toLocaleString('en-US')} names given at least ${MIN_BIRTHS} times since 1880, most
 * common first. \`everyday\` are those that are also everyday words ("will", "hope",
 * "june"), and \`nearWords\` are words one typo from a name ("marry"), both worked out
 * with the SCOWL word lists, whose notice follows. \`nicknames\` are names and their
 * nicknames ("michael mike mikey,…") from carltonnorthern/nicknames (Apache-2.0).
 *
 *   Copyright 2000-2016 by Kevin Atkinson
 *
 *   Permission to use, copy, modify, distribute and sell these word lists, the
 *   associated scripts, the output created from the scripts, and its documentation for
 *   any purpose is hereby granted without fee, provided that the above copyright notice
 *   appears in all copies and that both that copyright notice and this permission notice
 *   appear in supporting documentation. Kevin Atkinson makes no representations about
 *   the suitability of this array for any purpose. It is provided "as is" without
 *   express or implied warranty.
 */
const NAME_DATA = {
  names: '${names.join(' ')}',
  everyday: '${everyday.join(' ')}',
  nearWords: '${nearWords.join(' ')}',
  nicknames: '${nicknames}',
};
`;
writeFileSync(new URL('../js/data/names.js', import.meta.url), out);
console.log(`${names.length} names, ${everyday.length} everyday, ${nearWords.length} near words, ${nicks.size} names with nicknames, ${(out.length / 1024).toFixed(0)} KB`);
