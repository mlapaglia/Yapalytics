/*
 * The Family tab: the people confirmed in the family tree (js/ui/family-dialog.js) for
 * the picked conversation, each with a summary LM Studio writes from the messages around
 * their mentions (js/family-summary.js). Summaries run one at a time, in the order asked
 * for, and are saved in this browser (Prefs.familySummaries). The LM Studio server and
 * model are the AI analysis tab's.
 */

const FamilyTab = {
  queue: [], // jobs waiting, the running one first: { contact, id, label, msgs, person, others, people, speakerOf, status, share, abort }
  notes: new Map(), // a part's notes by what was read, so a stopped summary picks up where it stopped (this session only)
  errors: new Map(), // "contact|id" -> what went wrong last time
  lastContact: null,
  asked: null, // the LM Studio server last asked for its models from this tab
  mode: 'people', // 'people' (cards) or 'tree'
  logs: new Map(), // "contact|id" -> the last summary run's debug log (familyLog), this tab's memory only
  debugKey: null, // the log the debug dialog shows
};

const familyJobKey = (contact, id) => `${contact}|${id}`;

/** The others in conversation `contact`, by name: the person, or a group's members but you. */
function familyChatNames(contact) {
  const c = Data.contacts.get(contact);
  if (!c || !c.group) return [plainName(contact)];
  const own = new Set((AiAnalysis.conversation() || {}).ownNames || []);
  return [...new Set((c.members || []).map(([n]) => n).filter((n) => isRealName(n) && !own.has(n)))];
}

function familyJob(contact, id) {
  return FamilyTab.queue.find((j) => j.contact === contact && j.id === id) || null;
}

/** "Mar 2 – Nov 12, 2024" for a summary's days. */
const familyDays = (first, last) => fmtDayRange(first, last);

/** A saved summary, drawn. */
function familySummaryHtml(s, u, chartId) {
  const p = s.profile;
  const day = (iso) => fmtDate.day(`${iso}T12:00:00`);
  const stale = [...s.keys].sort().join(' ') !== [...u.keys].sort().join(' ');
  return html`<div class="family-sum">
    ${p.relationship ? html`<p class="family-rel">${p.relationship}</p>` : ''}
    <p>${p.summary}</p>
    ${familyTimelineOf(s).length ? html`<div class="family-tl-head"><b>Timeline</b> <span class="muted">${fmtNum(familyTimelineOf(s).length)} dated facts. Point at a dot to read them, click it to see that day's messages. Drag the slider (or ⌘/Ctrl-scroll) to zoom from years down to days.</span></div><div class="chart family-tl" id="${chartId}"></div>` : ''}
    ${p.details.length ? html`<ol class="ai-moments family-details">${p.details.map((d) => html`<li><button type="button" class="ai-date" data-day="${d.date}" title="Read that day">${day(d.date)}</button><span>${d.detail}</span></li>`)}</ol>` : ''}
    ${p.relations && p.relations.length ? html`<p class="family-conn"><span class="muted">Related to</span> ${p.relations.map((r) => html`<span class="chip" title="${[r.date, r.evidence].filter(Boolean).join(': ')}">${r.relation} of <b>${r.to}</b></span>`)}</p>` : ''}
    ${p.connections && p.connections.length ? html`<p class="family-conn"><span class="muted">Connected to</span> ${p.connections.map((c) => html`<span class="chip"><b>${c.person}</b> ${c.relation}</span>`)}</p>` : ''}
    ${p.unsure ? html`<p class="family-unsure"><span class="muted">Not sure:</span> ${p.unsure}</p>` : ''}
    <p class="mood-note">By LM Studio (${s.model}) on ${fmtDate.day(s.at)}, from ${fmtNum(s.mentions)} mention${s.mentions === 1 ? '' : 's'} in ${fmtNum(s.conversations)} conversation${s.conversations === 1 ? '' : 's'} (${familyDays(s.first, s.last)}).${p.dropped ? ` ${p.dropped} detail${p.dropped === 1 ? '' : 's'} with dates outside them left out.` : ''} AI can get things wrong: check the messages.${stale ? ' The names grouped under this person changed since: summarize again to include them.' : ''}</p>
  </div>`;
}

/** Noon on day "YYYY-MM-DD", local time. */
function familyDayTs(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
}

/** Show day "YYYY-MM-DD" in the message list. */
function familyReadDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  readDay(new Date(y, m - 1, d).getTime());
}

/**
 * The timeline chart: one dot per day a fact is dated, on a time axis that zooms from
 * years to days, in two rows (the summary's details, and every part's notes). A dot
 * grows with the facts on its day; its tooltip lists them.
 */
function familyTimelineOption(ui, timeline) {
  const rows = ['From the notes', 'In the summary'];
  const days = familyTimelineDays(timeline);
  const opt = baseOption(ui, { boxZoom: true });
  delete opt.legend;
  opt.grid = { left: 12, right: 18, top: 28, bottom: 44, containLabel: true };
  const first = familyDayTs(days[0].date), last = familyDayTs(days[days.length - 1].date);
  const pad = Math.max(7 * DAY_MS, (last - first) * 0.03);
  opt.xAxis = {
    type: 'time',
    min: first - pad,
    max: last + pad,
    axisLine: { lineStyle: { color: ui.axis } },
    axisTick: { show: false },
    axisLabel: { color: ui.muted, fontSize: 11, hideOverlap: true },
    splitLine: { show: true, lineStyle: { color: ui.grid } },
  };
  opt.yAxis = catAxis(ui, rows, { axisLine: { show: false }, splitLine: { show: false } });
  const series = (from, row, color) => ({
    name: rows[row],
    type: 'scatter',
    data: days.filter((d) => d.from === from).map((d) => ({ value: [familyDayTs(d.date), row], date: d.date, facts: d.facts })),
    symbolSize: (v, p) => 9 + 4 * Math.sqrt(p.data.facts.length - 1),
    itemStyle: { color, opacity: 0.85, borderColor: ui.surface, borderWidth: 1 },
    emphasis: { scale: 1.4 },
    cursor: 'pointer',
  });
  opt.series = [series('notes', 0, ui.series[1]), series('summary', 1, ui.series[0])];
  opt.tooltip = {
    ...tooltipBase(ui, 'item'),
    extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,.12); border-radius: 8px; max-width: 360px; white-space: normal;',
    formatter: (p) => String(html`<b>${fmtDate.weekday(familyDayTs(p.data.date))}</b> <span style="color:${ui.muted}">${p.seriesName.toLowerCase()}</span>
      <ul style="margin:4px 0 0;padding-left:16px">${p.data.facts.map((f) => html`<li>${f}</li>`)}</ul>`),
  };
  opt.dataZoom = [sliderZoom(ui, { xAxisIndex: 0 }), insideZoom({ xAxisIndex: 0 })];
  return opt;
}

/** One person's card: who, how often, the summary or its progress, and the button. */
function familyCard(u, contact, saved, i) {
  const s = saved[u.id];
  const job = familyJob(contact, u.id);
  const running = job && FamilyTab.queue[0] === job;
  const error = FamilyTab.errors.get(familyJobKey(contact, u.id));
  const also = u.words.filter((w) => w !== u.label.toLowerCase());
  const main = running
    ? html`<button type="button" class="btn small ghost" data-fam="stop">Stop</button>`
    : job
      ? html`<button type="button" class="btn small ghost" data-fam="stop">Cancel</button>`
      : html`<button type="button" class="btn small${s ? ' ghost' : ' primary'}" data-fam="summarize">${s ? 'Summarize again' : 'Summarize'}</button>`;
  const debug = FamilyTab.logs.has(familyJobKey(contact, u.id))
    ? html`<button type="button" class="btn small ghost" data-fam="debug" title="What was sent to LM Studio and what came back">Debug</button>`
    : '';
  const button = html`<span class="family-person-acts">${debug}${main}</span>`;
  return html`<article class="family-person" data-id="${u.id}">
    <header>
      <div class="family-person-head">
        <h3>${u.label}</h3>${u.roles.map((r) => html` <span class="chip">${r}</span>`)}
        <span class="family-meta">${fmtNum(u.n)} mention${u.n === 1 ? '' : 's'} · ${u.n ? (fmtDate.monthShort(u.first) === fmtDate.monthShort(u.last) ? fmtDate.monthShort(u.first) : `${fmtDate.monthShort(u.first)} – ${fmtDate.monthShort(u.last)}`) : 'not in these messages'}</span>
      </div>
      ${button}
    </header>
    ${also.length ? html`<p class="family-also">Also called ${also.join(', ')}</p>` : ''}
    <div class="family-progress"${job ? '' : ' hidden'} role="status">
      <p class="family-progress-text">${job ? (running ? job.status || 'Starting…' : 'Waiting for the summaries before it…') : ''}</p>
      <div class="meter" aria-hidden="true"><i style="width: ${Math.round(((running && job.share) || 0) * 100)}%"></i></div>
    </div>
    ${error ? html`<p class="ai-error">${error}</p>` : ''}
    ${s ? familySummaryHtml(s, u, `familyTl-${i}`) : ''}
  </article>`;
}

/** The note under the cards: where summaries go, and the button to forget them. */
function familyFootHtml(contact, saved) {
  const st = AiAnalysis.settings;
  const model = st.lmstudioModel.trim();
  const context = AiAnalysis.lmstudioContext();
  const small = context && context < 16000
    ? html` <span class="ai-error">The model is loaded with a ${fmtNum(context)}-token context, so each part is small and a summary takes many steps. Load it with a longer context in LM Studio.</span>`
    : '';
  return html`<p class="mood-note">Summaries use LM Studio at ${st.lmstudioUrl}${model ? html` with ${model}` : ''}, set up on the <button type="button" class="person-link" data-fam="settings">AI analysis</button> tab. Only the ${FAMILY_WINDOW} messages before and after each mention go to it, and only when you click Summarize. Summaries are saved in this browser.${small}</p>
    ${Object.keys(saved).length ? html`<button type="button" class="btn small ghost" data-fam="forget">Forget these summaries</button>` : ''}`;
}

FamilyTab.render = function render(ctx) {
  const note = $('#familyTabNote');
  const people = $('#familyPeople');
  const foot = $('#familyTabFoot');
  $('#familyBtn').disabled = ctx.all || ctx.none;
  const hideTree = () => {
    $('#familyTreeView').hidden = true;
    people.hidden = false;
  };
  if (ctx.all || ctx.none) {
    note.textContent = ctx.all ? 'Pick a conversation above to see the people it mentions.' : 'No messages in this date range.';
    people.innerHTML = '';
    foot.innerHTML = '';
    hideTree();
    return;
  }
  const contact = View.filter.contact;
  const msgs = ctx.msgs();
  ensureFamilySearch(msgs);
  if (Family.msgs !== msgs || !Family.result) {
    note.innerHTML = Family.error ? html`<span class="ai-error">${Family.error}</span>` : html`<span id="familyScanNote">Finding names…</span>`;
    people.innerHTML = '';
    foot.innerHTML = '';
    hideTree();
    return;
  }
  const view = curateNames(Family.result, msgs, Prefs.familyNames(contact), Family.lex);
  const saved = Prefs.familySummaries(contact);
  const toCheck = view.review.length;
  if (!view.people.length) {
    note.textContent = `No one confirmed yet. Open the family tree to confirm the names it found (${fmtNum(toCheck)} to check) and group the ways each person is called.`;
    people.innerHTML = '';
    foot.innerHTML = '';
    hideTree();
    return;
  }
  note.textContent = `${fmtNum(view.people.length)} ${view.people.length === 1 ? 'person' : 'people'} confirmed${toCheck ? `, ${fmtNum(toCheck)} more names and words to check in the family tree` : ''}.`;
  // The cards are drawn again from scratch: their timeline charts go with them.
  for (const [id, chart] of Charts.instances) {
    if (!id.startsWith('familyTl-')) continue;
    chart.dispose();
    Charts.instances.delete(id);
  }
  FamilyTab.view = view;
  FamilyTab.lastContact = contact;
  const tree = FamilyTab.mode === 'tree';
  $$('#familyViewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === FamilyTab.mode));
  people.hidden = tree;
  $('#familyTreeView').hidden = !tree;
  if (tree) {
    people.innerHTML = '';
    FamilyTreeView.render(ctx, { contact, view, saved });
  } else people.innerHTML = html`${view.people.map((u, i) => familyCard(u, contact, saved, i))}`;
  if (!tree) view.people.forEach((u, i) => {
    const s = saved[u.id];
    if (s && familyTimelineOf(s).length) {
      Charts.set(`familyTl-${i}`, familyTimelineOption(ctx.ui, familyTimelineOf(s)), {
        on: { click: (p) => p.data && p.data.date && familyReadDay(p.data.date) },
      });
    }
  });
  foot.innerHTML = familyFootHtml(contact, saved);
  // Learn the loaded context for the note, once LM Studio is set up (no message text
  // goes with it). Without a model picked, nothing is asked of it until Summarize.
  const st = AiAnalysis.settings;
  if (st.lmstudioModel.trim() && !AiAnalysis.lmModels && FamilyTab.asked !== st.lmstudioUrl) {
    FamilyTab.asked = st.lmstudioUrl;
    AiAnalysis.connectLmStudio({ quiet: true }).then(() => { if (AiAnalysis.lmModels) Panels.invalidate(['family']); });
  }
};

/** Redraw the running job's progress line in place (the card may not be on screen). */
function familyProgress(job) {
  if (View.filter.contact !== job.contact) return;
  const card = document.querySelector(`#familyPeople .family-person[data-id="${CSS.escape(job.id)}"]`);
  if (!card) return;
  card.querySelector('.family-progress-text').textContent = job.status;
  card.querySelector('.family-progress .meter i').style.width = `${Math.round(job.share * 100)}%`;
}

/** Run a generator to the end without holding the page: 20 ms at a time. */
async function familyRunSliced(steps, signal) {
  for (;;) {
    const t0 = performance.now();
    let r;
    do r = steps.next();
    while (!r.done && performance.now() - t0 < 20);
    if (r.done) return r.value;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal.aborted) return null;
  }
}

/** Queue a summary of person `u` in the picked conversation. */
function queueFamilySummary(u) {
  const contact = View.filter.contact;
  if (familyJob(contact, u.id)) return;
  const conv = AiAnalysis.conversation();
  FamilyTab.errors.delete(familyJobKey(contact, u.id));
  FamilyTab.queue.push({
    contact,
    id: u.id,
    label: u.label,
    keys: u.keys,
    msgs: Select.range(),
    person: { label: u.label, words: [...new Set(u.words)], roles: u.roles },
    others: plainName(contact),
    people: FamilyTab.view.people.filter((p) => p.id !== u.id).map((p) => p.label),
    speakerOf: conv.speakerOf,
    // Who the summary's relations can be about, as the tree saw them when it was asked for.
    nodes: treeNodes({ people: FamilyTab.view.people, chat: familyChatNames(contact), tree: Prefs.familyTree(contact) }),
    status: '',
    share: 0,
    abort: new AbortController(),
  });
  const job = FamilyTab.queue[FamilyTab.queue.length - 1];
  job.log = { label: u.label, contact, id: u.id, started: null, finished: null, outcome: 'waiting', error: null, setup: null, calls: [] };
  FamilyTab.logs.set(familyJobKey(contact, u.id), job.log);
  Panels.invalidate(['family']);
  if (FamilyTab.queue.length === 1) runFamilyQueue();
}

async function runFamilyQueue() {
  while (FamilyTab.queue.length) {
    const job = FamilyTab.queue[0];
    job.log.started = Date.now();
    job.log.outcome = 'running';
    try {
      await summarizeFamilyPerson(job);
      job.log.outcome = job.abort.signal.aborted ? 'stopped' : 'done';
    } catch (err) {
      job.log.outcome = job.abort.signal.aborted ? 'stopped' : 'failed';
      if (!job.abort.signal.aborted) {
        if (!(err instanceof AiError)) console.warn('Family summary failed:', err);
        const msg = err instanceof AiError ? err.message : `Something went wrong: ${(err && err.message) || err}`;
        job.log.error = msg;
        FamilyTab.errors.set(familyJobKey(job.contact, job.id), msg);
      }
    }
    job.log.finished = Date.now();
    refreshFamilyDebug(job.log);
    if (FamilyTab.queue[0] === job) FamilyTab.queue.shift();
    Panels.invalidate(['family']);
  }
}

/** Stop (or take out of the queue) the summary of person `id` in the picked conversation. */
function stopFamilySummary(id, contact = View.filter.contact) {
  const job = familyJob(contact, id);
  if (!job) return;
  job.abort.abort();
  if (FamilyTab.queue[0] !== job) {
    FamilyTab.queue.splice(FamilyTab.queue.indexOf(job), 1);
    job.log.outcome = 'cancelled';
    job.log.finished = Date.now();
  }
  Panels.invalidate(['family']);
}

/**
 * The tree's people for `job`'s conversation as they are now: the confirmed people (the
 * tab's latest, or those the job started with), less any whose names were taken out of
 * the curation since.
 */
function familyNodesNow(job, tree) {
  const cur = Prefs.familyNames(job.contact);
  const removed = new Set(cur.removed);
  const kept = new Set(cur.people.flatMap((p) => p.keys).filter((k) => !removed.has(k)));
  const from = FamilyTab.lastContact === job.contact && FamilyTab.view
    ? FamilyTab.view.people
    : job.nodes.filter((n) => n.kind === 'person').map((n) => n.unit);
  const people = from.filter((u) => u.keys.some((k) => kept.has(k)));
  return treeNodes({ people, chat: familyChatNames(job.contact), tree });
}

/**
 * One summary: the messages around each mention, read part by part into notes, the
 * notes combined (in rounds if they don't fit one request) into the profile, saved.
 */
async function summarizeFamilyPerson(job) {
  const signal = job.abort.signal;
  const set = (status, share = job.share) => {
    job.status = status;
    job.share = share;
    familyProgress(job);
  };
  set('Connecting to LM Studio…', 0);
  AiAnalysis.readSettings();
  await AiAnalysis.connectLmStudio({ quiet: true }); // the loaded context, and a model if none is set
  if (!AiAnalysis.lmModels) await AiAnalysis.fetchLmModels(); // never reached: this throws what's wrong
  if (signal.aborted) return;
  const settings = { ...AiAnalysis.settings };
  if (!settings.lmstudioModel.trim()) throw new AiError('Pick an LM Studio model on the AI analysis tab first (start LM Studio\'s server, then click Connect there).');
  const context = AiAnalysis.lmstudioContext() || LMSTUDIO_DEFAULT_CONTEXT;
  const ratio = AiAnalysis.lmstudioRatio();

  set('Finding the messages that mention them…');
  const mentions = await familyRunSliced(familyMentionsSteps(job.msgs, job.person.words), signal);
  if (signal.aborted) return;
  const ranges = familyWindows(job.msgs, mentions, { gap: View.convoGap });
  const partChars = familyPartChars(context, ratio, FAMILY_NOTES_TOKENS);
  const parts = familyParts(job.msgs, ranges, { maxChars: partChars, speakerOf: job.speakerOf });
  const log = job.log;
  log.setup = {
    server: settings.lmstudioUrl,
    model: settings.lmstudioModel,
    context,
    contextKnown: !!AiAnalysis.lmstudioContext(),
    reasoningOff: !!(AiAnalysis.lmModel(settings.lmstudioModel) || {}).thinks,
    charsPerToken: ratio,
    partChars,
    combineChars: familyPartChars(context, ratio, FAMILY_PROFILE_TOKENS),
    gapMs: View.convoGap,
    window: FAMILY_WINDOW,
    person: job.person,
    others: job.others,
    people: job.people,
    messages: job.msgs.length,
    mentions: mentions.length,
    windows: ranges.length,
    windowMessages: ranges.reduce((n, [a, b]) => n + b - a + 1, 0),
    conversations: familyConversationCount(job.msgs, ranges, View.convoGap),
    parts: parts.map((p) => ({ first: p.first, last: p.last, chars: p.text.length })),
  };
  refreshFamilyDebug(log);
  if (!parts.length) throw new AiError('No messages with text mention them in this date range.');
  const ctx = { person: job.person, others: job.others, people: job.people };
  /** One request, logged: what went, what came back, how long it took, what was made of it. */
  const ask = async (label, system, user, schema, maxTokens, parse) => {
    const call = { label, at: Date.now(), ms: null, request: null, response: null, text: null, parsed: null, error: null };
    log.calls.push(call);
    refreshFamilyDebug(log);
    const t0 = performance.now();
    try {
      const raw = await AiRunners.lmstudio({
        system, user, schema, settings, onStatus() {}, signal, maxTokens,
        trace: (e) => Object.assign(call, e),
      });
      call.ms = Math.round(performance.now() - t0);
      call.text = raw;
      if (signal.aborted) {
        call.error = 'Stopped';
        return null;
      }
      call.parsed = parse(raw);
      return call.parsed;
    } catch (err) {
      if (call.ms == null) call.ms = Math.round(performance.now() - t0);
      call.error = signal.aborted ? 'Stopped' : (err && err.message) || String(err);
      throw err;
    } finally {
      refreshFamilyDebug(log);
    }
  };

  // Each part's notes.
  const system = familyNotesSystem(ctx);
  let notes = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    set(`Reading part ${fmtNum(i + 1)} of ${fmtNum(parts.length)} (${familyDays(part.first, part.last)})…`, (0.85 * i) / parts.length);
    const key = `${job.contact}|${job.person.words.join(',')}|${settings.lmstudioModel}|${part.first}|${part.last}|${part.text.length}|${hashKey(part.text)}`;
    const label = `Part ${fmtNum(i + 1)} of ${fmtNum(parts.length)} (${part.first} to ${part.last})`;
    let n = FamilyTab.notes.get(key);
    if (n) {
      log.calls.push({ label, cached: true, at: Date.now(), parsed: n });
      refreshFamilyDebug(log);
    } else {
      n = await ask(label, system, familyPartPrompt(part), FAMILY_NOTES_SCHEMA, FAMILY_NOTES_TOKENS, (raw) => parseFamilyNotes(raw, part));
      if (signal.aborted) return;
      FamilyTab.notes.set(key, n);
    }
    notes.push(n);
  }

  const partNotes = notes; // every part's checked facts go on the timeline

  // Combined in rounds until they fit one request, then into the profile.
  const maxChars = familyPartChars(context, ratio, FAMILY_PROFILE_TOKENS);
  const joined = (list) => list.map(familyNotesText).join('\n\n');
  for (let round = 1; joined(notes).length > maxChars; round++) {
    const groups = familyNoteGroups(notes, maxChars);
    if (groups.length >= notes.length) break; // each note fills a request: the profile reads what fits
    const next = [];
    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      set(`Combining notes, round ${round}: ${fmtNum(g + 1)} of ${fmtNum(groups.length)}…`, 0.85 + 0.1 * (g / groups.length));
      if (group.length === 1) {
        next.push(group[0]);
        continue;
      }
      const range = { first: group[0].first, last: group[group.length - 1].last };
      const n = await ask(`Combine, round ${round}: ${g + 1} of ${groups.length} (${group.length} notes)`, familyCombineSystem(ctx, false), joined(group), FAMILY_NOTES_SCHEMA, FAMILY_NOTES_TOKENS, (raw) => parseFamilyNotes(raw, range));
      if (signal.aborted) return;
      next.push(n);
    }
    notes = next;
  }
  set('Writing the summary…', 0.95);
  const range = { first: parts[0].first, last: parts[parts.length - 1].last };
  const all = joined(notes);
  if (all.length > maxChars) log.cut = { from: all.length, to: maxChars }; // the notes didn't shrink enough: the profile reads what fits
  const profile = await ask(`Summary (from ${notes.length} notes)`, familyCombineSystem(ctx, true), all.slice(0, maxChars), FAMILY_PROFILE_SCHEMA, FAMILY_PROFILE_TOKENS, (raw) => parseFamilyProfile(raw, range));
  if (signal.aborted) return;
  // The relations it found are suggestions in the tree, for the person to approve or
  // deny, about the people in it now: not someone taken out while this ran.
  const tree = Prefs.familyTree(job.contact);
  const nodes = familyNodesNow(job, tree);
  const me = `p:${job.id}`;
  treeMigrate(tree, nodes);
  if (nodes.some((n) => n.id === me)) treeMergeSuggestions(tree, me, treeSuggestionsFrom(profile, me, nodes));
  Prefs.saveFamilyTree(job.contact, tree);
  Prefs.saveFamilySummary(job.contact, job.id, {
    keys: job.keys,
    label: job.label,
    at: Date.now(),
    model: settings.lmstudioModel,
    mentions: mentions.length,
    conversations: familyConversationCount(job.msgs, ranges, View.convoGap),
    parts: parts.length,
    ...range,
    profile,
    timeline: familyTimeline(partNotes, profile),
  });
}

// ------------------------------------------------------------------ debug log

const familySecs = (ms) => (ms == null ? '' : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);
const FAMILY_OUTCOMES = { waiting: 'Waiting', running: 'Running', done: 'Done', stopped: 'Stopped', cancelled: 'Cancelled', failed: 'Failed' };

/** One call's line: what it was, how long, how big, how it ended. */
function familyCallHead(c, i) {
  if (c.cached) return html`<b>#${i + 1} ${c.label}</b> <span class="muted">· read earlier this session, not sent again</span>`;
  const body = c.request && c.request.body;
  const sent = body ? body.messages.reduce((n, m) => n + m.content.length, 0) : 0;
  const data = c.response && c.response.data;
  const usage = (data && data.usage) || {};
  const finish = data && data.choices && data.choices[0] && data.choices[0].finish_reason;
  const bits = [
    c.ms != null ? familySecs(c.ms) : 'waiting for LM Studio…',
    sent && `sent ${fmtNum(sent)} characters`,
    usage.prompt_tokens != null && `prompt ${fmtNum(usage.prompt_tokens)} tokens`,
    usage.completion_tokens != null && `reply ${fmtNum(usage.completion_tokens)} tokens`,
    finish && `finish: ${finish}`,
    c.response && c.response.status && c.response.status !== 200 && `HTTP ${c.response.status}`,
  ].filter(Boolean);
  return html`<b>#${i + 1} ${c.label}</b> <span class="muted">· ${bits.join(' · ')}</span>${c.error ? html` <span class="ai-error">${c.error}</span>` : ''}`;
}

const familyPre = (title, text, open = false) => html`<details class="family-debug-text"${open ? ' open' : ''}><summary>${title} <span class="muted">(${fmtNum(String(text).length)} characters)</span></summary><pre>${text}</pre></details>`;

/** Everything about one call: the request, the answer, and what the app made of it. */
function familyCallDetail(c) {
  const parsed = c.parsed ? familyPre('Checked result: what the app kept', JSON.stringify(c.parsed, null, 2), true) : '';
  if (c.cached) return parsed;
  const out = [];
  const body = c.request && c.request.body;
  if (body) {
    const opts = [`POST ${c.request.url}`, `model ${body.model}`, `max_tokens ${body.max_tokens}`, `temperature ${body.temperature}`,
      body.reasoning_effort ? `reasoning_effort ${body.reasoning_effort}` : 'reasoning left on', `schema ${Object.keys(body.response_format.json_schema.schema.properties).join(', ')}`];
    out.push(html`<h4>Sent</h4><p class="family-debug-meta">${opts.join(' · ')}</p>`,
      familyPre('System prompt', body.messages[0].content),
      familyPre('User message', body.messages[1].content));
  }
  out.push(html`<h4>Received</h4>`);
  const r = c.response;
  if (!r) out.push(html`<p class="muted">Nothing yet.</p>`);
  else if (r.failed) out.push(html`<p class="ai-error">The request didn't go through: ${r.failed}</p>`);
  else if (r.text != null) out.push(html`<p class="family-debug-meta">HTTP ${r.status}</p>`, familyPre('Answer', r.text, true));
  else {
    const choice = (r.data.choices && r.data.choices[0]) || {};
    const msg = choice.message || {};
    out.push(html`<p class="family-debug-meta">HTTP ${r.status} · finish_reason ${choice.finish_reason || '–'}${r.data.usage ? ` · usage ${JSON.stringify(r.data.usage)}` : ''}</p>`);
    out.push(familyPre('content', msg.content || '', true));
    if (msg.reasoning_content) out.push(familyPre('reasoning_content', msg.reasoning_content));
    out.push(familyPre('Whole response', JSON.stringify(r.data, null, 2)));
  }
  if (c.error) out.push(html`<p class="ai-error">${c.error}</p>`);
  out.push(parsed);
  return html`${out}`;
}

function familyDebugHtml(log) {
  const st = log.setup;
  const run = html`<p class="family-debug-run"><b>${FAMILY_OUTCOMES[log.outcome]}</b>${log.started ? ` · started ${fmtDate.time(log.started)} · ${familySecs((log.finished || Date.now()) - log.started)}${log.finished ? '' : ' so far'}` : ''} · ${fmtNum(log.calls.filter((c) => !c.cached).length)} requests${log.error ? html` · <span class="ai-error">${log.error}</span>` : ''}</p>`;
  const rows = st ? [
    ['Server', st.server],
    ['Model', `${st.model}${st.reasoningOff ? ' (reasoning turned off)' : ''}`],
    ['Context', st.contextKnown ? `${fmtNum(st.context)} tokens, as loaded in LM Studio` : `unknown: assumed ${fmtNum(st.context)} tokens`],
    ['Characters per token', String(st.charsPerToken)],
    ['A part holds', `${fmtNum(st.partChars)} characters (about ${fmtNum(Math.round(st.partChars / st.charsPerToken))} tokens)`],
    ['Notes combined up to', `${fmtNum(st.combineChars)} characters a request`],
    ['Called', `${st.person.label}: ${st.person.words.join(', ')}${st.person.roles.length ? ` (${st.person.roles.join(', ')})` : ''}`],
    ['Conversation with', st.others],
    ['Other people named', st.people.join(', ') || '–'],
    ['Messages searched', fmtNum(st.messages)],
    ['Mentions', `${fmtNum(st.mentions)} messages`],
    ['Sent', `${fmtNum(st.windowMessages)} messages in ${fmtNum(st.windows)} windows (${st.window} each side, conversations split at ${fmtGapWords(st.gapMs)} of silence) from ${fmtNum(st.conversations)} conversations`],
    ['Parts', st.parts.map((p, i) => `${i + 1}: ${p.first} to ${p.last}, ${fmtNum(p.chars)} chars`).join(' · ')],
  ] : [];
  if (log.cut) rows.push(['Cut', `The notes (${fmtNum(log.cut.from)} characters) didn't fit one request: the summary read the first ${fmtNum(log.cut.to)}.`]);
  return html`${run}
    ${rows.length ? html`<dl class="family-debug-setup">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : ''}
    <ol class="family-debug-calls">${log.calls.map((c, i) => {
      const open = FamilyTab.debugOpen.has(i);
      return html`<li data-i="${i}"><details${open ? ' open' : ''}><summary>${familyCallHead(c, i)}</summary><div class="family-debug-call">${open ? familyCallDetail(c) : ''}</div></details></li>`;
    })}</ol>`;
}

function renderFamilyDebug() {
  const log = FamilyTab.logs.get(FamilyTab.debugKey);
  if (!log) return;
  $('#familyDebugTitle').textContent = `Debug: ${log.label}`;
  const body = $('#familyDebugBody');
  const scroll = body.scrollTop;
  body.innerHTML = familyDebugHtml(log);
  body.scrollTop = scroll;
}

/** The log changed: redraw the debug dialog if it's showing it. */
function refreshFamilyDebug(log) {
  if ($('#familyDebugDlg').open && FamilyTab.logs.get(FamilyTab.debugKey) === log) renderFamilyDebug();
}

function openFamilyDebug(key) {
  if (!FamilyTab.logs.has(key)) return;
  if (FamilyTab.debugKey !== key) FamilyTab.debugOpen = new Set();
  FamilyTab.debugKey = key;
  renderFamilyDebug();
  const dlg = $('#familyDebugDlg');
  if (!dlg.open) dlg.showModal();
}

function familyDebugJson() {
  return JSON.stringify(FamilyTab.logs.get(FamilyTab.debugKey), null, 2);
}

function initFamilyDebug() {
  FamilyTab.debugOpen = new Set();
  const dlg = $('#familyDebugDlg');
  dlg.querySelector('.profile-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // the backdrop
  // A call's details are drawn when it's opened: requests can be tens of thousands of characters.
  $('#familyDebugBody').addEventListener('toggle', (e) => {
    const li = e.target.parentElement;
    if (!li || !li.matches('.family-debug-calls > li')) return;
    const i = +li.dataset.i;
    const call = FamilyTab.logs.get(FamilyTab.debugKey).calls[i];
    if (e.target.open) {
      FamilyTab.debugOpen.add(i);
      li.querySelector('.family-debug-call').innerHTML = familyCallDetail(call);
    } else FamilyTab.debugOpen.delete(i);
  }, true);
  $('#familyDebugSave').addEventListener('click', () => {
    const log = FamilyTab.logs.get(FamilyTab.debugKey);
    saveBlob(new Blob([familyDebugJson()], { type: 'application/json' }), `Yapalytics-family-debug-${log.label.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`);
  });
  $('#familyDebugCopy').addEventListener('click', async () => {
    const btn = $('#familyDebugCopy');
    try {
      await navigator.clipboard.writeText(familyDebugJson());
      btn.textContent = 'Copied';
    } catch (e) {
      btn.textContent = "Couldn't copy";
    }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  });
}

Panels.register({
  id: 'family',
  tab: 'sec-family',
  topics: ['data', 'selection', 'family', 'theme'],
  render: (ctx) => FamilyTab.render(ctx),
  init() {
    initFamilyDebug();
    FamilyTreeView.init();
    $('#familyBtn').addEventListener('click', openFamilyDialog);
    $('#familyViewSeg').addEventListener('click', (e) => {
      const v = e.target.closest('[data-view]')?.dataset.view;
      if (v && v !== FamilyTab.mode) {
        FamilyTab.mode = v;
        Panels.invalidate(['family']);
      }
    });
    $('#familyCard').addEventListener('click', (e) => {
      const day = e.target.closest('[data-day]');
      if (day) return familyReadDay(day.dataset.day);
      const btn = e.target.closest('[data-fam]');
      if (!btn) return;
      const id = btn.closest('.family-person')?.dataset.id;
      const act = btn.dataset.fam;
      if (act === 'summarize') {
        const u = FamilyTab.view.people.find((p) => p.id === id);
        if (u) queueFamilySummary(u);
      } else if (act === 'stop') stopFamilySummary(id);
      else if (act === 'settings') Tabs.select('sec-ai');
      else if (act === 'debug') openFamilyDebug(familyJobKey(View.filter.contact, id));
      else if (act === 'forget') {
        // Summaries asked for in this conversation stop too, so none is saved after.
        const contact = View.filter.contact;
        for (const job of FamilyTab.queue.filter((j) => j.contact === contact)) stopFamilySummary(job.id, contact);
        Prefs.forgetFamilySummaries(contact);
        Panels.invalidate(['family']);
      }
    });
  },
});
