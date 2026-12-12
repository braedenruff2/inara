// Browser tests: the real page in Chromium at phone size (Playwright). Run: node tests/e2e.cjs
'use strict';
const assert = require('assert');
const path = require('path');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('e2e: SKIPPED (no playwright)'); process.exit(process.env.REQUIRE_ALL ? 1 : 0); }
const fs = require('fs');
const { serve } = require('./lib/server.cjs');
let URL, srv;

async function newPage(browser, init) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: false });
  await ctx.route(u => !String(u).startsWith(URL.replace(/\/app\/www\/$/, '')), r => r.abort()); // nothing but the app itself
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto(URL);
  await page.waitForSelector('html[data-ready]');
  return { page, ctx, errors };
}
async function dragHandle(page, fromIdx, toIdx) {
  const handles = page.locator('#chapter-list .handle');
  const a = await handles.nth(fromIdx).boundingBox(), b = await handles.nth(toIdx).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const steps = 12, y0 = a.y + a.height / 2, y1 = b.y + b.height / 2 + (toIdx > fromIdx ? 10 : -10);
  for (let i = 1; i <= steps; i++) await page.mouse.move(a.x + a.width / 2, y0 + (y1 - y0) * i / steps);
  await page.mouse.up();
}
async function titles(page) { return page.$$eval('#chapter-list .ttl', els => els.map(e => e.textContent)); }
async function noSideScroll(page) {
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(w <= 390, 'page wider than the phone: ' + w);
}

(async () => {
  srv = await serve(path.join(__dirname, '..'));
  URL = srv.url + '/app/www/';
  const browser = await chromium.launch();
  let n = 0;
  try {
    // ---- writing a story: new story, chapters, moving between them
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.getByText('Every story starts with a blank page.').waitFor();
      await noSideScroll(page);
      await page.click('#new-story');
      await page.fill('#pt', 'The Lighthouse');
      await page.click('#pt-ok');
      await page.waitForSelector('#ch-body');
      await page.waitForFunction(() => document.activeElement.id === 'ch-body'); // the first chapter is ready to type in
      await page.fill('#ch-body', 'The storm came in at night.');
      await page.fill('#ch-title', 'Storm');
      await page.waitForFunction(() => document.querySelector('#wc').textContent === '6 words');
      await page.click('#next-new');
      await page.waitForSelector('#ch-title[placeholder="Chapter 2"]');
      await page.fill('#ch-body', 'Morning was quiet.');
      await page.click('#next-new');
      await page.waitForSelector('#ch-title[placeholder="Chapter 3"]');
      await page.fill('#ch-body', 'Third.');
      await page.fill('#ch-title', 'Shore');
      // bug: the picker kept "3. Chapter 3" after the title was typed / fixed: updated as she types
      assert.strictEqual(await page.$eval('#jump option:checked', o => o.textContent), '3. Shore');
      // jump with the chapter picker, then prev/next
      await page.selectOption('#jump', { index: 0 });
      await page.waitForFunction(() => document.querySelector('#ch-title').value === 'Storm');
      assert.strictEqual(await page.inputValue('#ch-body'), 'The storm came in at night.');
      await page.click('#next');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Morning was quiet.');
      assert.strictEqual(await page.getAttribute('#ch-title', 'placeholder'), 'Chapter 2');
      await page.click('#prev');
      await page.waitForFunction(() => document.querySelector('#ch-title').value === 'Storm');
      n++;

      // ---- chapters list: drag to reorder, the menu, delete + undo
      await page.click('a[aria-label="Back to chapters"]');
      await page.waitForSelector('#chapter-list');
      assert.deepStrictEqual(await titles(page), ['Storm', 'Chapter 2', 'Shore']);
      await noSideScroll(page);
      await dragHandle(page, 2, 0);
      assert.deepStrictEqual(await titles(page), ['Shore', 'Storm', 'Chapter 3']);
      await dragHandle(page, 0, 2);
      assert.deepStrictEqual(await titles(page), ['Storm', 'Chapter 2', 'Shore']);
      await page.click('[data-more]:nth-of-type(1) >> nth=0');
      await page.selectOption('#m-to', { value: '2' });
      assert.deepStrictEqual(await titles(page), ['Chapter 1', 'Shore', 'Storm']);
      await page.locator('[data-more]').nth(1).click();
      await page.click('#m-up');
      assert.deepStrictEqual(await titles(page), ['Shore', 'Chapter 2', 'Storm']);
      await page.locator('[data-more]').nth(0).click();
      await page.click('#m-del');
      assert.deepStrictEqual(await titles(page), ['Chapter 1', 'Storm']);
      await page.click('#toast button');
      assert.deepStrictEqual(await titles(page), ['Shore', 'Chapter 2', 'Storm']);
      await page.locator('[data-more]').nth(1).click();
      await page.click('#m-rename');
      await page.fill('#pt', 'Calm');
      await page.click('#pt-ok');
      assert.deepStrictEqual(await titles(page), ['Shore', 'Calm', 'Storm']);
      n++;

      // ---- characters
      await page.click('a.tab:has-text("Characters")');
      await page.click('#new-char');
      await page.fill('#pt', 'Mara');
      await page.click('#pt-ok');
      await page.waitForSelector('[data-f="look"]');
      assert.strictEqual(await page.inputValue('[data-f="role"]'), 'Main');
      await page.fill('[data-f="look"]', 'Red coat, grey eyes');
      await page.fill('[data-f="personality"]', 'Brave but secretive');
      await page.check('[data-ap]:nth-of-type(1) >> nth=0');
      await page.click('a[aria-label="Back"]');
      await page.waitForSelector('.charlink');
      assert.ok((await page.textContent('.charlink')).includes('Brave but secretive'));
      assert.ok((await page.textContent('.charlink')).includes('in 1 chapter'));
      await page.click('#new-char'); await page.fill('#pt', 'Old Tom'); await page.click('#pt-ok');
      await page.waitForSelector('[data-f="role"]');
      assert.strictEqual(await page.inputValue('[data-f="role"]'), 'Supporting');
      await page.click('a[aria-label="Back"]');
      await page.waitForSelector('h2.group:has-text("Supporting")');
      assert.deepStrictEqual(await page.$$eval('h2.group', els => els.map(e => e.textContent.replace(/\s*\(.*/, ''))), ['Main', 'Supporting']);
      // in the writing screen: who's in this chapter
      await page.click('a.tab:has-text("Chapters")');
      await page.click('.chapter-link >> nth=0');
      await page.waitForSelector('#cast .badge');
      await page.click('#cast');
      await page.check('[data-ch]:nth-of-type(1) >> nth=1');
      await page.click('[data-peek] >> nth=0');
      await page.getByText('Red coat, grey eyes').waitFor();
      await page.click('#pk-back');
      await page.click('#sheet [data-close] >> nth=-1');
      assert.strictEqual(await page.textContent('#cast .badge'), '2');
      n++;

      // ---- notes for autopilot (from the writing screen, then back to it)
      const editorHash = await page.evaluate(() => location.hash);
      await page.click('a[aria-label="Notes for autopilot"]');
      await page.click('[data-tag="Feature"]');
      await page.fill('#note-text', 'A word goal for each chapter');
      await page.click('#note-save');
      await page.getByText('A word goal for each chapter').waitFor();
      assert.ok((await page.textContent('.note')).includes('Not sent yet'));
      const note = await page.evaluate(() => InaraTest.state().notes[0]);
      assert.strictEqual(note.tag, 'Feature');
      assert.strictEqual(note.where, editorHash);
      await page.click('a[aria-label="Back"]');
      await page.waitForSelector('#ch-body');
      n++;

      // ---- details, settings, persistence across a restart
      await page.click('a[aria-label="Back to chapters"]');
      await page.click('a.tab:has-text("Details")');
      await page.fill('[data-f="genre"]', 'Mystery');
      await page.fill('[data-f="blurb"]', 'A keeper finds a letter.');
      await page.goto(URL + '#/settings');
      await page.click('[data-theme="dark"]');
      assert.strictEqual(await page.getAttribute('html', 'data-theme'), 'dark');
      await page.fill('#size', '22');
      await page.dispatchEvent('#size', 'input');
      await page.evaluate(() => InaraSaveNow());
      await page.reload(); await page.waitForSelector('html[data-ready]');
      assert.strictEqual(await page.getAttribute('html', 'data-theme'), 'dark');
      await page.goto(URL + '#/');
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.waitForSelector('.card');
      const card = await page.textContent('.card');
      assert.ok(card.includes('The Lighthouse') && card.includes('Mystery') && card.includes('3 chapters') && card.includes('10 words'), card);
      const st = await page.evaluate(() => InaraTest.state());
      assert.strictEqual(st.settings.size, 22);
      assert.deepStrictEqual(st.stories[0].chapters.map(c => c.title), ['Shore', 'Calm', 'Storm']);
      assert.strictEqual(st.stories[0].characters.length, 2);
      n++;

      // ---- Back (closes a pop-up first, then goes up a screen)
      await page.click('.card');
      await page.click('.chapter-link >> nth=0');
      await page.waitForSelector('#ch-body');
      await page.click('#cast');
      assert.strictEqual(await page.evaluate(() => InaraBack()), true); // closes the pop-up first
      assert.strictEqual(await page.$('#sheet.open'), null);
      assert.strictEqual(await page.evaluate(() => InaraBack()), true);
      await page.waitForSelector('#chapter-list');
      assert.strictEqual(await page.evaluate(() => InaraBack()), true);
      await page.waitForSelector('#new-story');
      assert.strictEqual(await page.evaluate(() => InaraBack()), false); // library: leave the app
      n++;

      // ---- delete the story, restore it
      await page.click('.card');
      await page.click('a.tab:has-text("Details")');
      await page.click('#del-story');
      await page.click('#sheet .btn.danger');
      await page.getByText('Every story starts with a blank page.').waitFor();
      await page.click('a[href="#/deleted"]');
      await page.click('[data-restore]');
      await page.waitForSelector('#chapter-list');
      n++;
      assert.deepStrictEqual(errors, []);
      await ctx.close();
    }

    // ---- backups: the share sheet gets one file with her notes first; status Sent; cancelled = not sent
    {
      const { page, ctx, errors } = await newPage(browser, () => {
        window.__shared = []; window.__cancel = false;
        navigator.canShare = d => !!(d && d.files && d.files.length);
        navigator.share = async d => {
          if (window.__cancel) { const e = new Error('cancel'); e.name = 'AbortError'; throw e; }
          window.__shared.push({ name: d.files[0].name, text: await d.files[0].text() });
        };
      });
      await page.click('#new-story'); await page.fill('#pt', 'Secret'); await page.click('#pt-ok');
      await page.fill('#ch-body', 'Private words.');
      await page.goto(URL + '#/notes');
      await page.fill('#note-text', 'Bigger buttons');
      await page.click('#note-save');
      assert.ok((await page.textContent('.note')).includes('Not sent yet'));
      await page.evaluate(() => { window.__cancel = true; });
      await page.click('#send-notes');
      await page.getByText('Not sent', { exact: true }).waitFor();
      assert.strictEqual(await page.evaluate(() => window.__shared.length), 0);
      await page.evaluate(() => { window.__cancel = false; });
      await page.click('#send-notes');
      await page.waitForFunction(() => document.querySelector('.note .status').textContent === 'Sent');
      const sent = await page.evaluate(() => window.__shared[0]);
      assert.ok(/^inara-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(sent.name), sent.name);
      const j = JSON.parse(sent.text);
      assert.strictEqual(j.app, 'Inara');
      assert.strictEqual(j.notes[0].text, 'Bigger buttons');
      assert.strictEqual(j.library.stories[0].chapters[0].body, 'Private words.');
      assert.ok(sent.text.indexOf('"notes"') < sent.text.indexOf('"library"'));
      // the library reminds her when notes wait or nothing was backed up for days
      await page.evaluate(() => { const s = InaraTest.state(); s.notes.unshift({ id: 'nx', at: new Date().toISOString(), where: '#/', tag: 'Idea', text: 'Later' }); });
      await page.goto(URL + '#/');
      await page.waitForSelector('#nudge-backup');
      assert.ok((await page.textContent('.warn')).includes('1 note'));
      await page.click('#nudge-backup');
      await page.waitForFunction(() => !document.querySelector('#nudge-backup'));
      // story export goes through the share sheet as text
      await page.click('.card'); await page.click('a.tab:has-text("Details")'); await page.click('#export');
      await page.waitForFunction(() => window.__shared.length === 3);
      const ex = await page.evaluate(() => window.__shared[2]);
      assert.strictEqual(ex.name, 'Secret.txt'); assert.ok(ex.text.includes('Private words.'));
      // restoring a backup file (with a copy of the current library kept first)
      await page.goto(URL + '#/settings');
      const other = JSON.stringify({ app: 'Inara', notes: [], library: { stories: [{ id: 'o1', title: 'From the backup', chapters: [{ id: 'c1', body: 'one two three' }] }] } });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#restore')]);
      await chooser.setFiles({ name: 'inara-backup.json', mimeType: 'application/json', buffer: Buffer.from(other) });
      await page.getByText('3 words').waitFor();
      await page.click('#sheet .btn.primary');
      await page.waitForSelector('.card');
      assert.ok((await page.textContent('.card')).includes('From the backup'));
      await page.goto(URL + '#/settings');
      await page.waitForSelector('[data-copy]');
      assert.ok((await page.textContent('#copies')).includes('before a restore'));
      await page.click('[data-copy]'); await page.click('#sheet .btn.primary');
      await page.waitForSelector('.card');
      assert.ok((await page.textContent('.card')).includes('Secret'));
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- saved in IndexedDB; a new day keeps yesterday's version as an earlier copy
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Day one'); await page.click('#pt-ok');
      await page.fill('#ch-body', 'Monday words.');
      await page.evaluate(() => InaraSaveNow());
      // pretend that save was yesterday
      await page.evaluate(() => new Promise(res => {
        const r = indexedDB.open('inara', 1);
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'), st = t.objectStore('kv');
          const g = st.get('state'); g.onsuccess = () => { const v = g.result; v.at = Date.now() - 864e5; st.put(v, 'state'); };
          t.oncomplete = () => { r.result.close(); res(); }; };
      }));
      await page.fill('#ch-body', 'Tuesday words.');
      await page.evaluate(() => InaraSaveNow());
      const copies = await page.evaluate(() => InaraStore.list());
      assert.strictEqual(copies.length, 1);
      assert.ok(copies[0].name.startsWith('state-') && !copies[0].label.includes('('), JSON.stringify(copies));
      assert.ok((await page.evaluate(n => InaraStore.readCopy(n), copies[0].name)).includes('Monday words.'));
      await page.evaluate(() => InaraSaveNow());
      assert.strictEqual((await page.evaluate(() => InaraStore.list())).length, 1); // one per day
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('.chapter-link >> nth=0');
      assert.strictEqual(await page.inputValue('#ch-body'), 'Tuesday words.');
      assert.strictEqual(await page.evaluate(() => InaraStore.usingFallback()), false);
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- a damaged save doesn't break the app, and the damaged version is kept
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.evaluate(() => new Promise(res => {
        const r = indexedDB.open('inara', 1);
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put({ text: '{broken', at: Date.now() }, 'state');
          t.oncomplete = () => { r.result.close(); res(); }; };
      }));
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.getByText('Your saved stories couldn’t be opened.').waitFor();
      await page.click('#new-story'); await page.fill('#pt', 'New one'); await page.click('#pt-ok');
      await page.fill('#ch-body', 'Hello');
      await page.evaluate(() => InaraSaveNow());
      const copies = await page.evaluate(() => InaraStore.list());
      assert.ok(copies.some(c => c.label.includes('couldn’t be opened')), JSON.stringify(copies));
      const kept = copies.filter(c => c.name.includes('damaged'))[0].name;
      assert.strictEqual(await page.evaluate(n => InaraStore.readCopy(n), kept), '{broken');
      await page.goto(URL + '#/');
      await page.click('#carry-on'); await page.click('#sheet .btn.danger');
      await page.waitForFunction(() => !document.querySelector('#carry-on'));
      await page.reload(); await page.waitForSelector('html[data-ready]');
      assert.ok((await page.textContent('.card')).includes('New one'));
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- writing tools: find & replace (with undo), focus mode, goals, back where she was in each chapter
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Tools'); await page.click('#pt-ok');
      const long = Array.from({ length: 200 }, (_, i) => 'Line ' + i + ' of the sea.').join('\n');
      await page.fill('#ch-body', 'Anna walked. ' + long + '\nAnna stopped.');
      await page.click('#next-new');
      await page.waitForSelector('#ch-title[placeholder="Chapter 2"]');
      await page.fill('#ch-body', 'Then anna ran to Annabelle.');
      // find: count, per chapter, jump to a chapter with the match selected
      await page.click('#tools'); await page.click('#t-find');
      await page.fill('#fr-find', 'anna');
      await page.waitForFunction(() => document.querySelector('#fr-count').textContent === '4 matches in 2 chapters');
      await page.check('#fr-word');
      await page.waitForFunction(() => document.querySelector('#fr-count').textContent === '3 matches in 2 chapters');
      await page.click('[data-go] >> nth=0');
      await page.waitForFunction(() => document.querySelector('#ch-title').value === '' && document.querySelector('#ch-body').value.startsWith('Anna walked'));
      await page.waitForFunction(() => { const b = document.querySelector('#ch-body'); return document.activeElement === b && b.selectionStart === 0 && b.selectionEnd === 4; });
      // Next goes to the following match, even far down (scrolled into view), then on to the next chapter
      await page.click('#tools'); await page.click('#t-next');
      await page.waitForFunction(() => { const b = document.querySelector('#ch-body'); return b.value.slice(b.selectionStart, b.selectionEnd) === 'Anna' && b.selectionStart > 1000; });
      assert.ok(await page.evaluate(() => document.querySelector('#ch-body').scrollTop) > 500);
      await page.click('#tools'); await page.click('#t-next');
      await page.waitForFunction(() => document.querySelector('#ch-body').value.startsWith('Then'));
      // replace all, then undo
      await page.click('#tools'); await page.click('#t-find');
      await page.fill('#fr-repl', 'Ana');
      await page.click('#fr-all');
      await page.click('#sheet .btn.primary');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Then Ana ran to Annabelle.');
      assert.ok((await page.evaluate(() => InaraTest.state().stories[0].chapters[0].body)).startsWith('Ana walked.'));
      await page.click('#toast button');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Then anna ran to Annabelle.');
      assert.ok((await page.evaluate(() => InaraTest.state().stories[0].chapters[0].body)).startsWith('Anna walked.'));
      // goals: words per chapter in the footer, words today, goal reached
      const soFar = await page.evaluate(() => InaraTest.state().settings.today.words);
      assert.ok(soFar > 1000, String(soFar)); // everything typed today counts
      await page.click('#tools');
      await page.fill('#t-cgoal', '1500');
      await page.fill('#t-dgoal', String(soFar + 5));
      await page.click('#t-done');
      await page.waitForFunction(() => document.querySelector('#wc').textContent === '5 / 1,500 words');
      await page.focus('#ch-body'); await page.evaluate(() => { const b = document.querySelector('#ch-body'); b.setSelectionRange(b.value.length, b.value.length); });
      await page.type('#ch-body', ' One two three four five six', { delay: 5 });
      await page.getByText('Daily goal reached', { exact: false }).waitFor();
      await page.click('#tools');
      assert.ok((await page.textContent('#sheet')).includes('of ' + (soFar + 5).toLocaleString('en') + ' ✓'));
      await page.click('#t-done');
      // focus mode hides the bars; Done brings them back; it stays on across chapters
      await page.click('#tools'); await page.click('#t-focus');
      assert.strictEqual(await page.isVisible('#prev'), false);
      assert.strictEqual(await page.isVisible('header.top'), false);
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('.chapter-link >> nth=0');
      await page.waitForSelector('#unfocus', { state: 'visible' });
      assert.strictEqual(await page.isVisible('#next'), false);
      await page.click('#unfocus');
      assert.strictEqual(await page.isVisible('#prev'), true);
      // scroll + cursor are kept per chapter (also after a restart)
      await page.evaluate(() => { const b = document.querySelector('#ch-body'); b.setSelectionRange(2000, 2000); b.scrollTop = 900; b.dispatchEvent(new Event('scroll')); });
      await page.click('#next');
      await page.waitForFunction(() => document.querySelector('#ch-body').value.startsWith('Then'));
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('.chapter-link >> nth=0');
      await page.waitForFunction(() => { const b = document.querySelector('#ch-body'); return b && b.scrollTop > 800 && b.selectionStart === 2000; });
      // the goals and today's words were saved
      const st = await page.evaluate(() => InaraTest.state());
      assert.strictEqual(st.stories[0].chapterGoal, 1500); assert.strictEqual(st.settings.dailyGoal, soFar + 5);
      assert.ok(st.settings.today.words >= soFar + 6, soFar + ' ' + JSON.stringify(st.settings.today));
      await noSideScroll(page);
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- organising: chapter notes, duplicate, split at the cursor (undo), join (undo), story status + cover
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Organised'); await page.click('#pt-ok');
      await page.fill('#ch-title', 'Opening');
      await page.fill('#ch-body', 'Part one.\n\nPart two.');
      // split where the cursor is
      await page.evaluate(() => { const b = document.querySelector('#ch-body'); b.focus(); b.setSelectionRange(11, 11); b.blur(); });
      await page.click('#tools'); await page.click('#t-split');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Part two.');
      assert.strictEqual(await page.getAttribute('#ch-title', 'placeholder'), 'Chapter 2');
      await page.click('#toast button'); // undo
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Part one.\n\nPart two.');
      assert.strictEqual(await page.evaluate(() => InaraTest.state().stories[0].chapters.length), 1);
      // split again, then notes on chapter 1 from the writing screen
      await page.evaluate(() => { const b = document.querySelector('#ch-body'); b.focus(); b.setSelectionRange(11, 11); b.blur(); });
      await page.click('#tools'); await page.click('#t-split');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Part two.');
      await page.click('#prev');
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Part one.');
      await page.click('#tools'); await page.click('#t-notes');
      await page.fill('#cn-text', 'Make the opening stronger');
      await page.click('#cn-done');
      // chapter list: notes marker, duplicate, join
      await page.click('a[aria-label="Back to chapters"]');
      await page.waitForSelector('#chapter-list');
      assert.ok((await page.textContent('#chapter-list li:nth-child(1) .meta')).includes('notes'));
      await page.click('[data-more] >> nth=0'); await page.click('#m-dup');
      await page.waitForFunction(() => document.querySelectorAll('#chapter-list li').length === 3);
      assert.deepStrictEqual(await titles(page), ['Opening', 'Opening (copy)', 'Chapter 3']);
      await page.click('[data-more] >> nth=1'); await page.click('#m-merge'); await page.click('#sheet .btn.primary');
      await page.waitForFunction(() => document.querySelectorAll('#chapter-list li').length === 2);
      assert.strictEqual(await page.evaluate(() => InaraTest.state().stories[0].chapters[1].body), 'Part one.\n\nPart two.');
      await page.click('#toast button');
      await page.waitForFunction(() => document.querySelectorAll('#chapter-list li').length === 3);
      assert.strictEqual(await page.evaluate(() => InaraTest.state().stories[0].chapters[2].body), 'Part two.');
      assert.strictEqual(await page.evaluate(() => InaraTest.state().stories[0].trash.length), 0);
      // story status + cover colour show on the library
      await page.click('a.tab:has-text("Details")');
      await page.selectOption('#d-status', 'Ongoing');
      await page.click('[data-cover="teal"]');
      assert.strictEqual(await page.getAttribute('[data-cover="teal"]', 'aria-checked'), 'true');
      await page.evaluate(() => InaraSaveNow());
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.goto(URL + '#/');
      assert.ok((await page.textContent('.card')).includes('Ongoing'));
      assert.ok(((await page.getAttribute('.card', 'style')) || '').includes('#4E8C8A'));
      await noSideScroll(page);
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- characters: also-called names found in the text, relationships, the who's-in-which-chapter table
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Cast'); await page.click('#pt-ok');
      await page.fill('#ch-body', 'Mara met Bee at the gate.');
      await page.click('#next-new'); await page.waitForSelector('#ch-title[placeholder="Chapter 2"]');
      await page.fill('#ch-body', 'Nobody came.');
      for (const name of ['Mara', 'Ben']) {
        await page.goto(URL + '#/'); await page.click('.card'); await page.click('a.tab:has-text("Characters")');
        await page.click('#new-char'); await page.fill('#pt', name); await page.click('#pt-ok');
        await page.waitForSelector('[data-f="aka"]');
      }
      await page.fill('[data-f="aka"]', 'Bee');
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('.chapter-link >> nth=0');
      await page.click('#cast');
      assert.ok((await page.textContent('#sheet .warn')).includes('Mara, Ben'));
      await page.click('#tick-named');
      await page.waitForFunction(() => !document.querySelector('#sheet .warn') && document.querySelectorAll('#sheet [data-ch]:checked').length === 2);
      assert.strictEqual(await page.textContent('#cast .badge'), '2');
      await page.click('#sheet button[data-close]');
      // a photo from her library: cropped, shrunk to a JPEG, shown instead of the initial
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('a.tab:has-text("Characters")');
      await page.click('a.charlink:has-text("Ben")');
      const [pc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#photo')]);
      await pc.setFiles(path.join(__dirname, '..', 'app', 'www', 'icons', 'icon-512.png'));
      await page.waitForSelector('.char-head img.avatar');
      const photo = await page.evaluate(() => InaraTest.state().stories[0].characters.find(c => c.name === 'Ben').photo);
      assert.ok(photo.startsWith('data:image/jpeg;base64,') && photo.length < 150000, String(photo).slice(0, 40));
      await page.click('#photo'); await page.click('#sheet .btn.danger');
      await page.waitForSelector('.char-head span.avatar');
      // relationship from Mara's page, seen from Ben's side and in the quick look
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('a.tab:has-text("Characters")');
      await page.click('a.charlink:has-text("Mara")');
      await page.click('#add-link'); await page.fill('#lk-label', 'older sister'); await page.click('#lk-ok');
      await page.waitForFunction(() => document.querySelector('#links').textContent.includes('older sister'));
      await page.click('#links a.charlink');
      await page.waitForFunction(() => document.querySelector('header h1').textContent === 'Ben');
      assert.ok((await page.textContent('#links')).includes('Mara: older sister'));
      // the table: tick Ben into chapter 2, untick Mara from chapter 1
      await page.goto(URL + '#/'); await page.click('.card'); await page.click('a.tab:has-text("Characters")');
      await page.click('a:has-text("Who’s in which chapter")');
      await page.waitForSelector('table.grid');
      const ben = await page.evaluate(() => InaraTest.state().stories[0].characters.find(c => c.name === 'Ben').id);
      const cids = await page.evaluate(() => InaraTest.state().stories[0].chapters.map(c => c.id));
      await page.click(`.cell[data-p="${ben}"][data-c="${cids[1]}"]`);
      await page.waitForFunction(([p, c]) => document.querySelector(`.cell[data-p="${p}"][data-c="${c}"]`).getAttribute('aria-pressed') === 'true', [ben, cids[1]]);
      assert.deepStrictEqual(await page.evaluate(b => InaraTest.state().stories[0].characters.find(c => c.id === b).chapters.length, ben), 2);
      await noSideScroll(page);
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- bringing in a story from a text file
    {
      const { page, ctx, errors } = await newPage(browser);
      const txt = 'Moonlight\n\nChapter 1: Arrival\nShe came at night.\n\nChapter 2\nMorning.\n';
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#import')]);
      await chooser.setFiles({ name: 'Moonlight.txt', mimeType: 'text/plain', buffer: Buffer.from(txt) });
      assert.ok((await page.textContent('#pt-hint')).includes('Found 2 chapters (5 words)'));
      assert.strictEqual(await page.inputValue('#pt'), 'Moonlight');
      await page.click('#pt-ok');
      await page.waitForSelector('#chapter-list');
      assert.deepStrictEqual(await titles(page), ['Arrival', 'Chapter 2']);
      await page.click('.chapter-link >> nth=1');
      await page.waitForFunction(() => document.querySelector('#ch-body') && document.querySelector('#ch-body').value === 'Morning.');
      // a binary file is refused with a hint
      await page.goto(URL + '#/');
      const [ch2] = await Promise.all([page.waitForEvent('filechooser'), page.click('#import')]);
      await ch2.setFiles({ name: 'story.docx', mimeType: 'application/octet-stream', buffer: Buffer.from([80, 75, 3, 4, 0, 1, 2, 3]) });
      await page.getByText('save it as plain text', { exact: false }).waitFor();
      // a Windows (not UTF-8) text file keeps its curly quotes and accents
      const [ch3] = await Promise.all([page.waitForEvent('filechooser'), page.click('#import')]);
      await ch3.setFiles({ name: 'Cafe.txt', mimeType: 'text/plain', buffer: Buffer.from([0x93, 0x43, 0x61, 0x66, 0xE9, 0x94, 0x20, 0x73, 0x68, 0x65, 0x20, 0x73, 0x61, 0x69, 0x64, 0x2E]) });
      await page.click('#pt-ok');
      await page.waitForSelector('#chapter-list');
      assert.strictEqual(await page.evaluate(() => InaraTest.state().stories[0].chapters[0].body), '“Café” she said.');
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- the library can be sorted by title or status (remembered)
    {
      const { page, ctx, errors } = await newPage(browser);
      for (const [t, st] of [['beta', 'Complete'], ['Alpha', ''], ['gamma', 'Ongoing'], ['Delta 10', 'On hold']]) {
        await page.goto(URL + '#/'); await page.click('#new-story'); await page.fill('#pt', t); await page.click('#pt-ok');
        await page.waitForSelector('#ch-body');
        await page.evaluate(([title, status]) => { InaraTest.state().stories.find(s => s.title === title).status = status; }, [t, st]);
      }
      await page.goto(URL + '#/');
      const order = () => page.$$eval('.card-title', els => els.map(e => e.textContent));
      assert.deepStrictEqual(await order(), ['Delta 10', 'gamma', 'Alpha', 'beta']);
      await page.selectOption('#sort', 'title');
      await page.waitForFunction(() => document.querySelector('.card-title').textContent === 'Alpha');
      assert.deepStrictEqual(await order(), ['Alpha', 'beta', 'Delta 10', 'gamma']);
      await page.selectOption('#sort', 'status');
      await page.waitForFunction(() => document.querySelector('.card-title').textContent === 'gamma');
      assert.deepStrictEqual(await order(), ['gamma', 'Alpha', 'Delta 10', 'beta']);
      await page.reload(); await page.waitForSelector('html[data-ready]');
      assert.strictEqual(await page.inputValue('#sort'), 'status');
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- storage trouble never loses her writing (review 2026-12-02)
    {
      const faults = () => {
        window.__f = { drop: 0, failPut: null, openThrows: 0 };
        const tx = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function () { if (window.__f.drop > 0) { window.__f.drop--; this.close(); } return tx.apply(this, arguments); };
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (v, k) {
          if (window.__f.failPut && window.__f.failPut.test(String(k))) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
          return put.apply(this, arguments);
        };
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function () { if (window.__f.openThrows > 0) { window.__f.openThrows--; throw new Error('open failed'); } return open.apply(this, arguments); };
      };
      const { page, ctx, errors } = await newPage(browser, faults);
      await page.click('#new-story'); await page.fill('#pt', 'Kept'); await page.click('#pt-ok');
      await page.fill('#ch-body', 'First words.');
      assert.strictEqual(await page.evaluate(() => InaraSaveNow()), '');
      // bug: iPhone dropped the database connection while in the background; every later save failed until a relaunch
      await page.evaluate(() => { window.__f.drop = 1; });
      await page.fill('#ch-body', 'After the connection dropped.');
      assert.strictEqual(await page.evaluate(() => InaraSaveNow()), '');
      assert.strictEqual(await page.textContent('#saved'), 'Saved');
      // bug: a failed save showed a 2.6 s toast, then "Saving…", and leaving the app didn't try again
      await page.evaluate(() => { window.__f.failPut = /^state$/; });
      await page.fill('#ch-body', 'Written while the phone was full.');
      assert.ok(await page.evaluate(() => InaraSaveNow()));
      assert.strictEqual(await page.textContent('#saved'), 'Not saved');
      assert.strictEqual(await page.evaluate(() => InaraDirty()), true);
      await page.click('#tools'); await page.click('#t-focus'); // focus mode hides the footer: Done says it instead
      assert.strictEqual(await page.textContent('#unfocus'), 'Not saved');
      await page.evaluate(() => { window.__f.failPut = null; });
      await page.waitForFunction(() => document.querySelector('#saved').textContent === 'Saved', null, { timeout: 10000 }); // retried by itself
      assert.strictEqual(await page.textContent('#unfocus'), 'Done');
      await page.click('#unfocus');
      assert.strictEqual(await page.evaluate(() => InaraDirty()), false);
      // bug: a restore went ahead although the copy of the current library couldn't be kept
      await page.goto(URL + '#/settings');
      await page.evaluate(() => { window.__f.failPut = /^copy:/; });
      const other = JSON.stringify({ app: 'Inara', notes: [], library: { stories: [{ id: 'o1', title: 'Other', chapters: [{ id: 'c1', body: 'x' }] }] } });
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#restore')]);
      await chooser.setFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(other) });
      await page.click('#sheet .btn.primary');
      await page.getByText('Nothing was replaced', { exact: false }).waitFor();
      await page.evaluate(() => { window.__f.failPut = null; });
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.goto(URL + '#/');
      assert.ok((await page.textContent('.card')).includes('Kept'));
      assert.ok(!(await page.textContent('main')).includes('Other'));
      // bug: pruning deleted copies kept before a restore / of damaged data after 14 days (only daily copies go)
      await page.evaluate(() => new Promise(res => {
        const r = indexedDB.open('inara', 1);
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'), st = t.objectStore('kv');
          st.put({ text: 'old daily', at: 1 }, 'copy:state-2020-01-01');
          st.put({ text: 'old tagged', at: 1 }, 'copy:state-2020-01-01-before-restore');
          const g = st.get('state'); g.onsuccess = () => { const v = g.result; v.at = Date.now() - 864e5; st.put(v, 'state'); };
          t.oncomplete = () => { r.result.close(); res(); }; };
      }));
      await page.click('.card'); await page.click('.chapter-link >> nth=0');
      await page.fill('#ch-body', 'A new day.');
      assert.strictEqual(await page.evaluate(() => InaraSaveNow()), '');
      const names = (await page.evaluate(() => InaraStore.list())).map(c => c.name);
      assert.ok(names.includes('state-2020-01-01-before-restore'), JSON.stringify(names));
      assert.ok(!names.includes('state-2020-01-01'), JSON.stringify(names));
      assert.deepStrictEqual(errors.filter(e => !/QuotaExceededError: full/.test(e)), []); // the injected fault itself
      n++;
      await ctx.close();

      // bug: a library an older version saved to localStorage silently replaced the real one / fixed: kept as a copy
      const f = await newPage(browser);
      await f.page.click('#new-story'); await f.page.fill('#pt', 'My Novel'); await f.page.click('#pt-ok');
      await f.page.fill('#ch-body', 'Precious words.');
      assert.strictEqual(await f.page.evaluate(() => InaraSaveNow()), '');
      await f.page.evaluate(() => localStorage.setItem('inara.v1:state', JSON.stringify({ text: JSON.stringify({ stories: [] }), at: Date.now() + 60000 })));
      await f.page.reload(); await f.page.waitForSelector('html[data-ready]');
      await f.page.goto(URL + '#/');
      assert.ok((await f.page.textContent('.card')).includes('My Novel'));
      assert.strictEqual(await f.page.evaluate(() => localStorage.getItem('inara.v1:state')), null);
      assert.ok((await f.page.evaluate(() => InaraStore.list())).some(c => c.label.includes('found in older storage')));
      // tagged copies can be deleted from Settings (daily ones can't: they expire by themselves)
      await f.page.goto(URL + '#/settings');
      await f.page.waitForSelector('[data-delcopy]');
      await f.page.click('[data-delcopy]'); await f.page.click('#sheet .btn.danger');
      await f.page.getByText('Copy deleted').waitFor();
      assert.ok(!(await f.page.evaluate(() => InaraStore.list())).some(c => c.label.includes('found in older storage')));
      assert.deepStrictEqual(f.errors, []);
      await f.ctx.close();

      // bug: if the database didn't open once, the app silently used localStorage and showed an empty library
      const b = await newPage(browser, faults);
      await b.page.click('#new-story'); await b.page.fill('#pt', 'Still here'); await b.page.click('#pt-ok');
      await b.page.fill('#ch-body', 'Words.');
      assert.strictEqual(await b.page.evaluate(() => InaraSaveNow()), '');
      await b.page.evaluate(() => { sessionStorage.setItem('openThrows', '2'); });
      await b.page.addInitScript(() => { window.__f.openThrows = +(sessionStorage.getItem('openThrows') || 0); sessionStorage.removeItem('openThrows'); });
      await b.page.reload(); await b.page.waitForSelector('html[data-ready]');
      await b.page.goto(URL + '#/');
      assert.ok((await b.page.textContent('.card')).includes('Still here')); // tried again
      assert.strictEqual(await b.page.evaluate(() => InaraStore.usingFallback()), false);
      await b.page.evaluate(() => { sessionStorage.setItem('openThrows', '9'); });
      await b.page.reload(); await b.page.waitForSelector('html[data-ready]');
      await b.page.getByText('Your saved stories couldn’t be opened.').waitFor(); // warned, not an empty library
      assert.strictEqual(await b.page.evaluate(() => InaraStore.usingFallback()), false);
      await b.page.evaluate(() => { window.__f.openThrows = 0; });
      await b.page.reload(); await b.page.waitForSelector('html[data-ready]');
      assert.ok((await b.page.textContent('.card')).includes('Still here'));
      assert.deepStrictEqual(b.errors, []);
      n++;
      await b.ctx.close();
    }

    // ---- a backup whose share sheet failed isn't marked as sent
    {
      const { page, ctx, errors } = await newPage(browser, () => {
        navigator.canShare = d => !!(d && d.files && d.files.length);
        navigator.share = async () => { throw new TypeError('share failed'); };
      });
      await page.goto(URL + '#/notes');
      await page.fill('#note-text', 'A note');
      await page.click('#note-save');
      await page.click('#send-notes');
      await page.getByText('Not marked as sent', { exact: false }).waitFor();
      assert.ok((await page.textContent('.note .status')).includes('Not sent yet'));
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- Home Screen app: opens without internet, and updates itself
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.click('#new-story'); await page.fill('#pt', 'Offline story'); await page.click('#pt-ok');
      await page.evaluate(() => InaraSaveNow());
      await ctx.setOffline(true);
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.goto(URL + '#/');
      assert.ok((await page.textContent('.card')).includes('Offline story'));
      await ctx.setOffline(false);
      // a new version is published
      const root = path.join(__dirname, '..', 'app', 'www');
      srv.overrides['/app/www/version.js'] = fs.readFileSync(path.join(root, 'version.js'), 'utf8').replace(/INARA_VERSION = '[^']*'/, "INARA_VERSION = '9.9.9'");
      srv.overrides['/app/www/sw.js'] = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace(/var VERSION = '[^']*'/, "var VERSION = '9.9.9'");
      await page.goto(URL + '#/settings');
      assert.ok((await page.textContent('main')).includes('Updates arrive by themselves'));
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
      await page.waitForSelector('#up-now', { timeout: 15000 });
      await page.click('#up-now');
      await page.getByText('Inara was updated to 9.9.9').waitFor({ timeout: 15000 });
      await page.goto(URL + '#/');
      assert.ok((await page.textContent('.card')).includes('Offline story')); // her stories are untouched
      delete srv.overrides['/app/www/version.js']; delete srv.overrides['/app/www/sw.js'];
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- parts: headings that group chapters; drag a chapter into another part; remove + undo; the chapter picker
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Parted'); await page.click('#pt-ok');
      await page.waitForSelector('#ch-body');
      for (const w of ['One.', 'Two.', 'Three.', 'Four.']) {
        await page.fill('#ch-body', w);
        if (w !== 'Four.') { await page.click('#next-new'); await page.waitForFunction(() => document.querySelector('#ch-body').value === ''); }
      }
      await page.click('a[aria-label="Back to chapters"]');
      await page.waitForSelector('#chapter-list');
      assert.strictEqual(await page.locator('.part-head').count(), 0);
      await page.getByText('Start a part here').first().waitFor(); // the hint under the list
      // part 1 at chapter 1 (no name), part 2 "The Fall" at chapter 3
      await page.locator('[data-more]').nth(0).click(); await page.click('#m-part');
      await page.click('#pt-ok');
      await page.locator('[data-more]').nth(2).click(); await page.click('#m-part');
      await page.fill('#pt', 'The Fall'); await page.click('#pt-ok');
      const heads = () => page.$$eval('.part-head .part-ttl', els => els.map(e => e.textContent));
      const layout = () => page.$$eval('#chapter-list > li', els => els.map(e => e.matches('.part-head') ? '[' + e.querySelector('.part-ttl').textContent + ']' : e.querySelector('.ttl').textContent));
      assert.deepStrictEqual(await heads(), ['Part 1', 'The Fall']);
      assert.deepStrictEqual(await layout(), ['[Part 1]', 'Chapter 1', 'Chapter 2', '[The Fall]', 'Chapter 3', 'Chapter 4']);
      assert.ok((await page.textContent('.part-head')).includes('2 chapters'));
      await noSideScroll(page);
      // drag chapter 1 down past "The Fall": it joins that part
      await dragHandle(page, 0, 2);
      assert.deepStrictEqual(await layout(), ['[Part 1]', 'Chapter 1', '[The Fall]', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
      assert.ok((await page.textContent('#toast')).includes('Moved into “The Fall”'));
      // drag the last chapter of part 1 just below the heading after it: same place, other part; part 1 is then empty and goes
      await dragHandle(page, 0, 1);
      assert.deepStrictEqual(await layout(), ['[The Fall]', 'Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
      // the editor's chapter picker groups by part
      await page.click('.chapter-link >> nth=0');
      await page.waitForSelector('#ch-body');
      assert.deepStrictEqual(await page.$$eval('#jump optgroup', g => g.map(x => x.label)), ['The Fall']);
      await page.selectOption('#jump', { index: 3 });
      await page.waitForFunction(() => document.querySelector('#ch-body').value === 'Four.');
      await page.click('a[aria-label="Back to chapters"]');
      await page.waitForSelector('#chapter-list');
      // rename, remove the heading, undo
      await page.click('[data-part-more]'); await page.click('#pm-rename');
      await page.fill('#pt', 'Book One'); await page.click('#pt-ok');
      assert.deepStrictEqual(await heads(), ['Book One']);
      await page.click('[data-part-more]'); await page.click('#pm-del');
      assert.strictEqual(await page.locator('.part-head').count(), 0);
      await page.click('#toast button');
      assert.deepStrictEqual(await layout(), ['[Book One]', 'Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
      // it is saved: after a reload the part is still there
      await page.waitForSelector('#saved:has-text("Saved")', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await page.reload(); await page.waitForSelector('html[data-ready]');
      await page.waitForSelector('#chapter-list');
      assert.deepStrictEqual(await heads(), ['Book One']);
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- the World tab: add a place, tick chapters it's named in, change its kind, delete + undo
    {
      const { page, ctx, errors } = await newPage(browser);
      await page.click('#new-story'); await page.fill('#pt', 'Harbour'); await page.click('#pt-ok');
      await page.waitForSelector('#ch-body');
      await page.fill('#ch-body', 'Rain over the Lighthouse at night.');
      await page.click('#next-new'); await page.waitForFunction(() => document.querySelector('#ch-body').value === '');
      await page.fill('#ch-body', 'No one went there.');
      await page.click('a[aria-label="Back to chapters"]');
      await page.click('a.tab:has-text("World")');
      await page.getByText('Keep the places, things, groups').waitFor();
      await noSideScroll(page);
      await page.click('#new-world');
      await page.click('[data-kind="Thing"]');
      assert.strictEqual(await page.getAttribute('[data-kind="Thing"]', 'aria-checked'), 'true');
      await page.click('[data-kind="Place"]');
      await page.click('#pt-ok'); // empty name: nothing happens
      assert.ok(await page.isVisible('#pt'));
      await page.fill('#pt', 'Lighthouse'); await page.click('#pt-ok');
      await page.waitForSelector('[data-w="about"]');
      await page.fill('[data-w="about"]', 'White tower on the rocks');
      assert.strictEqual(await page.locator('[data-win]').count(), 2);
      assert.ok((await page.textContent('#named')).includes('Named in 1 chapter'));
      await page.click('#tick-named');
      assert.ok(await page.isChecked('[data-win] >> nth=0'));
      assert.ok(!(await page.isChecked('[data-win] >> nth=1')));
      await page.selectOption('[data-w="kind"]', 'Thing');
      assert.strictEqual(await page.textContent('#w-del'), 'Delete thing');
      await page.click('a[aria-label="Back"]');
      await page.waitForSelector('li.world');
      assert.ok((await page.textContent('h2.group')).includes('Things'));
      assert.ok((await page.textContent('li.world')).includes('White tower on the rocks · in 1 chapter'));
      await page.click('li.world a');
      await page.click('#w-del');
      await page.waitForSelector('#new-world');
      assert.strictEqual(await page.locator('li.world').count(), 0);
      await page.click('#toast button');
      await page.waitForSelector('li.world');
      // while writing: the ☺ sheet lists the world too, offers what the chapter names, and shows its details
      await page.click('a.tab:has-text("World")'); await page.waitForSelector('#new-world');
      await page.click('#new-world'); await page.fill('#pt', 'Harbour Inn'); await page.click('#pt-ok');
      await page.waitForSelector('[data-w="about"]'); await page.fill('[data-w="about"]', 'Smells of smoke');
      await page.click('a[aria-label="Back"]'); await page.waitForSelector('li.world');
      await page.click('a.tab:has-text("Chapters")'); await page.click('.chapter-link >> nth=1'); await page.waitForSelector('#ch-body');
      await page.fill('#ch-body', 'No one went there. Then the Harbour Inn burned.');
      await page.click('#cast');
      await page.getByText('Who and what is in this chapter?').waitFor();
      assert.ok((await page.textContent('#sheet .warn')).includes('Harbour Inn'));
      await page.click('#tick-named');
      assert.deepStrictEqual(await page.$$eval('[data-wc]', els => els.map(e => e.checked)), [false, true]); // Lighthouse (not named here), Harbour Inn
      await page.click('[data-wpeek] >> nth=1');
      await page.getByText('Smells of smoke').waitFor();
      await page.click('#pk-back');
      await page.click('[data-wc] >> nth=0'); // tick the lighthouse by hand
      await page.click('#sheet [data-close]');
      await page.click('a[aria-label="Back to chapters"]'); await page.click('a.tab:has-text("World")');
      await page.waitForSelector('li.world');
      assert.deepStrictEqual(await page.$$eval('li.world .meta', els => els.map(e => /in (\d+) chapter/.exec(e.textContent)[1])), ['1', '2']); // Places (Harbour Inn), then Things (Lighthouse)
      // bug: Back from the "Who's in which chapter" table went to the library / fixed: to Characters
      await page.goto(page.url().replace(/\/world$/, '/grid')); await page.waitForSelector('main');
      assert.ok(await page.evaluate(() => window.InaraBack()));
      await page.waitForSelector('#new-char');
      await page.click('a.tab:has-text("World")'); await page.waitForSelector('li.world');
      // the back gesture from an entry goes to the World list
      await page.click('li.world a'); await page.waitForSelector('[data-w="name"]');
      assert.ok(await page.evaluate(() => window.InaraBack()));
      await page.waitForSelector('#new-world');
      assert.deepStrictEqual(errors, []);
      n++;
      await ctx.close();
    }

    // ---- every file the app uses is kept for offline use (sw.js FILES matches app/www)
    {
      const root = path.join(__dirname, '..', 'app', 'www');
      const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
      const listed = JSON.parse(sw.match(/var FILES = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));
      const have = [];
      (function walk(d, rel) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), r = rel ? rel + '/' + f : f; if (fs.statSync(p).isDirectory()) walk(p, r); else if (r !== 'sw.js') have.push(r); } })(root, '');
      assert.deepStrictEqual(listed.filter(f => f !== './').sort(), have.sort(), 'run node tools/release.cjs');
      const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
      for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) assert.ok(listed.includes(m[1]), m[1] + ' is not in sw.js FILES');
      n++;
    }
  } finally {
    await browser.close();
    srv.close();
  }
  console.log('e2e: ' + n + ' tests passed');
})().catch(e => { console.error(e); process.exit(1); });
