/* The family tree's name search and curation (js/names.js, js/ui/family-dialog.js) in the browser. */
import { test, expect, loadFiles } from './fixtures.mjs';

const chat = (lines) => Buffer.from(lines.join('\n'));
const FILES = [
  {
    name: 'WhatsApp Chat with Alex Rivera.txt',
    mimeType: 'text/plain',
    buffer: chat([
      "1/25/20, 12:00 - Alex Rivera: dinner at mom's with sarah tonight?",
      '1/25/20, 12:01 - Me: yes! is grandpa coming',
      '1/26/20, 09:00 - Alex Rivera: SARAH said he will',
      '2/3/20, 10:00 - Me: tell jennifer I said hi',
      '2/3/20, 10:05 - Alex Rivera: jennifer says hi back',
      '2/4/20, 10:00 - Alex Rivera: jennifer and mike are in',
      '2/5/20, 10:00 - Me: michael is driving',
      '2/6/20, 10:00 - Alex Rivera: bubs wants to come',
      '3/1/21, 08:00 - Me: jennfier called, sarah too',
    ]),
  },
];

const dlg = (page) => page.locator('#familyDlg');
const section = (page, title) => page.locator('#familyResults .family-section').filter({ has: page.locator('.profile-h', { hasText: title }) });
const row = (page, name, within = page.locator('#familyResults')) => within.locator('.family-row').filter({ has: page.locator('.family-name', { hasText: new RegExp(`^${name}$`) }) });

async function pickConversation(page) {
  const key = await page.locator('#contactSel option').nth(1).getAttribute('value');
  await page.selectOption('#contactSel', key);
  await page.click('#tabList [data-panel="sec-family"]');
  await expect(page.locator('#familyBtn')).toBeEnabled();
}

async function openFamily(page) {
  await page.click('#familyBtn');
  await expect(dlg(page)).toHaveAttribute('open', '');
  await expect(page.locator('#familyResults')).toBeVisible();
}

test.describe('spec 029 family tree: finding names', () => {
  test.beforeEach(async ({ page }) => {
    await loadFiles(page, FILES);
  });

  test('AC1: the Family tab asks for a conversation, and its button opens the family tree', async ({ page }) => {
    await page.click('#tabList [data-panel="sec-family"]');
    await expect(page.locator('#familyTabNote')).toHaveText('Pick a conversation above to see the people it mentions.');
    await expect(page.locator('#familyBtn')).toBeDisabled();
    await pickConversation(page);
    await expect(page.locator('#familyTabNote')).toContainText('No one confirmed yet');
    await openFamily(page);
  });

  test('AC2: shows progress while it searches, then the names, family words and everyday words found', async ({ page }) => {
    const requests = [];
    page.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1')) requests.push(r.url()); });
    // Hold the name list back, so the status can be seen.
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/js/data/names.js', async (route) => {
      await held;
      await route.continue();
    });
    await pickConversation(page);
    await page.click('#familyBtn');
    await expect(dlg(page)).toHaveAttribute('open', '');
    await expect(page.locator('#familyStatusText')).toHaveText('Loading the name list…');
    await expect(page.locator('#familyWho')).toContainText('Alex Rivera');
    release();

    await expect(page.locator('#familyResults')).toBeVisible();
    await expect(page.locator('#familyStatus')).toBeHidden();
    await expect(page.locator('.family-summary')).toHaveText('Read 9 messages: 0 people confirmed, 7 to check.');
    const names = section(page, 'Names to check');
    await expect(row(page, 'Sarah', names)).toContainText('3 mentions');
    await expect(row(page, 'Jennifer', names)).toContainText('4 mentions');
    await expect(row(page, 'Jennifer', names)).toContainText('also jennfier ×1');
    await expect(row(page, 'Mike', names)).toContainText('1 mention');
    const kin = section(page, 'Family and friend words to check');
    await expect(row(page, 'Mom', kin)).toContainText('Parent');
    await expect(row(page, 'Grandpa', kin)).toContainText('Grandparent');
    await expect(page.locator('.family-everyday')).toContainText('Names that are also everyday words (1)');
    expect(requests).toEqual([]);
  });

  test('AC8: opening a name shows the messages that mention it, and a date shows that day', async ({ page }) => {
    await pickConversation(page);
    await openFamily(page);
    await row(page, 'Sarah').locator('.family-toggle').click();
    const samples = row(page, 'Sarah').locator('.family-samples li');
    await expect(samples).toHaveCount(3);
    await expect(samples.first()).toContainText('Alex Rivera:');
    await expect(samples.first().locator('mark')).toHaveText('sarah');
    await expect(samples.nth(1).locator('mark')).toHaveText('SARAH');
    await samples.first().locator('.family-day').click();
    await expect(dlg(page)).not.toHaveAttribute('open', '');
    await expect(page.locator('#sec-messages')).toBeVisible();
  });

  test('AC9: the filter narrows the list, and opening it again keeps the result', async ({ page }) => {
    await pickConversation(page);
    await openFamily(page);
    await page.fill('#familyFilter', 'jenn');
    await expect(row(page, 'Jennifer')).toBeVisible();
    await expect(row(page, 'Sarah')).toBeHidden();
    await page.click('#familyDlg .profile-close');
    await page.click('#familyBtn');
    await expect(page.locator('#familyResults')).toBeVisible();
    await expect(page.locator('#familyStatus')).toBeHidden();
  });
});

test.describe('spec 029 family tree: curating the list', () => {
  test.beforeEach(async ({ page }) => {
    await loadFiles(page, FILES);
    await pickConversation(page);
    await openFamily(page);
  });

  test('AC10: confirming a name and setting aside a word are saved in this browser, without message text', async ({ page }) => {
    await row(page, 'Sarah').getByRole('button', { name: '✓ Name' }).click();
    await expect(row(page, 'Sarah', section(page, 'People'))).toBeVisible();
    await page.locator('.family-everyday > summary').click();
    await row(page, 'Will').getByRole('button', { name: 'Not a name' }).click();
    await expect(page.locator('.family-removed')).toContainText('Not names (1)');
    await expect(page.locator('.family-summary')).toHaveText('Read 9 messages: 1 person confirmed, 5 to check.');

    const saved = await page.evaluate(() => localStorage.getItem('yapa-family'));
    expect(saved).toContain('"sarah"');
    expect(saved).not.toContain('tonight');

    // Still there after loading the export again.
    await loadFiles(page, FILES);
    await pickConversation(page);
    await openFamily(page);
    await expect(row(page, 'Sarah', section(page, 'People'))).toBeVisible();
    await page.locator('.family-removed > summary').click();
    await row(page, 'Will').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('.family-removed')).toBeHidden();
  });

  test('AC12, AC14: a suggestion groups a nickname with its name; renaming and taking one out work', async ({ page }) => {
    const suggestion = page.locator('.family-suggestion').filter({ hasText: 'Mike' });
    await expect(suggestion).toContainText('nickname');
    await suggestion.getByRole('button', { name: 'Same person' }).click();
    const people = section(page, 'People');
    const mike = row(page, 'Michael', people).or(row(page, 'Mike', people));
    await expect(mike).toContainText('2 mentions');
    await expect(mike.locator('.family-parts .chip')).toHaveCount(2);

    await mike.getByRole('button', { name: 'Rename' }).click();
    await page.locator('.family-rename').fill('Uncle Mike');
    await page.keyboard.press('Enter');
    const renamed = row(page, 'Uncle Mike', people);
    await expect(renamed).toContainText('2 mentions');

    await renamed.getByRole('button', { name: 'Take Michael out of Uncle Mike' }).click();
    await expect(row(page, 'Uncle Mike', people)).toContainText('1 mention');
    await expect(row(page, 'Michael', people)).toBeVisible();
  });

  test('AC11: ticked names group as one person, or are marked as not names', async ({ page }) => {
    await row(page, 'Sarah').locator('.family-pick').check();
    await row(page, 'Jennifer').locator('.family-pick').check();
    await expect(page.locator('#familyBulk')).toContainText('2 selected');
    await page.click('#familyBulk [data-act="group"]');
    const person = row(page, 'Jennifer', section(page, 'People'));
    await expect(person).toContainText('7 mentions');
    await row(page, 'Mike').locator('.family-pick').check();
    await page.click('#familyBulk [data-act="remove-all"]');
    await expect(page.locator('.family-removed')).toContainText('Not names (1)');
    await expect(page.locator('#familyBulk')).toBeHidden();
  });

  test('AC14: a misspelling can be someone else, and a nickname the list missed can be added', async ({ page }) => {
    const jennifer = row(page, 'Jennifer');
    await jennifer.locator('.family-toggle').click();
    await jennifer.getByRole('button', { name: 'jennfier is someone else' }).click();
    await expect(row(page, 'Jennifer')).toContainText('3 mentions');
    await expect(row(page, 'Jennfier', section(page, 'Names to check'))).toContainText('1 mention');

    await page.fill('#familyAddWord', 'zzyzx');
    await page.click('#familyAdd button');
    await expect(page.locator('#familyNote')).toHaveText('"zzyzx" isn\'t in these messages.');
    await page.fill('#familyAddWord', 'Bubs');
    await page.click('#familyAdd button');
    await expect(page.locator('#familyNote')).toHaveText('Added Bubs.');
    await expect(row(page, 'Bubs', section(page, 'People'))).toContainText('1 mention');
  });
});

// ------------------------------------------------------------------ the Family tab and summaries

const LMSTUDIO = 'http://localhost:1234';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };

/**
 * LM Studio with one model loaded at `context` tokens. Chat requests for notes get
 * `notes(body)`, the ones for the profile (their schema has "summary") get a profile.
 * `hold` (a promise) delays chat reply number `holdAt` (the first). Returns the chat
 * request bodies, with `answered`: how many have been answered.
 */
async function fakeLmStudio(page, { context = 32768, hold = null, holdAt = 1, profileText = null } = {}) {
  const chats = [];
  chats.answered = 0; // chat requests answered (or given up on by the page)
  await page.route(`${LMSTUDIO}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith('/api/v1/models')) {
      return route.fulfill({ headers: CORS, json: { models: [
        { type: 'llm', key: 'qwen/qwen3.8-27b', loaded_instances: [{ id: 'qwen/qwen3.8-27b', config: { context_length: context } }] },
      ] } });
    }
    const body = req.postDataJSON();
    chats.push(body);
    if (chats.length === holdAt && hold) await hold;
    const profile = body.response_format.json_schema.schema.required.includes('summary');
    const days = [...body.messages[1].content.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]).sort();
    const content = profile
      ? { summary: 'Linda is your mom. She retired and moved to the lake.', relationship: 'Your mother', details: [{ date: days[0], detail: 'Retired from teaching' }, { date: '1999-01-01', detail: 'Out of range' }], relations: [{ relation: 'mother', to: 'You', date: days[0], evidence: 'Calls about the lake house' }, { relation: 'grandmother', to: 'Sarah', date: '', evidence: 'Sarah says hi to grandma' }, { relation: 'wife', to: 'George', date: '', evidence: '' }], unsure: '' }
      : { relationship: 'Your mother', facts: [{ date: days[0], fact: 'Retired from teaching' }], connections: [], tone: 'warm', unsure: '' };
    const text = profile && profileText ? profileText : JSON.stringify(content);
    try {
      await route.fulfill({ headers: CORS, json: { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }], usage: { prompt_tokens: 1000, completion_tokens: 120 } } });
    } catch (e) {
      // The page gave up on the request (a summary stopped): nothing to answer.
    } finally {
      chats.answered++;
    }
  });
  return chats;
}

/** Messages a minute apart on `days` days (a day apart), `perDay` each, mom mentioned in the middle of each day, then `extra` lines. */
function momChat(days, perDay = 60, extra = []) {
  const lines = [];
  for (let d = 0; d < days; d++) {
    for (let i = 0; i < perDay; i++) {
      const who = i % 2 ? 'Me' : 'Alex Rivera';
      const body = i === perDay / 2 ? `mom called about the lake house, day ${d}` : `just chatting about nothing much here, line ${i} of day ${d}`;
      lines.push(`${1 + Math.floor(d / 28)}/${1 + (d % 28)}/22, ${String(8 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} - ${who}: ${body}`);
    }
  }
  lines.push('6/1/22, 09:00 - Alex Rivera: sarah says hi to grandma', ...extra);
  return [{ name: 'WhatsApp Chat with Alex Rivera.txt', mimeType: 'text/plain', buffer: chat(lines) }];
}

/** Confirm Mom (grouped with "grandma"? no: on its own) and Sarah in the family tree, then Done. */
async function confirmMomAndSarah(page) {
  await openFamily(page);
  await row(page, 'Mom').getByRole('button', { name: '✓ Name' }).click();
  await row(page, 'Sarah').getByRole('button', { name: '✓ Name' }).click();
  await page.click('#familyDone');
  await expect(dlg(page)).not.toHaveAttribute('open', '');
  await expect(page.locator('#sec-family')).toBeVisible();
}

const card = (page, name) => page.locator('#familyPeople .family-person').filter({ has: page.locator('h3', { hasText: new RegExp(`^${name}$`) }) });

test.describe('spec 029 family tree: the Family tab', () => {
  test('AC15, AC16, AC21: Done shows the confirmed people; Summarize sends only the messages around each mention and saves the summary', async ({ page }) => {
    const chats = await fakeLmStudio(page);
    await loadFiles(page, momChat(5));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await expect(page.locator('#familyTabNote')).toContainText('2 people confirmed');
    const mom = card(page, 'Mom');
    await expect(mom).toContainText('5 mentions');
    await expect(mom).toContainText('Parent');

    await mom.getByRole('button', { name: 'Summarize' }).click();
    await expect(mom.locator('.family-sum')).toContainText('Linda is your mom.');
    await expect(mom.locator('.family-rel')).toHaveText('Your mother');
    await expect(mom.locator('.family-details li')).toHaveCount(1); // the one dated outside what was read is dropped
    await expect(mom.locator('.family-details')).toContainText('Retired from teaching');
    await expect(mom.locator('.family-conn')).toContainText('grandmother of Sarah');
    await expect(mom.locator('.mood-note')).toContainText('from 5 mentions in 5 conversations');
    await expect(mom.getByRole('button', { name: 'Summarize again' })).toBeVisible();

    // A timeline of every checked fact: one from the notes, one in the summary (the
    // detail dated outside what was read isn't on it). Pointing at a dot lists its facts.
    const tl = await page.evaluate(() => {
      const chart = Charts.get('familyTl-0');
      return chart.getOption().series.map((s) => s.data.map((d) => [d.date, d.facts]));
    });
    expect(tl).toEqual([[['2022-01-01', ['Retired from teaching']]], [['2022-01-01', ['Retired from teaching']]]]);
    await page.evaluate(() => Charts.get('familyTl-0').dispatchAction({ type: 'showTip', seriesIndex: 1, dataIndex: 0 }));
    await expect(page.locator('#familyTl-0')).toContainText('Sat, Jan 1, 2022');
    await expect(page.locator('#familyTl-0')).toContainText('in the summary');

    // One part of notes, then the profile. Only the windows around the mentions were sent.
    expect(chats.length).toBe(2);
    const sent = chats[0].messages[1].content;
    expect(chats[0].model).toBe('qwen/qwen3.8-27b');
    expect(chats[0].messages[0].content).toContain('"mom"');
    expect(sent).toContain('mom called about the lake house, day 0');
    expect(sent).toContain('line 15 of day 0'); // 15 before the mention at line 30
    expect(sent).not.toContain('line 14 of day 0');
    expect(sent).toContain('line 45 of day 0'); // 15 after
    expect(sent).not.toContain('line 46 of day 0');
    expect(chats[1].messages[1].content).toContain('# Notes 1');

    // Saved in this browser: still there after loading again, until forgotten.
    const stored = await page.evaluate(() => localStorage.getItem('yapa-family-summaries'));
    expect(stored).toContain('Linda is your mom.');
    await loadFiles(page, momChat(5));
    await pickConversation(page);
    await expect(card(page, 'Mom').locator('.family-sum')).toContainText('Linda is your mom.');
    await expect.poll(() => page.evaluate(() => Charts.get('familyTl-0')?.getOption().series[0].data.length)).toBe(1); // the timeline came back too
    await page.getByRole('button', { name: 'Forget these summaries' }).click();
    await expect(card(page, 'Mom').locator('.family-sum')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('yapa-family-summaries'))).toBeNull();
  });

  test('AC19: a long history is read in parts, with progress, and can be stopped', async ({ page }) => {
    let release;
    const hold = new Promise((r) => { release = r; });
    // A small context: about 13,000 characters a part, so 40 days of mentions take several.
    const chats = await fakeLmStudio(page, { context: 8192, hold });
    await loadFiles(page, momChat(40));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    const mom = card(page, 'Mom');
    await mom.getByRole('button', { name: 'Summarize' }).click();
    await expect(mom.locator('.family-progress-text')).toContainText(/Reading part 1 of [3-9]/);
    // Summarizing Sarah too waits its turn.
    await card(page, 'Sarah').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Sarah').locator('.family-progress-text')).toHaveText('Waiting for the summaries before it…');
    await card(page, 'Sarah').getByRole('button', { name: 'Cancel' }).click();
    await expect(card(page, 'Sarah').getByRole('button', { name: 'Summarize' })).toBeVisible();
    release();
    await expect(mom.locator('.family-sum')).toContainText('Linda is your mom.', { timeout: 15000 });
    await expect(page.locator('#familyTabFoot')).toContainText('8,192-token context');
    const notes = chats.filter((b) => !b.response_format.json_schema.schema.required.includes('summary'));
    expect(notes.length).toBeGreaterThan(2);
    for (const b of notes) expect(b.messages[1].content.length).toBeLessThan(14000);
    expect(chats[chats.length - 1].response_format.json_schema.schema.required).toContain('summary');
  });

  test('AC22: forgetting the summaries stops the one running, and it is not saved after', async ({ page }) => {
    let release;
    const hold = new Promise((r) => { release = r; });
    const chats = await fakeLmStudio(page, { hold, holdAt: 3 }); // Mom's two calls, then Sarah's first waits
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await card(page, 'Mom').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Mom').locator('.family-sum')).toBeVisible();
    const sarah = card(page, 'Sarah');
    await sarah.getByRole('button', { name: 'Summarize' }).click();
    await expect(sarah.locator('.family-progress-text')).toContainText('Reading part 1');
    await expect.poll(() => chats.length).toBe(3);
    await page.getByRole('button', { name: 'Forget these summaries' }).click();
    await expect(sarah.getByRole('button', { name: 'Summarize' })).toBeVisible();
    release();
    // The held reply is answered, to a summary that has stopped: nothing is saved.
    await expect.poll(() => chats.answered).toBe(3);
    await expect.poll(() => page.evaluate(() => ({ waiting: FamilyTab.queue.length, outcome: [...FamilyTab.logs.values()].find((l) => l.label === 'Sarah').outcome }))).toEqual({ waiting: 0, outcome: 'stopped' });
    expect(chats.length).toBe(3);
    expect(await page.evaluate(() => localStorage.getItem('yapa-family-summaries'))).toBeNull();
    await expect(page.locator('#familyPeople .family-sum')).toHaveCount(0);
  });

});

test.describe('spec 029 family tree: the debug log', () => {
  test('AC23: Debug shows how the summary was set up and every request and answer in full', async ({ page }) => {
    await fakeLmStudio(page);
    await loadFiles(page, momChat(5));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    const mom = card(page, 'Mom');
    await expect(mom.getByRole('button', { name: 'Debug' })).toHaveCount(0);
    await mom.getByRole('button', { name: 'Summarize' }).click();
    await expect(mom.locator('.family-sum')).toBeVisible();
    await mom.getByRole('button', { name: 'Debug' }).click();
    const dbg = page.locator('#familyDebugDlg');
    await expect(dbg).toHaveAttribute('open', '');
    await expect(page.locator('#familyDebugTitle')).toHaveText('Debug: Mom');
    await expect(dbg.locator('.family-debug-run')).toContainText('Done');
    await expect(dbg.locator('.family-debug-run')).toContainText('2 requests');
    const setup = dbg.locator('.family-debug-setup');
    await expect(setup).toContainText('qwen/qwen3.8-27b');
    await expect(setup).toContainText('32,768 tokens, as loaded in LM Studio');
    await expect(setup).toContainText('5 messages'); // mentions
    await expect(setup).toContainText('155 messages in 5 windows'); // 31 around each of 5 mentions
    const calls = dbg.locator('.family-debug-calls > li');
    await expect(calls).toHaveCount(2);
    await expect(calls.nth(0)).toContainText('#1 Part 1 of 1');
    await expect(calls.nth(0)).toContainText('prompt 1,000 tokens · reply 120 tokens · finish: stop');
    await expect(calls.nth(1)).toContainText('#2 Summary (from 1 notes)');

    await calls.nth(0).locator('summary').first().click();
    const detail = calls.nth(0).locator('.family-debug-call');
    await expect(detail).toContainText('max_tokens 1500');
    await detail.locator('summary', { hasText: 'User message' }).click();
    await expect(detail.locator('pre').filter({ hasText: 'mom called about the lake house, day 0' })).toBeVisible();
    await expect(detail.locator('pre').filter({ hasText: '"fact": "Retired from teaching"' }).first()).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#familyDebugSave')]);
    expect(download.suggestedFilename()).toBe('Yapalytics-family-debug-Mom.json');
  });

  test('AC20: a reply that is not JSON shows on the card, and in the log with the text that came back', async ({ page }) => {
    await fakeLmStudio(page, { profileText: 'Sorry, I cannot help with that.' });
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    const mom = card(page, 'Mom');
    await mom.getByRole('button', { name: 'Summarize' }).click();
    await expect(mom.locator('.ai-error')).toContainText("wasn't the JSON asked for");
    await mom.getByRole('button', { name: 'Debug' }).click();
    const last = page.locator('.family-debug-calls > li').last();
    await expect(page.locator('.family-debug-run')).toContainText('Failed');
    await expect(last).toContainText("wasn't the JSON asked for");
    await last.locator('summary').first().click();
    await expect(last.locator('pre').filter({ hasText: 'Sorry, I cannot help with that.' }).first()).toBeVisible();
  });
});

// ------------------------------------------------------------------ the Tree view

/** The tree's drawn people and relationships (helpers left out). */
const drawn = (page) => page.evaluate(() => {
  const cy = FamilyTreeView.cy;
  return {
    nodes: cy.nodes().not('.helper').map((n) => n.data('label')).sort(),
    edges: cy.edges().not('.helper').map((e) => `${cy.getElementById(e.data('source')).data('label')} ${e.data('type')} ${cy.getElementById(e.data('target')).data('label')} ${e.data('status')}`).sort(),
  };
});

async function openTree(page) {
  await page.click('#familyViewSeg [data-view="tree"]');
  await expect(page.locator('#familyTreeView')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(FamilyTreeView.cy && FamilyTreeView.cy.nodes().length))).toBe(true);
}

const suggestion = (page, text) => page.locator('#familyTreeSide .family-tree-item', { hasText: text });

test.describe('spec 029 family tree: the Tree view', () => {
  test("AC27, AC29, AC33: a summary's relations are suggestions to approve or deny, a new name joins when approved, and it's all saved", async ({ page }) => {
    await fakeLmStudio(page);
    await loadFiles(page, momChat(5));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await card(page, 'Mom').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Mom').locator('.family-sum')).toBeVisible();
    await openTree(page);

    await expect(page.locator('#familyTreeSide')).toContainText('Suggestions (3)');
    await expect(suggestion(page, 'Mom is the mother of You')).toContainText("From Mom's summary");
    await expect(suggestion(page, 'Mom is the mother of You')).toContainText('Calls about the lake house');
    expect((await drawn(page)).edges).toEqual(['George partner Mom suggested', 'Mom grandparent Sarah suggested', 'Mom parent You suggested']);

    await suggestion(page, 'Mom is the mother of You').getByRole('button', { name: 'Approve' }).click();
    await suggestion(page, 'Mom is the grandmother of Sarah').getByRole('button', { name: 'Deny' }).click();
    await suggestion(page, 'Mom is the wife of George').getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('#familyTreeSide')).toContainText('Suggestions (0)');
    expect(await drawn(page)).toEqual({ nodes: ['George', 'Mom', 'You'], edges: ['Mom parent You confirmed', 'Mom partner George confirmed'] });

    // Saved: still there after loading the export again, and Everyone shows the rest.
    const stored = await page.evaluate(() => localStorage.getItem('yapa-family-tree'));
    expect(stored).toContain('"x:george"');
    expect(stored).not.toContain('lake house, day'); // no message text
    await loadFiles(page, momChat(5));
    await pickConversation(page);
    await openTree(page);
    expect((await drawn(page)).edges).toEqual(['Mom parent You confirmed', 'Mom partner George confirmed']);
    await page.click('#familyTreeMode [data-mode="everyone"]');
    await expect.poll(async () => (await drawn(page)).nodes).toEqual(['Alex Rivera', 'George', 'Mom', 'Sarah', 'You']);
  });

  test('AC27: a summary never suggests a link to someone taken out while it ran', async ({ page }) => {
    let release;
    const hold = new Promise((r) => { release = r; });
    await fakeLmStudio(page, { hold });
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await card(page, 'Mom').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Mom').locator('.family-progress-text')).toContainText('Reading part 1');
    // Sarah turns out not to be a name while Mom's summary waits on the model.
    await openFamily(page);
    await row(page, 'Sarah').getByRole('button', { name: 'Not a name' }).click();
    await page.click('#familyDone');
    release();
    await expect(card(page, 'Mom').locator('.family-sum')).toBeVisible();
    const links = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('yapa-family-tree')).convos)[0].links);
    const toSarah = links.filter((l) => l.word === 'grandmother');
    expect(toSarah.map((l) => l.b)).toEqual(['new:sarah']); // a new name now, not the person taken out
    expect(links.some((l) => l.a === 'p:sarah' || l.b === 'p:sarah')).toBe(false);
  });

  test('AC27: a summary that ends while names are regrouped links to the people as they are then', async ({ page }) => {
    let release;
    const hold = new Promise((r) => { release = r; });
    await fakeLmStudio(page, { hold });
    await loadFiles(page, momChat(2, 60, ['6/2/22, 09:00 - Alex Rivera: sarah and nana are coming', '6/3/22, 09:00 - Alex Rivera: sarah again']));
    await pickConversation(page);
    await openFamily(page);
    await row(page, 'Mom').getByRole('button', { name: '✓ Name' }).click();
    await row(page, 'Sarah').locator('.family-pick').check();
    await row(page, 'Nana').locator('.family-pick').check();
    await page.click('#familyBulk [data-act="group"]');
    const people = section(page, 'People');
    await expect(row(page, 'Sarah', people).locator('.family-parts .chip')).toHaveCount(2);
    await page.click('#familyDone');
    await card(page, 'Mom').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Mom').locator('.family-progress-text')).toContainText('Reading part 1');
    // While it waits: Sarah, the group's most mentioned name, is taken out and isn't a name.
    // Nana stays, now a person of her own. The summary ends with the dialog still open.
    await openFamily(page);
    await row(page, 'Sarah', people).getByRole('button', { name: 'Take Sarah out of Sarah' }).click();
    await row(page, 'Sarah', people).getByRole('button', { name: 'Not a name' }).click();
    await expect(row(page, 'Nana', people)).toBeVisible();
    release();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yapa-family-summaries') || '')).toContain('Linda is your mom.');
    const links = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('yapa-family-tree')).convos)[0].links);
    expect(links.filter((l) => l.word === 'grandmother').map((l) => [l.a, l.b])).toEqual([['p:mom', 'new:sarah']]);
    expect(links.some((l) => l.a === 'p:sarah' || l.b === 'p:sarah')).toBe(false);
  });

  test('AC30: people and relationships can be added and taken out by hand', async ({ page }) => {
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await openTree(page);
    await page.uncheck('#familyTreeSuggest'); // Mom's family word suggests a relationship: not drawn now
    await page.fill('#familyTreePerson input', 'Aunt Bea');
    await page.click('#familyTreePerson button');
    const form = page.locator('#familyTreeAdd');
    // The dropdowns are alphabetical.
    const options = (name) => form.locator(`select[name="${name}"] option`).allTextContents();
    const sorted = (xs) => [...xs].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
    expect(await options('a')).toEqual(['Alex Rivera', 'Aunt Bea', 'Mom', 'Sarah', 'You']);
    expect(await options('b')).toEqual(await options('a'));
    const words = await options('word');
    expect(words).toEqual(sorted(words));
    expect(words.slice(0, 3)).toEqual(['aunt', 'best friend', 'boss']);
    await form.locator('select[name="a"]').selectOption({ label: 'Aunt Bea' });
    await form.locator('select[name="word"]').selectOption('aunt');
    await form.locator('select[name="b"]').selectOption({ label: 'You' });
    await form.locator('button').click();
    await form.locator('select[name="a"]').selectOption({ label: 'Sarah' });
    await form.locator('select[name="word"]').selectOption('daughter');
    await form.locator('select[name="b"]').selectOption({ label: 'Aunt Bea' });
    await form.locator('button').click();
    await expect.poll(async () => (await drawn(page)).edges).toEqual(['Aunt Bea auntuncle You confirmed', 'Aunt Bea parent Sarah confirmed']);

    // Picking a person shows their relationships; removing one keeps it from coming back.
    await page.evaluate(() => FamilyTreeView.cy.getElementById('x:aunt bea').emit('tap'));
    await expect(page.locator('#familyTreeSide .family-tree-box').first()).toContainText('Added by you');
    await suggestion(page, 'Sarah is the daughter of Aunt Bea').first().getByRole('button', { name: 'Remove' }).click();
    await expect.poll(async () => (await drawn(page)).edges).toEqual(['Aunt Bea auntuncle You confirmed']);
    await page.evaluate(() => FamilyTreeView.cy.getElementById('x:aunt bea').emit('tap'));
    await page.getByRole('button', { name: 'Remove Aunt Bea' }).click();
    await expect.poll(async () => (await drawn(page)).nodes).toEqual(['You']);
  });

  test('AC32: where people were moved is kept when the tree changes and after loading again, until Tidy up', async ({ page }) => {
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await openTree(page);
    const at = (id) => page.evaluate((id) => {
      const p = FamilyTreeView.cy.getElementById(id).position();
      return [Math.round(p.x), Math.round(p.y)];
    }, id);
    const zoom = () => page.evaluate(() => Math.round(FamilyTreeView.cy.zoom() * 1000));
    // Drag Mom somewhere else (what a drag ends with).
    await page.evaluate(() => {
      const mom = FamilyTreeView.cy.getElementById('p:mom');
      mom.position({ x: mom.position('x') + 333, y: mom.position('y') - 111 });
      mom.emit('dragfree');
    });
    const moved = await at('p:mom');
    const you = await at('you');
    const z = await zoom();

    const form = page.locator('#familyTreeAdd');
    await form.locator('select[name="a"]').selectOption({ label: 'Sarah' });
    await form.locator('select[name="word"]').selectOption('sister');
    await form.locator('select[name="b"]').selectOption({ label: 'You' });
    await form.locator('button').click();
    await expect.poll(async () => (await drawn(page)).edges).toContain('Sarah sibling You confirmed');
    expect(await at('p:mom')).toEqual(moved);
    expect(await at('you')).toEqual(you);
    expect(await zoom()).toBe(z); // the view didn't jump either

    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await openTree(page);
    expect(await at('p:mom')).toEqual(moved);

    await page.click('#familyTreeTidy');
    await expect.poll(() => at('p:mom')).not.toEqual(moved);
  });

  test('AC31: a friend added in the Family view switches to Everyone, where friends are drawn, and says so', async ({ page }) => {
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await openTree(page);
    await expect(page.locator('#familyTreeHint')).toContainText('Friends, coworkers, roommates and neighbors are under Everyone');
    const form = page.locator('#familyTreeAdd');
    await form.locator('select[name="a"]').selectOption({ label: 'Sarah' });
    await form.locator('select[name="word"]').selectOption('best friend');
    await form.locator('select[name="b"]').selectOption({ label: 'You' });
    await form.locator('button').click();
    await expect(page.locator('#familyTreeMode [data-mode="everyone"]')).toHaveClass(/on/);
    await expect(page.locator('#familyTreeHint')).toHaveText('Switched to Everyone to show "Sarah is the best friend of You": friends, coworkers and others aren\'t drawn in the Family view.');
    await expect.poll(async () => (await drawn(page)).edges).toContain('Sarah friend You confirmed');
    // A family relationship added in Family stays in Family.
    await page.click('#familyTreeMode [data-mode="family"]');
    await form.locator('select[name="a"]').selectOption({ label: 'Mom' });
    await form.locator('select[name="word"]').selectOption('mother');
    await form.locator('select[name="b"]').selectOption({ label: 'You' });
    await form.locator('button').click();
    await expect.poll(async () => (await drawn(page)).edges).toContain('Mom parent You confirmed');
    await expect(page.locator('#familyTreeMode [data-mode="family"]')).toHaveClass(/on/);
  });

  test("AC28: a family word suggests a relationship, which can be the other person's instead", async ({ page }) => {
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await openTree(page);
    const s = suggestion(page, 'Mom is the mother of You');
    await expect(s).toContainText('From the words they were found under');
    await s.getByRole('button', { name: "Alex Rivera's" }).click();
    await expect.poll(async () => (await drawn(page)).edges).toEqual(['Mom parent Alex Rivera confirmed']);
    await expect(page.locator('#familyTreeSide')).toContainText('Suggestions (0)');
  });
});

test.describe('spec 029 family tree: LM Studio unreachable', () => {
  test.use({ failOnConsoleError: false }); // the browser logs the refused requests

  test('AC24: an unreachable LM Studio says what to do', async ({ page }) => {
    await page.route(`${LMSTUDIO}/**`, (route) => route.abort());
    await loadFiles(page, momChat(2));
    await pickConversation(page);
    await confirmMomAndSarah(page);
    await card(page, 'Mom').getByRole('button', { name: 'Summarize' }).click();
    await expect(card(page, 'Mom').locator('.ai-error')).toContainText('Enable CORS');
  });
});
