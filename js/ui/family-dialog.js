/*
 * The family tree dialog: finding the people a conversation mentions, and curating the
 * list. It loads the name list (js/data/names.js) the first time, reads every message in
 * the selection in slices (findNamesSteps, js/names.js) with its progress showing, then
 * lists what it found. The person confirms names, marks words that aren't names, groups
 * the ways one person is called (with suggestions), takes misspellings apart and adds
 * nicknames. Those decisions are saved in this browser per conversation (Prefs.
 * familyNames). Nothing leaves this device.
 */

const Family = {
  msgs: null, // the selection the result is for
  result: null, // findNamesSteps' result, or null while searching
  lex: null, // nameLexicon for…
  lexContacts: null, // …this Data.contacts
  run: 0, // the search running now; a newer one, or closing, makes an older one stale
  status: {}, // findNamesSteps' { phase, done, total }
  ticker: null,
  scanning: false, // a search is running for `msgs`
  error: null, // why the last search couldn't run
  contact: null, // the conversation the dialog is for
  cur: null, // its curation (newCuration)
  view: null, // curateNames' result, as drawn
  units: new Map(), // unit id -> unit, as drawn
  picked: new Set(), // unit ids ticked
  open: new Set(), // unit ids showing their messages
  editing: null, // the unit id being renamed
  filter: '',
  allSuggestions: false, // every suggestion shown, not just the first few
  note: '', // what adding a nickname said
};

const FAMILY_SUGGESTIONS = 5;

let nameDataLoad = null;

/** NAME_DATA, loading js/data/names.js the first time it's asked for. */
function loadNameData() {
  if (typeof NAME_DATA !== 'undefined') return Promise.resolve(NAME_DATA);
  nameDataLoad = nameDataLoad || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'js/data/names.js';
    s.onload = () => resolve(NAME_DATA);
    s.onerror = () => {
      nameDataLoad = null;
      s.remove();
      reject(new Error("The name list couldn't be loaded."));
    };
    document.head.append(s);
  });
  return nameDataLoad;
}

/** The first names of the people in the loaded conversations, for nameLexicon. */
function contactFirstNames() {
  const out = new Set();
  const first = (name) => {
    if (isRealName(name)) out.add(name.trim().split(/\s+/)[0]); // not "Me" or a number
  };
  for (const c of Data.contacts.values()) {
    if (c.person) continue;
    if (!c.group) first(c.name);
    for (const [name] of c.members || []) first(name);
  }
  return [...out];
}

function familyStatusText() {
  const s = Family.status;
  if (s.phase === 'scan') return `Reading messages… ${fmtNum(s.done)} of ${fmtNum(s.total)}`;
  if (s.phase === 'spelling') return 'Matching misspelled names…';
  return 'Loading the name list…';
}

function renderFamilyStatus() {
  const s = Family.status;
  const share = s.phase === 'scan' && s.total ? 0.9 * (s.done / s.total) : s.phase === 'spelling' ? 0.95 : 0;
  $('#familyStatusText').textContent = familyStatusText();
  $('#familyMeter').style.width = `${Math.round(share * 100)}%`;
  const tab = document.getElementById('familyScanNote'); // the Family tab's, while it waits
  if (tab) tab.textContent = `Finding names… ${familyStatusText()}`;
}

function stopFamilyTicker() {
  clearInterval(Family.ticker);
  Family.ticker = null;
}

/** Search `msgs` again from the start, showing progress until the names are in. */
async function startFamilySearch(msgs) {
  const run = ++Family.run;
  Family.msgs = msgs;
  Family.result = null;
  Family.error = null;
  Family.scanning = true;
  Family.status = {};
  show('#familyStatus', true);
  show('#familyResults', false);
  $('#familyRescan').disabled = true;
  renderFamilyStatus();
  let data;
  try {
    data = await loadNameData();
  } catch (e) {
    if (run !== Family.run) return;
    Family.scanning = false;
    Family.error = `${e.message} Check your connection and try again.`;
    $('#familyStatusText').textContent = Family.error;
    $('#familyRescan').disabled = false;
    Panels.invalidate(['family']);
    return;
  }
  if (run !== Family.run) return; // started again while the list loaded
  if (!Family.lex || Family.lexContacts !== Data.contacts) {
    Family.lex = nameLexicon(data, contactFirstNames());
    Family.lexContacts = Data.contacts;
  }
  const status = Object.assign(Family.status, { phase: 'scan', done: 0, total: msgs.length });
  renderFamilyStatus();
  stopFamilyTicker();
  Family.ticker = setInterval(renderFamilyStatus, 100);
  Background.run('names', run, () => findNamesSteps(msgs, Family.lex, status), (result) => {
    if (run !== Family.run) return;
    stopFamilyTicker();
    Family.scanning = false;
    Family.result = result;
    if ($('#familyDlg').open) renderFamilyResults();
    Panels.invalidate(['family']);
  }, { first: true });
}

/** Names for `msgs`: found already, being found, or found now. */
function ensureFamilySearch(msgs) {
  if (Family.msgs === msgs && (Family.result || Family.scanning)) return;
  startFamilySearch(msgs);
}

const familyMentions = (n) => `${fmtNum(n)} mention${n === 1 ? '' : 's'}`;

function familySpan(u) {
  if (!u.n) return 'not in these messages';
  const a = fmtDate.monthShort(u.first), b = fmtDate.monthShort(u.last);
  return a === b ? a : `${a} – ${b}`;
}

/** The buttons at the end of a row: what can be decided about it. */
function familyActs(u) {
  if (u.removed) return html`<button type="button" class="btn small ghost" data-act="restore">Restore</button>`;
  const name = u.confirmed
    ? html`<button type="button" class="btn small ghost" data-act="rename">Rename</button>`
    : html`<button type="button" class="btn small" data-act="confirm" title="This is someone's name">✓ Name</button>`;
  return html`${name}<button type="button" class="btn small ghost" data-act="remove" title="Not a name: move it to Not names">Not a name</button>`;
}

/** One unit's row: tick box, name, roles, mentions, when, what it groups, actions. */
function familyRow(u) {
  const parts = u.parts.length > 1
    ? html`<div class="family-parts">${u.parts.map((p) => html`<span class="chip">${p.label} ×${fmtNum(p.n)}<button type="button" class="chip-x" data-act="takeout" data-key="${p.key}" title="Not ${u.label}: take it out of this group" aria-label="Take ${p.label} out of ${u.label}">✕</button></span>`)}</div>`
    : '';
  const forms = u.forms.length
    ? html`<div class="family-forms">also ${u.forms.slice(0, 4).map(([w, n]) => `${w} ×${fmtNum(n)}`).join(', ')}${u.forms.length > 4 ? ` and ${u.forms.length - 4} more` : ''}</div>`
    : '';
  const name = Family.editing === u.id
    ? html`<input type="text" class="family-rename" value="${u.label}" aria-label="Name for ${u.label}" spellcheck="false">`
    : html`<span class="family-name">${u.label}</span>`;
  const open = Family.open.has(u.id);
  return html`<li class="family-row${u.confirmed ? ' confirmed' : ''}" data-id="${u.id}" data-search="${[u.label, ...u.words].join(' ').toLowerCase()}">
    <div class="family-line">
      ${u.removed ? '' : html`<input type="checkbox" class="family-pick" aria-label="Select ${u.label}" ${Family.picked.has(u.id) ? 'checked' : ''}>`}
      <button type="button" class="family-toggle" aria-expanded="${open}" aria-label="Messages that mention ${u.label}">${open ? '▾' : '▸'}</button>
      ${name}${u.roles.map((r) => html` <span class="chip">${r}</span>`)}
      <span class="family-meta">${familyMentions(u.n)} · ${familySpan(u)}</span>
      <span class="family-acts">${familyActs(u)}</span>
    </div>
    ${parts}${forms}
    <div class="family-detail"${open ? '' : ' hidden'}>${open ? familyDetail(u) : ''}</div>
  </li>`;
}

/**
 * What an opened row shows: the first two messages that mention them and the latest,
 * and the other spellings counted with them, each of which can be someone else.
 */
function familyDetail(u) {
  const re = nameMentionRe(u.words, u.kind === 'kin');
  const samples = html`<ul class="family-samples">${u.samples.map((i) => {
    const m = Family.msgs[i];
    return html`<li><button type="button" class="person-link family-day" data-t="${m.t}">${fmtDate.day(m.t)}</button>
      <span class="family-who">${momentSender(m)}:</span> <span class="phrase-quote">${phraseSnippet(m.b, re)}</span></li>`;
  })}</ul>`;
  const forms = u.forms.length && !u.removed
    ? html`<p class="family-split"><span class="muted">Counted as ${u.label}:</span> ${u.forms.map(([w, n]) => html`<span class="chip">${w} ×${fmtNum(n)}<button type="button" class="chip-x" data-act="split" data-word="${w}" title="Someone else: list it on its own" aria-label="${w} is someone else">✕</button></span>`)}</p>`
    : '';
  return html`${samples}${forms}`;
}

function familyList(units) {
  return html`<ul class="family-list">${units.map(familyRow)}</ul>`;
}

function familySuggestions(list) {
  if (!list.length) return '';
  const shown = Family.allSuggestions ? list : list.slice(0, FAMILY_SUGGESTIONS);
  const why = { nickname: 'nickname', 'short for': 'short form', spelling: 'spelling', 'mean the same': 'same word' };
  return html`<section class="family-section family-suggest">
    <h3 class="profile-h">Might be the same person</h3>
    <ul class="family-list">${shown.map((s, i) => html`<li class="family-suggestion" data-i="${i}">
      <span><b>${s.a.label}</b> <span class="muted">×${fmtNum(s.a.n)}</span> and <b>${s.b.label}</b> <span class="muted">×${fmtNum(s.b.n)}</span>
        <span class="chip">${why[s.why]}</span></span>
      <span class="family-acts"><button type="button" class="btn small" data-act="accept">Same person</button><button type="button" class="btn small ghost" data-act="dismiss">Different</button></span>
    </li>`)}</ul>
    ${list.length > shown.length ? html`<button type="button" class="btn small ghost" data-act="more">Show ${fmtNum(list.length - shown.length)} more</button>` : ''}
  </section>`;
}

function renderFamilyResults() {
  const r = Family.result;
  const v = Family.view = curateNames(r, Family.msgs, Family.cur, Family.lex);
  Family.units = new Map([...v.people, ...v.review, ...v.removed].map((u) => [u.id, u]));
  for (const id of [...Family.picked]) if (!Family.units.has(id) || Family.units.get(id).removed) Family.picked.delete(id);
  const names = v.review.filter((u) => u.kind === 'name');
  const kin = v.review.filter((u) => u.kind === 'kin');
  const everyday = v.review.filter((u) => u.kind === 'everyday');
  const count = (n, one, many) => `${fmtNum(n)} ${n === 1 ? one : many}`;
  const box = $('#familyResults');
  const scroll = box.scrollTop;
  const openEveryday = box.querySelector('.family-everyday')?.open;
  const openRemoved = box.querySelector('.family-removed')?.open;
  const toCheck = names.length + kin.length + everyday.length;
  box.innerHTML = html`
    <p class="family-summary">Read ${count(r.messages, 'message', 'messages')}: <b>${count(v.people.length, 'person', 'people')}</b> confirmed, <b>${fmtNum(toCheck)}</b> to check.</p>
    <div class="family-tools">
      <input type="search" class="family-filter" id="familyFilter" placeholder="Filter by name" aria-label="Filter by name" spellcheck="false" value="${Family.filter}">
      <form class="family-add" id="familyAdd">
        <input type="text" id="familyAddWord" placeholder="A nickname it missed" aria-label="Add a name or nickname" spellcheck="false">
        <button type="submit" class="btn small">Add</button>
      </form>
    </div>
    <p class="family-note" id="familyNote" role="status">${Family.note}</p>
    <div class="family-bulk" id="familyBulk"></div>
    ${familySuggestions(v.suggestions)}
    <section class="family-section" ${v.people.length ? '' : 'hidden'}>
      <h3 class="profile-h">People (${fmtNum(v.people.length)})</h3>
      ${familyList(v.people)}
    </section>
    <section class="family-section" ${names.length ? '' : 'hidden'}>
      <h3 class="profile-h">Names to check (${fmtNum(names.length)})</h3>
      ${familyList(names)}
    </section>
    <section class="family-section" ${kin.length ? '' : 'hidden'}>
      <h3 class="profile-h">Family and friend words to check (${fmtNum(kin.length)})</h3>
      ${familyList(kin)}
    </section>
    <details class="family-section family-everyday" ${everyday.length ? '' : 'hidden'} ${openEveryday ? 'open' : ''}>
      <summary><h3 class="profile-h">Names that are also everyday words (${fmtNum(everyday.length)})</h3></summary>
      <p class="sub">Like will or hope: most uses are probably the word, so these are kept apart. Open one to see how it's used.</p>
      ${familyList(everyday)}
    </details>
    <details class="family-section family-removed" ${v.removed.length ? '' : 'hidden'} ${openRemoved ? 'open' : ''}>
      <summary><h3 class="profile-h">Not names (${fmtNum(v.removed.length)})</h3></summary>
      ${familyList(v.removed)}
    </details>
    ${Family.units.size ? '' : html`<p class="muted">No names or family words in these messages.</p>`}`;
  renderFamilyBulk();
  filterFamily(Family.filter);
  box.scrollTop = scroll;
  show('#familyStatus', false);
  show('#familyResults', true);
  $('#familyRescan').disabled = false;
  const rename = box.querySelector('.family-rename');
  if (rename) {
    rename.focus();
    rename.select();
  }
}

/** The bar for what's ticked: group them, or say they are or aren't names. */
function renderFamilyBulk() {
  const units = [...Family.picked].map((id) => Family.units.get(id)).filter(Boolean);
  const bar = $('#familyBulk');
  bar.hidden = !units.length;
  bar.innerHTML = units.length ? html`<span>${fmtNum(units.length)} selected</span>
    <button type="button" class="btn small primary" data-act="group" ${units.length < 2 ? 'disabled' : ''}>Group as one person</button>
    ${units.some((u) => !u.confirmed) ? html`<button type="button" class="btn small" data-act="confirm-all">They're names</button>` : ''}
    <button type="button" class="btn small ghost" data-act="remove-all">Not names</button>
    <button type="button" class="btn small ghost" data-act="clear">Clear</button>` : '';
}

/** Show only the rows whose name or spellings contain the filter text. */
function filterFamily(text) {
  Family.filter = text;
  const q = text.trim().toLowerCase();
  for (const li of $$('#familyResults .family-row')) li.hidden = !!q && !li.dataset.search.includes(q);
}

/** Change the curation with `fn(cur)`, save it, and draw the list again. */
function curateFamily(fn, note = '') {
  fn(Family.cur);
  Prefs.saveFamilyNames(Family.contact, Family.cur);
  Family.picked.clear();
  Family.editing = null;
  Family.note = note;
  renderFamilyResults();
}

function addFamilyWord(text) {
  const w = nameWordOf(text);
  if (!w) {
    Family.note = 'Type one word, like a nickname.';
  } else if (!Family.result.words.has(w)) {
    Family.note = `"${text.trim()}" isn't in these messages.`;
  } else {
    const was = Family.units.get(w);
    return curateFamily((cur) => Curate.add(cur, w), was && was.confirmed ? `${nameLabel(w)} was already on the list.` : `Added ${nameLabel(w)}.`);
  }
  $('#familyNote').textContent = Family.note;
}

function finishRename(input, save) {
  const u = Family.units.get(Family.editing);
  if (!u) return;
  if (!save) {
    Family.editing = null;
    renderFamilyResults();
    return;
  }
  // An empty name goes back to the most mentioned way they were written.
  curateFamily((cur) => Curate.rename(cur, u.keys, input.value === u.parts[0].label ? '' : input.value));
}

/** A click on one of the list's buttons. */
function familyAction(btn) {
  const act = btn.dataset.act;
  const row = btn.closest('.family-row');
  const u = row && Family.units.get(row.dataset.id);
  const picked = () => [...Family.picked].map((id) => Family.units.get(id)).filter(Boolean);
  const sugg = btn.closest('.family-suggestion');
  const s = sugg && Family.view.suggestions[+sugg.dataset.i];
  switch (act) {
    case 'confirm': return curateFamily((cur) => Curate.confirm(cur, u.keys));
    case 'remove': return curateFamily((cur) => Curate.remove(cur, u.keys));
    case 'restore': return curateFamily((cur) => Curate.restore(cur, u.keys));
    case 'takeout': return curateFamily((cur) => Curate.takeOut(cur, btn.dataset.key));
    case 'split': return curateFamily((cur) => Curate.split(cur, btn.dataset.word));
    case 'rename':
      Family.editing = u.id;
      return renderFamilyResults();
    case 'accept': return curateFamily((cur) => Curate.group(cur, [...s.a.keys, ...s.b.keys]));
    case 'dismiss': return curateFamily((cur) => Curate.dismiss(cur, s.keys[0], s.keys[1]));
    case 'more':
      Family.allSuggestions = true;
      return renderFamilyResults();
    case 'group': return curateFamily((cur) => Curate.group(cur, picked().flatMap((x) => x.keys)));
    case 'confirm-all': return curateFamily((cur) => Curate.confirm(cur, picked().filter((x) => !x.confirmed).flatMap((x) => x.keys)));
    case 'remove-all': return curateFamily((cur) => Curate.remove(cur, picked().flatMap((x) => x.keys)));
    case 'clear':
      Family.picked.clear();
      for (const box of $$('#familyResults .family-pick')) box.checked = false;
      return renderFamilyBulk();
  }
}

/** Show or hide the messages that mention a row's person. */
function toggleFamilyRow(row) {
  const u = Family.units.get(row.dataset.id);
  const open = !Family.open.has(u.id);
  if (open) Family.open.add(u.id);
  else Family.open.delete(u.id);
  const detail = row.querySelector('.family-detail');
  detail.innerHTML = open ? familyDetail(u) : '';
  detail.hidden = !open;
  const toggle = row.querySelector('.family-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? '▾' : '▸';
}

function openFamilyDialog() {
  const contact = View.filter.contact;
  if (contact === 'all') return;
  const msgs = Select.range();
  if (!msgs.length) return;
  if (Family.contact !== contact) {
    Object.assign(Family, { picked: new Set(), open: new Set(), filter: '', allSuggestions: false });
  }
  Family.contact = contact;
  Family.cur = Prefs.familyNames(contact);
  Family.editing = null;
  Family.note = '';
  const range = `${fmtDate.day(msgs[0].t)} – ${fmtDate.day(msgs[msgs.length - 1].t)}`;
  $('#familyWho').textContent = `People mentioned in ${plainName(contact)}, ${range}. Every word is looked up in a list of about 50,000 given names, the names in your conversations, and family words like mom or grandpa. Confirm the names, group the ways one person is called, and set aside words that aren't names. It all happens on this device.`;
  const dlg = $('#familyDlg');
  if (!dlg.open) dlg.showModal();
  if (Family.msgs === msgs && Family.result) return renderFamilyResults();
  show('#familyStatus', true);
  show('#familyResults', false);
  renderFamilyStatus();
  ensureFamilySearch(msgs);
}

// The dialog opens from the Family tab (js/panels/family.js), which shows what's decided here.
Panels.register({
  id: 'family-dialog',
  topics: [],
  render() {},
  init() {
    const dlg = $('#familyDlg');
    $('#familyRescan').addEventListener('click', () => Family.msgs && startFamilySearch(Family.msgs));
    $('#familyDone').addEventListener('click', () => {
      dlg.close();
      Tabs.select('sec-family');
    });
    dlg.querySelector('.profile-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // the backdrop
    dlg.addEventListener('close', () => Panels.invalidate(['family'])); // the tab lists who's confirmed
    const results = $('#familyResults');
    results.addEventListener('input', (e) => { if (e.target.id === 'familyFilter') filterFamily(e.target.value); });
    results.addEventListener('change', (e) => {
      if (!e.target.classList.contains('family-pick')) return;
      const id = e.target.closest('.family-row').dataset.id;
      if (e.target.checked) Family.picked.add(id);
      else Family.picked.delete(id);
      renderFamilyBulk();
    });
    results.addEventListener('submit', (e) => {
      if (e.target.id !== 'familyAdd') return;
      e.preventDefault();
      addFamilyWord($('#familyAddWord').value);
    });
    results.addEventListener('keydown', (e) => {
      if (!e.target.classList.contains('family-rename')) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        finishRename(e.target, true);
      } else if (e.key === 'Escape') {
        e.preventDefault(); // keep the dialog open
        e.stopPropagation();
        finishRename(e.target, false);
      }
    });
    results.addEventListener('focusout', (e) => {
      if (e.target.classList.contains('family-rename') && Family.editing) finishRename(e.target, true);
    });
    results.addEventListener('click', (e) => {
      const day = e.target.closest('.family-day');
      if (day) {
        const d = new Date(+day.dataset.t);
        dlg.close();
        readDay(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime());
        return;
      }
      const toggle = e.target.closest('.family-toggle');
      if (toggle) return toggleFamilyRow(toggle.closest('.family-row'));
      const btn = e.target.closest('button[data-act]');
      if (btn) familyAction(btn);
    });
  },
});
