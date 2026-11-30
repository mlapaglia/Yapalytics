/*
 * The Family tab's Tree view: the conversation's people and how they're related
 * (js/family-tree.js), drawn with Cytoscape.js and its dagre layout, loaded from jsDelivr
 * the first time the view opens. Beside the drawing: the person or relationship picked,
 * forms to add relationships and people by hand, and the suggestions (from summaries and
 * from family words) to approve or deny. The tree is saved per conversation.
 */

const CYTOSCAPE_URL = 'https://cdn.jsdelivr.net/npm/cytoscape@3.35.0/dist/cytoscape.min.js';
const CYTOSCAPE_DAGRE_URL = 'https://cdn.jsdelivr.net/npm/cytoscape-dagre@4.1.0/dist/cytoscape-dagre.min.js';

const FamilyTreeView = {
  cy: null,
  lib: null, // Promise of the drawing library, once asked for
  mode: 'family', // 'family' or 'everyone'
  suggest: true, // draw suggestions
  selected: null, // the node id picked
  picked: null, // the relationship key picked
  contact: null,
  tree: null,
  nodes: [],
  words: [], // suggestions from family words (treeWordSuggestions), not saved
  view: null,
  saved: {},
  ui: null,
  switched: null, // the relationship that moved the view to Everyone, for the note
};

/** Load a script once; resolves when it has run. */
function familyLoadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => {
      s.remove();
      reject(new Error(src));
    };
    document.head.append(s);
  });
}

/** Cytoscape and its dagre layout (which registers itself with it). */
function loadCytoscape() {
  if (!FamilyTreeView.lib) {
    FamilyTreeView.lib = (async () => {
      if (typeof window.cytoscape !== 'function') await familyLoadScript(CYTOSCAPE_URL);
      if (typeof window.cytoscapeDagre !== 'function') await familyLoadScript(CYTOSCAPE_DAGRE_URL);
    })();
    FamilyTreeView.lib.catch(() => { FamilyTreeView.lib = null; }); // try again next time
  }
  return FamilyTreeView.lib;
}

/** The person or new name a node id stands for, for lists. */
function familyTreeName(id, link = null) {
  const n = FamilyTreeView.nodes.find((x) => x.id === id);
  return (n && n.name) || (link && link.names && link.names[id]) || id.replace(/^\w+:/, '');
}

/** Every relationship the tree knows (saved, and family-word suggestions), by key. */
function familyTreeLink(key) {
  return treeFind(FamilyTreeView.tree, key) || FamilyTreeView.words.find((l) => treeKey(l) === key) || null;
}

/** Where a suggestion came from, and what showed it. */
function familyTreeSource(l) {
  const by = l.source === 'summary' ? `From ${familyTreeName(l.by)}'s summary` : l.source === 'words' ? 'From the words they were found under' : 'Added by you';
  const when = l.date ? html` · <button type="button" class="ai-date" data-day="${l.date}" title="Read that day">${fmtDate.day(`${l.date}T12:00:00`)}</button>` : '';
  return html`<span class="muted">${by}</span>${when}${l.evidence ? html`<span class="family-tree-why">${l.evidence}</span>` : ''}`;
}

/** One relationship, as a list item with what can be done about it. */
function familyTreeItem(l) {
  const key = treeKey(l);
  const others = FamilyTreeView.nodes.filter((n) => n.kind === 'chat' || n.chat);
  const alt = l.source === 'words' && l.b === 'you' && others.length === 1
    ? html`<button type="button" class="btn small ghost" data-tree="theirs" data-other="${others[0].id}" title="${familyTreeName(l.a)} is ${others[0].name}'s ${l.word}, not yours">${others[0].name}'s</button>`
    : '';
  const acts = l.status === 'suggested'
    ? html`<button type="button" class="btn small" data-tree="approve">Approve</button>${alt}<button type="button" class="btn small ghost" data-tree="deny">Deny</button>`
    : html`<button type="button" class="btn small ghost" data-tree="remove" title="Take this relationship out">Remove</button>`;
  return html`<li class="family-tree-item ${l.status}${FamilyTreeView.picked === key ? ' picked' : ''}" data-key="${key}">
    <span class="family-tree-sentence">${treeSentence(l, FamilyTreeView.nodes)}</span>
    <span class="family-tree-src">${familyTreeSource(l)}</span>
    <span class="family-tree-acts">${acts}</span>
  </li>`;
}

const FAMILY_NODE_KIND = {
  you: 'You',
  chat: 'In this conversation',
  person: 'Confirmed in the family tree',
  extra: 'Added by you',
  new: 'Named in a summary: approve a relationship to add them',
};

function familyTreeSideHtml() {
  const V = FamilyTreeView;
  const live = (l) => l.status !== 'denied';
  const all = [...V.tree.links, ...V.words].filter(live);
  const suggestions = all.filter((l) => l.status === 'suggested');
  const out = [];

  const link = V.picked && familyTreeLink(V.picked);
  if (link) out.push(html`<section class="family-tree-box"><h3 class="profile-h">Relationship</h3><ul class="family-tree-list">${familyTreeItem(link)}</ul></section>`);

  const node = V.selected && V.nodes.find((n) => n.id === V.selected);
  if (node) {
    const theirs = all.filter((l) => l.a === node.id || l.b === node.id);
    const s = node.unit && V.saved[node.unit.id];
    out.push(html`<section class="family-tree-box">
      <h3 class="profile-h">${node.name}${node.chat ? html` <span class="chip">in this conversation</span>` : ''}</h3>
      <p class="muted family-tree-kind">${FAMILY_NODE_KIND[node.kind]}${node.unit && node.unit.roles.length ? ` · ${node.unit.roles.join(', ')}` : ''}</p>
      ${s && s.profile.relationship ? html`<p class="family-tree-rel">${s.profile.relationship}</p>` : ''}
      ${theirs.length ? html`<ul class="family-tree-list">${theirs.map(familyTreeItem)}</ul>` : html`<p class="muted">No relationships yet.</p>`}
      ${node.kind === 'extra' ? html`<button type="button" class="btn small ghost" data-tree="remove-person" data-id="${node.id}">Remove ${node.name}</button>` : ''}
    </section>`);
  }

  // Both dropdowns are alphabetical: people by name, relationships by word.
  const byName = (x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' });
  const people = V.nodes.filter((n) => n.kind !== 'new').sort((x, y) => byName(x.name, y.name) || (x.id < y.id ? -1 : 1));
  const words = [...TREE_WORDS].sort(byName);
  const option = (n, pick) => html`<option value="${n.id}"${n.id === pick ? ' selected' : ''}>${n.name}</option>`;
  const a = node && node.kind !== 'new' ? node.id : (people.find((n) => n.kind === 'person') || people[0]).id;
  out.push(html`<section class="family-tree-box">
    <h3 class="profile-h">Add a relationship</h3>
    <form class="family-tree-add" id="familyTreeAdd">
      <select name="a" aria-label="Who">${people.map((n) => option(n, a))}</select>
      <span class="muted">is the</span>
      <select name="word" aria-label="Relationship">${words.map((w) => html`<option value="${w}">${w}</option>`)}</select>
      <span class="muted">of</span>
      <select name="b" aria-label="Of whom">${people.map((n) => option(n, a === 'you' ? '' : 'you'))}</select>
      <button type="submit" class="btn small primary">Add</button>
    </form>
    <p class="family-tree-note" id="familyTreeNote" role="status"></p>
    <form class="family-tree-person" id="familyTreePerson">
      <input type="text" name="name" placeholder="Someone the chat doesn't name" aria-label="Add a person" maxlength="40" spellcheck="false">
      <button type="submit" class="btn small">Add person</button>
    </form>
  </section>`);

  const order = { summary: 0, words: 1, you: 2 };
  suggestions.sort((x, y) => order[x.source] - order[y.source] || familyTreeName(x.a).localeCompare(familyTreeName(y.a)));
  out.push(html`<section class="family-tree-box">
    <h3 class="profile-h">Suggestions (${fmtNum(suggestions.length)})</h3>
    ${suggestions.length
      ? html`<ul class="family-tree-list">${suggestions.map(familyTreeItem)}</ul>`
      : html`<p class="muted">None waiting. Summaries suggest relationships when they find them, and so do family words like mom or grandpa.</p>`}
  </section>`);
  return html`${out}`;
}

/** Cytoscape's style, in the page's colours. */
function familyTreeStyle(ui) {
  return [
    { selector: 'node', style: {
      label: 'data(label)', shape: 'round-rectangle', width: (n) => Math.max(52, String(n.data('label') || '').length * 7.4 + 26), height: 30,
      'text-valign': 'center', 'text-halign': 'center', 'font-family': FONT, 'font-size': 13, color: ui.text,
      'background-color': ui.surface, 'border-width': 1.5, 'border-color': ui.axis,
    } },
    { selector: 'node.you', style: { 'background-color': ui.series[0], 'border-color': ui.series[0], color: '#fff', 'font-weight': 600 } },
    { selector: 'node.chat', style: { 'border-color': ui.series[0], 'border-width': 2.5 } },
    { selector: 'node.new', style: { 'border-style': 'dashed', 'border-color': ui.series[3], color: ui.text2 } },
    { selector: 'node.helper', style: { width: 1, height: 1, opacity: 0, label: '', events: 'no' } },
    { selector: 'node:selected', style: { 'border-color': ui.series[2], 'border-width': 3.5 } },
    { selector: 'edge', style: {
      width: 1.6, 'line-color': ui.muted, 'curve-style': 'bezier', label: 'data(word)', 'font-family': FONT, 'font-size': 10, color: ui.muted,
      'text-background-color': ui.surface, 'text-background-opacity': 1, 'text-background-padding': 2,
    } },
    { selector: 'edge.parent, edge.grandparent, edge.auntuncle, edge.pet', style: { 'curve-style': 'taxi', 'taxi-direction': 'downward', 'taxi-turn': '50%' } },
    // Who's whose parent shows in the shape: the word would only crowd where lines meet.
    { selector: 'edge.parent.confirmed', style: { label: '' } },
    // Siblings and cousins may not end up side by side: an arc goes over whoever is between.
    { selector: 'edge.sibling, edge.cousin, edge.inlaw, edge.ex, edge.friend, edge.coworker, edge.roommate, edge.neighbor, edge.other', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': -34, 'control-point-weights': 0.5 } },
    { selector: 'edge.grandparent, edge.auntuncle, edge.cousin, edge.inlaw', style: { 'line-color': ui.axis } },
    { selector: 'edge.partner', style: { width: 2.6, 'line-color': ui.series[4] } },
    { selector: 'edge.ex', style: { 'line-color': ui.series[4], 'line-style': 'dotted' } },
    { selector: 'edge.friend, edge.coworker, edge.roommate, edge.neighbor, edge.other', style: { 'line-color': ui.series[5] } },
    { selector: 'edge.pet', style: { 'line-color': ui.series[6], 'line-style': 'dotted' } },
    { selector: 'edge.suggested', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4], 'line-color': ui.series[3], color: ui.series[3] } },
    { selector: 'edge.helper', style: { opacity: 0, label: '', events: 'no' } },
    { selector: 'edge:selected', style: { width: 3.5, 'line-color': ui.series[2] } },
  ];
}

/** Draw the tree: load the library the first time, then set the elements and lay them out. */
async function drawFamilyTree() {
  const V = FamilyTreeView;
  const box = $('#familyTreeGraph');
  if (typeof window.cytoscape !== 'function' || typeof window.cytoscapeDagre !== 'function') {
    if (!V.cy) box.innerHTML = html`<p class="family-tree-loading muted">Loading the tree drawing…</p>`;
    try {
      await loadCytoscape();
    } catch (e) {
      box.innerHTML = html`<p class="family-tree-loading ai-error">The tree drawing (Cytoscape, from jsDelivr) couldn't be loaded. Check your connection and open the tab again.</p>`;
      return;
    }
  }
  if (FamilyTab.mode !== 'tree' || $('#familyTreeView').hidden) return; // left the view while it loaded
  if (!V.cy) {
    box.innerHTML = '';
    V.cy = cytoscape({ container: box, minZoom: 0.2, maxZoom: 3, boxSelectionEnabled: false, autoungrabify: false });
    V.cy.on('tap', 'node', (e) => {
      if (e.target.hasClass('helper')) return;
      V.selected = e.target.id();
      V.picked = null;
      renderFamilyTreeSide();
    });
    V.cy.on('tap', 'edge', (e) => {
      if (e.target.hasClass('helper')) return;
      V.picked = e.target.data('key');
      V.selected = null;
      renderFamilyTreeSide();
    });
    // Moving someone by hand is kept: the next drawing puts them back where they were left.
    V.cy.on('dragfree', 'node', () => saveFamilyTreeLayout(V.cy));
    V.cy.on('tap', (e) => {
      if (e.target !== V.cy) return;
      V.selected = null;
      V.picked = null;
      renderFamilyTreeSide();
    });
  }
  const cy = V.cy;
  cy.resize();
  cy.style(familyTreeStyle(V.ui));
  // The same picture drawn again (a relationship added, say) keeps its zoom and scroll.
  const view = `${V.contact}|${V.mode}`;
  const keepView = V.drawn === view && cy.nodes().nonempty() ? { zoom: cy.zoom(), pan: { ...cy.pan() } } : null;
  V.drawn = view;
  const links = [...V.tree.links, ...V.words].filter((l) => l.status !== 'denied');
  cy.elements().remove();
  cy.add(treeElements(V.nodes, links, { mode: V.mode, suggestions: V.suggest }));
  layoutFamilyTree(cy);
  if (keepView) cy.viewport(keepView);
  else cy.fit(cy.elements().not('.helper'), 30);
  if (V.selected && cy.getElementById(V.selected).nonempty()) cy.getElementById(V.selected).select();
  if (V.picked && cy.getElementById(`e:${V.picked}`).nonempty()) cy.getElementById(`e:${V.picked}`).select();
}

/**
 * Place the tree's people: the layered layout, then everyone with a saved place put back
 * there (treeKeepLayout), so only new people are placed fresh. Their places are saved.
 */
function layoutFamilyTree(cy) {
  const V = FamilyTreeView;
  const people = cy.nodes().not('.helper');
  const saved = V.tree.layout[V.mode];
  freshFamilyLayout(cy);
  if (people.some((n) => saved[n.id()])) {
    const fresh = Object.fromEntries(people.map((n) => [n.id(), { ...n.position() }]));
    const neighbors = new Map(people.map((n) => [n.id(), n.connectedEdges().not('.helper').map((e) => (e.source().id() === n.id() ? e.target().id() : e.source().id()))]));
    const width = (id) => cy.getElementById(id).outerWidth();
    const at = treeKeepLayout(people.map((n) => n.id()), saved, fresh, neighbors, width);
    people.forEach((n) => n.position(at[n.id()]));
  }
  saveFamilyTreeLayout(cy);
}

/**
 * Remember where everyone in the drawing is, for this view. People not drawn now (a
 * suggestion hidden, say) keep the place they had.
 */
function saveFamilyTreeLayout(cy) {
  const V = FamilyTreeView;
  V.tree.layout[V.mode] = {
    ...V.tree.layout[V.mode],
    ...Object.fromEntries(cy.nodes().not('.helper').map((n) => {
      const p = n.position();
      return [n.id(), [Math.round(p.x), Math.round(p.y)]];
    })),
  };
  Prefs.saveFamilyTree(V.contact, V.tree);
}

/** The layered layout from scratch, with loose people in a column beside it. */
function freshFamilyLayout(cy) {
  cy.elements().not('.nolayout').not('.loose').layout({
    name: 'dagre', rankDir: 'TB', nodeSep: 36, rankSep: 70, edgeSep: 12, minLen: (e) => e.data('minLen') || 1, nodeDimensionsIncludeLabels: true, fit: false,
  }).run();
  // Friends, coworkers and people with no relationship yet go in a column beside the tree.
  const loose = cy.nodes('.loose');
  if (loose.nonempty()) {
    const placed = cy.nodes().not('.loose').not('.helper');
    const pos = Object.fromEntries(placed.map((n) => [n.id(), n.position()]));
    const right = placed.nonempty() ? placed.boundingBox().x2 : 0;
    const linkedTo = new Map(loose.map((n) => [n.id(), n.connectedEdges().not('.helper').map((e) => (e.source().id() === n.id() ? e.target().id() : e.source().id()))]));
    const at = treeLoosePositions(loose.map((n) => n.id()), linkedTo, pos, right);
    loose.forEach((n) => n.position(at[n.id()]));
  }
}

function renderFamilyTreeSide() {
  $('#familyTreeSide').innerHTML = familyTreeSideHtml();
  const cy = FamilyTreeView.cy;
  if (!cy) return;
  cy.elements().unselect();
  if (FamilyTreeView.selected) cy.getElementById(FamilyTreeView.selected).select();
  if (FamilyTreeView.picked) cy.getElementById(`e:${FamilyTreeView.picked}`).select();
}

/** Change the tree with `fn(tree)`, save it, and draw it again. */
function editFamilyTree(fn) {
  const V = FamilyTreeView;
  fn(V.tree);
  // A friend (or coworker…) just added or approved isn't drawn in the Family view: show
  // Everyone, so it appears, and say why.
  const link = V.picked && treeFind(V.tree, V.picked);
  if (link && link.status === 'confirmed' && V.mode === 'family' && !TREE_FAMILY.has(treeEdge(link).type)) {
    V.mode = 'everyone';
    V.switched = treeSentence(link, treeNodes({ people: V.view.people, chat: familyChatNames(V.contact), tree: V.tree }));
  }
  Prefs.saveFamilyTree(V.contact, V.tree);
  Panels.invalidate(['family']);
}

FamilyTreeView.render = function render(ctx, { contact, view, saved }) {
  const V = FamilyTreeView;
  if (V.contact !== contact) {
    V.selected = null;
    V.picked = null;
  }
  V.contact = contact;
  V.view = view;
  V.saved = saved;
  V.ui = ctx.ui;
  V.tree = Prefs.familyTree(contact);
  V.nodes = treeNodes({ people: view.people, chat: familyChatNames(contact), tree: V.tree });
  if (treeMigrate(V.tree, V.nodes)) Prefs.saveFamilyTree(contact, V.tree);
  V.words = treeWordSuggestions(V.tree, V.nodes);
  if (V.selected && !V.nodes.some((n) => n.id === V.selected)) V.selected = null;
  if (V.picked && !familyTreeLink(V.picked)) V.picked = null;
  $$('#familyTreeMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === V.mode));
  $('#familyTreeHint').textContent = V.switched
    ? `Switched to Everyone to show "${V.switched}": friends, coworkers and others aren't drawn in the Family view.`
    : V.mode === 'family' ? 'Family draws family only. Friends, coworkers, roommates and neighbors are under Everyone.' : '';
  V.switched = null;
  $('#familyTreeSuggest').checked = V.suggest;
  renderFamilyTreeSide();
  drawFamilyTree();
};

FamilyTreeView.init = function init() {
  const V = FamilyTreeView;
  $('#familyTreeMode').addEventListener('click', (e) => {
    const m = e.target.closest('[data-mode]')?.dataset.mode;
    if (m && m !== V.mode) {
      V.mode = m;
      V.switched = null;
      Panels.invalidate(['family']);
    }
  });
  $('#familyTreeSuggest').addEventListener('change', (e) => {
    V.suggest = e.target.checked;
    drawFamilyTree();
  });
  $('#familyTreeFit').addEventListener('click', () => V.cy && V.cy.fit(V.cy.elements().not('.helper'), 30));
  $('#familyTreeTidy').addEventListener('click', () => {
    if (!V.cy) return;
    V.tree.layout[V.mode] = {};
    V.drawn = null; // fit the new arrangement
    drawFamilyTree();
  });
  $('#familyTreePng').addEventListener('click', () => {
    if (!V.cy) return;
    const blob = V.cy.png({ output: 'blob', full: true, scale: 2, bg: V.ui.surface });
    saveBlob(blob, `Yapalytics-family-tree-${plainName(V.contact).replace(/[^\p{L}\p{N}]+/gu, '-')}.png`);
  });
  const side = $('#familyTreeSide');
  side.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'familyTreeAdd') {
      const a = f.elements.a.value, b = f.elements.b.value, word = f.elements.word.value;
      if (a === b) {
        $('#familyTreeNote').textContent = 'Pick two different people.';
        return;
      }
      editFamilyTree((tree) => { V.picked = TreeEdit.link(tree, a, word, b); });
    } else if (f.id === 'familyTreePerson') {
      const name = f.elements.name.value.trim();
      if (!/\p{L}/u.test(name)) return;
      editFamilyTree((tree) => { V.selected = TreeEdit.addPerson(tree, name).id; });
    }
  });
  side.addEventListener('click', (e) => {
    const day = e.target.closest('[data-day]');
    if (day) return familyReadDay(day.dataset.day);
    const btn = e.target.closest('[data-tree]');
    if (!btn) return;
    const act = btn.dataset.tree;
    if (act === 'remove-person') {
      V.selected = null;
      return editFamilyTree((tree) => TreeEdit.removePerson(tree, btn.dataset.id));
    }
    const link = familyTreeLink(btn.closest('[data-key]').dataset.key);
    if (!link) return;
    if (act === 'approve') editFamilyTree((tree) => { V.picked = TreeEdit.approve(tree, link); });
    else if (act === 'theirs') editFamilyTree((tree) => { V.picked = TreeEdit.approve(tree, link, btn.dataset.other); });
    else if (act === 'deny' || act === 'remove') {
      V.picked = null;
      editFamilyTree((tree) => TreeEdit.deny(tree, link));
    }
  });
};
