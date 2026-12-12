// Unit tests for app/www/core.js (stories, chapters, characters, notes, loading). Run: node tests/unit.cjs
'use strict';
const assert = require('assert');
const C = require('../app/www/core.js');
let n = 0;
function t(name, fn) { fn(); n++; }

t('new story starts with one chapter and goes first', () => {
  const st = C.defaults();
  const a = C.addStory(st, 'First');
  const b = C.addStory(st, '  ');
  assert.strictEqual(st.stories[0], b);
  assert.strictEqual(b.title, 'Untitled story');
  assert.strictEqual(a.chapters.length, 1);
  assert.strictEqual(C.chapterLabel(a, a.chapters[0]), 'Chapter 1');
});

t('chapters: add at end or after one, move, neighbours', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const c1 = s.chapters[0], c2 = C.addChapter(s, 'Two'), c3 = C.addChapter(s, 'Three');
  const c15 = C.addChapter(s, 'One and a half', c1.id);
  assert.deepStrictEqual(s.chapters.map(c => c.title), ['', 'One and a half', 'Two', 'Three']);
  assert.ok(C.moveChapter(s, 3, 0));
  assert.deepStrictEqual(s.chapters.map(c => c.title), ['Three', '', 'One and a half', 'Two']);
  assert.strictEqual(C.chapterLabel(s, c1), 'Chapter 2'); // untitled chapters are named by where they sit now
  assert.ok(!C.moveChapter(s, 1, 1));
  assert.ok(!C.moveChapter(s, 9, 0));
  assert.ok(C.moveChapter(s, 0, 99)); // past the end = last
  assert.strictEqual(s.chapters[3], c3);
  const nb = C.neighbours(s, c15.id);
  assert.strictEqual(nb.prev, c1); assert.strictEqual(nb.next, c2); assert.strictEqual(nb.index, 1);
  assert.strictEqual(C.neighbours(s, s.chapters[0].id).prev, null);
  assert.strictEqual(C.neighbours(s, c3.id).next, null);
});

t('deleting a chapter keeps it in the trash and restores it to its place', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const c2 = C.addChapter(s, 'Two'); C.addChapter(s, 'Three');
  const p = C.addCharacter(s, 'Ana'); C.setAppears(s, p.id, c2.id, true);
  C.updateChapter(s, c2.id, { body: 'Hello there' });
  assert.ok(C.deleteChapter(s, c2.id));
  assert.strictEqual(s.chapters.length, 2);
  assert.deepStrictEqual(p.chapters, []);
  const kept = C.validate(JSON.parse(JSON.stringify(st))); // the trash (and who was in the chapter) survives a reload
  assert.deepStrictEqual(kept.stories[0].trash[0].cast, [p.id]);
  const r = C.restoreFromTrash(s, c2.id);
  assert.deepStrictEqual(p.chapters, [c2.id]); // Undo brings back who was in it
  assert.strictEqual(r.kind, 'chapter');
  assert.strictEqual(s.chapters[1].body, 'Hello there');
  assert.strictEqual(s.trash.length, 0);
});

t('word counts ignore dashes and punctuation-only bits', () => {
  assert.strictEqual(C.wordCount(''), 0);
  assert.strictEqual(C.wordCount('  Hello,   world! \n\n It\'s me — Kris.'), 5);
  assert.strictEqual(C.wordCount('... --- !!!'), 0);
  assert.strictEqual(C.wordCount('Mahal kita, anak.'), 3);
  assert.strictEqual(C.wordCount('café naïve'), 2);
});

t('characters: groups by role, move within role, appears-in, delete and restore', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const a = C.addCharacter(s, 'Ana', 'Main'), b = C.addCharacter(s, 'Ben', 'Minor'), c = C.addCharacter(s, 'Cy', 'Main');
  assert.deepStrictEqual(C.groupedCharacters(s).map(g => g.role + ':' + g.list.map(x => x.name).join(',')), ['Main:Ana,Cy', 'Minor:Ben']);
  assert.ok(C.moveCharacter(s, c.id, -1));
  assert.deepStrictEqual(C.groupedCharacters(s)[0].list.map(x => x.name), ['Cy', 'Ana']);
  assert.ok(!C.moveCharacter(s, c.id, -1));
  assert.ok(!C.moveCharacter(s, b.id, 1));
  const ch = s.chapters[0];
  assert.ok(C.setAppears(s, a.id, ch.id, true));
  assert.ok(!C.setAppears(s, a.id, ch.id, true));
  assert.ok(!C.setAppears(s, a.id, 'nope', true));
  assert.deepStrictEqual(C.charactersIn(s, ch.id).map(x => x.name), ['Ana']);
  C.updateCharacter(s, a.id, { role: 'Villain', look: 'Tall' });
  assert.strictEqual(a.role, 'Main'); assert.strictEqual(a.look, 'Tall');
  C.updateCharacter(s, a.id, { role: 'Supporting' });
  assert.strictEqual(a.role, 'Supporting');
  assert.ok(C.deleteCharacter(s, a.id));
  C.deleteChapter(s, ch.id);
  C.restoreFromTrash(s, a.id); // the chapter she was in is gone now: the link is dropped
  assert.deepStrictEqual(C.findCharacter(s, a.id).chapters, []);
});

t('long texts are never cut', () => {
  const st = C.defaults(), s = C.addStory(st, 'S'), p = C.addCharacter(s, 'Ana');
  s.blurb = 'x'.repeat(50000);
  C.updateCharacter(s, p.id, { backstory: 'y'.repeat(50000) });
  const v = C.validate(JSON.parse(JSON.stringify(st)));
  assert.strictEqual(v.stories[0].blurb.length, 50000);
  assert.strictEqual(v.stories[0].characters[0].backstory.length, 50000);
});

t('stories: delete, restore, purge after 30 days', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  C.deleteStory(st, s.id, new Date('2026-01-01T00:00:00Z'));
  assert.strictEqual(st.stories.length, 0);
  assert.strictEqual(C.restoreStory(st, s.id), s);
  C.deleteStory(st, s.id, new Date('2026-01-01T00:00:00Z'));
  const s2 = C.addStory(st, 'T'); C.deleteChapter(s2, s2.chapters[0].id, new Date('2026-01-20T00:00:00Z'));
  assert.strictEqual(C.purgeOld(st, new Date('2026-02-05T00:00:00Z')), 1);
  assert.strictEqual(st.deleted.length, 0);
  assert.strictEqual(s2.trash.length, 1);
});

t('library order: most recently changed first', () => {
  const st = C.defaults();
  const a = C.addStory(st, 'A', new Date('2026-01-01')), b = C.addStory(st, 'B', new Date('2026-01-02'));
  C.updateChapter(a, a.chapters[0].id, { body: 'x' }, new Date('2026-01-03'));
  assert.deepStrictEqual(C.sortedStories(st).map(s => s.title), ['A', 'B']);
  assert.ok(b);
});

t('notes for autopilot: add, edit, status from replies and sync', () => {
  const st = C.defaults();
  assert.strictEqual(C.addNote(st, '   ', '#/', 'Idea'), null);
  const nt = C.addNote(st, ' More fonts ', '#/settings', 'Weird', new Date('2026-12-01T10:00:00Z'));
  assert.strictEqual(nt.text, 'More fonts'); assert.strictEqual(nt.tag, 'Idea');
  assert.strictEqual(C.noteStatus(nt, {}, null).kind, 'waiting');
  assert.strictEqual(C.noteStatus(nt, {}, '2026-12-01T11:00:00Z').kind, 'sent');
  const replies = {}; replies[nt.id] = { v: '0.1.1', at: '2026-12-02T00:00:00Z', text: 'Added two fonts.' };
  assert.strictEqual(C.noteStatus(nt, replies, null).kind, 'answered');
  C.editNote(st, nt.id, 'More fonts, please', new Date('2026-12-03T00:00:00Z'));
  assert.strictEqual(C.noteStatus(nt, replies, '2026-12-01T11:00:00Z').kind, 'waiting'); // edited after the reply and the last backup
  assert.ok(C.removeNote(st, nt.id));
  assert.ok(!C.removeNote(st, nt.id));
});

t('validate keeps good parts of a damaged file', () => {
  const st = C.defaults(), s = C.addStory(st, 'Keep me');
  C.updateChapter(s, s.chapters[0].id, { body: 'Once upon a time' });
  const p = C.addCharacter(s, 'Ana'); C.setAppears(s, p.id, s.chapters[0].id, true);
  const raw = JSON.parse(JSON.stringify(st));
  raw.stories.push(null, { id: 5 }, { id: 'dup' }, { id: 'dup', title: 'second copy' });
  raw.stories[0].chapters.push({ nope: 1 }, { id: s.chapters[0].id, body: 'duplicate id' });
  raw.stories[0].characters[0].chapters.push('ghost');
  raw.notes = [{ text: 'ok', at: '2026-12-01T00:00:00Z', tag: 'Bug', id: 'n1' }, { text: '', at: 'x' }];
  raw.settings = { theme: 'neon', size: 99, font: 'sans' };
  const v = C.validate(raw);
  assert.deepStrictEqual(v.stories.map(x => x.title), ['Keep me', 'Untitled story']);
  assert.strictEqual(v.stories[0].chapters.length, 1);
  assert.strictEqual(v.stories[0].chapters[0].body, 'Once upon a time');
  assert.deepStrictEqual(v.stories[0].characters[0].chapters, [s.chapters[0].id]);
  assert.strictEqual(v.notes.length, 1);
  assert.deepStrictEqual([v.settings.theme, v.settings.size, v.settings.font], ['light', 18, 'sans']);
  assert.strictEqual(C.validate(null), null);
  assert.strictEqual(C.parse('{oops').ok, false);
  assert.ok(C.parse('').empty);
});

t('Drive file round trip: notes first, whole library restored', () => {
  const st = C.defaults(), s = C.addStory(st, 'Round trip');
  C.updateChapter(s, s.chapters[0].id, { body: 'Text' });
  C.addNote(st, 'A note', '#/', 'Feature');
  const txt = C.syncPayload(st, '0.1.1', new Date('2026-12-02T00:00:00Z'));
  assert.ok(txt.indexOf('"notes"') < txt.indexOf('"library"'));
  const back = C.fromBackup(txt);
  assert.strictEqual(back.stories[0].chapters[0].body, 'Text');
  assert.strictEqual(back.notes[0].text, 'A note');
  assert.strictEqual(C.fromBackup(JSON.stringify(st)).stories[0].title, 'Round trip'); // a raw saved state also works
  assert.strictEqual(C.fromBackup('{"hello":1}'), null);
  assert.strictEqual(C.fromBackup('nope'), null);
});

t('text export and file names', () => {
  const st = C.defaults(), s = C.addStory(st, 'My: Story?');
  C.updateChapter(s, s.chapters[0].id, { title: 'Start', body: 'First words.' });
  C.addChapter(s, '');
  const txt = C.storyText(s);
  assert.ok(/^My: Story\?\n/.test(txt));
  assert.ok(txt.indexOf('\nChapter 1: Start\n\nFirst words.') > 0); // reads back as the same chapters
  const s2 = C.importStory(C.defaults(), txt, s.title);
  assert.deepStrictEqual(s2.chapters.map(c => [c.title, c.body]), [['Start', 'First words.']]); // (an empty chapter isn't brought back)
  assert.ok(txt.indexOf('Chapter 2') > 0);
  assert.strictEqual(C.fileName(s.title, '.txt'), 'My Story.txt');
  assert.strictEqual(C.fileName('///', '.txt'), 'story.txt');
});

t('ids are unique', () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(C.newId('x', new Date('2026-01-01')));
  assert.strictEqual(seen.size, 5000);
});

t('words written today: net change per day, goal reached once', () => {
  const st = C.defaults();
  st.settings.dailyGoal = 100;
  assert.deepStrictEqual(C.countWords(st, '2026-12-02', 60), { words: 60, goal: 100, reached: false });
  assert.strictEqual(C.countWords(st, '2026-12-02', 45).reached, true);
  assert.strictEqual(C.countWords(st, '2026-12-02', 5).reached, false); // only the moment it is reached
  assert.strictEqual(C.countWords(st, '2026-12-02', -500).words, 0); // never below 0
  assert.strictEqual(C.countWords(st, '2026-12-03', 3).words, 3); // a new day starts at 0
  assert.strictEqual(C.wordsToday(st, '2026-12-03'), 3);
  assert.strictEqual(C.wordsToday(st, '2026-12-04'), 0);
  const back = C.validate(JSON.parse(JSON.stringify(st)));
  assert.strictEqual(back.settings.dailyGoal, 100);
  assert.deepStrictEqual(back.settings.today, { day: '2026-12-03', words: 3 });
  assert.strictEqual(C.goalNumber('1,500 words'), 1500);
  assert.strictEqual(C.goalNumber('-3'), 3);
  assert.strictEqual(C.goalNumber('abc'), 0);
  assert.strictEqual(C.goalNumber(9e9), 100000);
  // older saves (no goals) still load, with goals off
  const old = C.validate({ stories: [{ id: 's1', title: 'Old', chapters: [{ id: 'c1', body: 'x' }] }], settings: { theme: 'dark' } });
  assert.strictEqual(old.stories[0].chapterGoal, 0);
  assert.strictEqual(old.settings.dailyGoal, undefined);
  assert.strictEqual(C.validate({ stories: [], settings: { today: { day: 'yesterday', words: 5 } } }).settings.today, undefined);
});

t('find & replace within a story, with undo', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  C.updateChapter(s, s.chapters[0].id, { body: 'Anna met anna. Annabelle waved. (Anna?)' });
  const c2 = C.addChapter(s, 'Two'); C.updateChapter(s, c2.id, { body: 'No one here.' });
  const c3 = C.addChapter(s, 'Three'); C.updateChapter(s, c3.id, { body: 'Anna 😊 Anna' });
  assert.strictEqual(C.findInStory(s, 'anna').length, 6); // any case, inside words too
  assert.strictEqual(C.findInStory(s, 'Anna', { matchCase: true }).length, 5);
  const whole = C.findInStory(s, 'anna', { wholeWord: true });
  assert.strictEqual(whole.length, 5);
  assert.deepStrictEqual(whole.slice(0, 2).map(f => [f.at, f.len]), [[0, 4], [9, 4]]);
  assert.deepStrictEqual(C.findInText('Anna 😊 Anna', 'anna', { wholeWord: true }).map(f => f.at), [0, 8]);
  assert.deepStrictEqual(C.findInStory(s, ''), []);
  assert.strictEqual(C.findInStory(s, '(Anna?)').length, 1); // special characters are plain text
  const before = s.chapters.map(c => c.body);
  const r = C.replaceInStory(s, 'anna', 'Ana', { wholeWord: true });
  assert.strictEqual(r.count, 5); assert.strictEqual(r.chapters, 2);
  assert.strictEqual(s.chapters[0].body, 'Ana met Ana. Annabelle waved. (Ana?)');
  assert.strictEqual(s.chapters[2].body, 'Ana 😊 Ana');
  assert.strictEqual(C.replaceInStory(s, 'x', '$&$1', {}).count, 0);
  const r2 = C.replaceInStory(s, 'Ana met', '$& $1 $$', {}); // replacement text is taken literally
  assert.ok(s.chapters[0].body.startsWith('$& $1 $$ Ana.'));
  assert.strictEqual(C.replaceUndo(s, r.undo), -1); // chapter 1 changed since: nothing put back
  assert.ok(s.chapters[0].body.startsWith('$& $1 $$ Ana.'));
  assert.strictEqual(C.replaceUndo(s, r2.undo), 1);
  C.replaceUndo(s, C.replaceInStory(s, 'zzz', 'y').undo);
  assert.strictEqual(C.replaceUndo(s, r.undo), 2);
  assert.strictEqual(s.chapters[1].body, before[1]);
  assert.strictEqual(s.chapters[2].body, before[2]);
  assert.strictEqual(s.chapters[0].body, before[0]);
  // writing after a replace is never thrown away by its Undo
  const r3 = C.replaceInStory(s, 'Anna', 'Ann');
  C.updateChapter(s, s.chapters[2].id, { body: s.chapters[2].body + ' New words.' });
  assert.strictEqual(C.replaceUndo(s, r3.undo), -1);
  assert.ok(s.chapters[2].body.endsWith('New words.'));
});

t('chapters: duplicate, split at the cursor, merge with the next (and undo)', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const c1 = s.chapters[0]; C.updateChapter(s, c1.id, { title: 'Start', body: 'One.\n\nTwo 😊 three.', notes: 'check names' });
  const c2 = C.addChapter(s, 'End'); C.updateChapter(s, c2.id, { body: 'Last.', notes: 'fix ending' });
  const a = C.addCharacter(s, 'Ana'), b = C.addCharacter(s, 'Ben');
  C.setAppears(s, a.id, c1.id, true); C.setAppears(s, b.id, c2.id, true);
  // duplicate
  const d = C.duplicateChapter(s, c1.id);
  assert.strictEqual(s.chapters[1], d);
  assert.strictEqual(d.title, 'Start (copy)'); assert.strictEqual(d.body, c1.body); assert.strictEqual(d.notes, 'check names');
  assert.ok(a.chapters.includes(d.id));
  C.deleteChapter(s, d.id);
  // split: the text after the cursor becomes the next chapter; empty halves are refused
  const at = c1.body.indexOf('Two');
  assert.strictEqual(C.splitChapter(s, c1.id, 0), null);
  assert.strictEqual(C.splitChapter(s, c1.id, c1.body.length), null);
  const sp = C.splitChapter(s, c1.id, at);
  assert.strictEqual(c1.body, 'One.'); assert.strictEqual(sp.body, 'Two 😊 three.');
  assert.strictEqual(s.chapters[1], sp); assert.ok(a.chapters.includes(sp.id));
  // undo a split (only while both parts are unchanged)
  const c1b = 'One.\n\nTwo 😊 three.';
  assert.ok(!C.unsplit(s, c1.id, sp.id, 'something else entirely'));
  assert.ok(C.unsplit(s, c1.id, sp.id, c1b));
  assert.strictEqual(c1.body, c1b); assert.strictEqual(s.chapters.length, 2); assert.ok(!a.chapters.includes(sp.id));
  assert.strictEqual(s.trash.filter(t => t.item.id === sp.id).length, 0);
  const sp2 = C.splitChapter(s, c1.id, at);
  C.updateChapter(s, sp2.id, { body: 'Two changed' });
  assert.ok(!C.unsplit(s, c1.id, sp2.id, c1b));
  C.updateChapter(s, sp2.id, { body: 'Two 😊 three.' });
  // never cuts an emoji in half
  const e = C.splitChapter(s, sp2.id, sp2.body.indexOf('😊') + 1);
  assert.strictEqual(sp2.body, 'Two'); assert.strictEqual(e.body, '😊 three.');
  // merge: next chapter's title + text appended, its notes and characters join, it goes to Deleted chapters
  C.updateChapter(s, e.id, { title: '' });
  const u = C.mergeWithNext(s, sp2.id);
  assert.strictEqual(sp2.body, 'Two\n\n😊 three.');
  const u2 = C.mergeWithNext(s, sp2.id);
  assert.strictEqual(sp2.body, 'Two\n\n😊 three.\n\nEnd\n\nLast.');
  assert.strictEqual(sp2.notes, 'fix ending'); // a split-off part starts without notes
  assert.ok(b.chapters.includes(sp2.id));
  assert.strictEqual(s.chapters.length, 2);
  assert.strictEqual(C.mergeWithNext(s, sp2.id), null); // nothing after it
  const keepAfter = sp2.body;
  C.updateChapter(s, sp2.id, { body: keepAfter + ' typed later' });
  assert.ok(!C.unmerge(s, u2)); // written in since: the join stays
  C.updateChapter(s, sp2.id, { body: keepAfter });
  assert.ok(C.unmerge(s, u2));
  assert.strictEqual(sp2.body, 'Two\n\n😊 three.'); assert.strictEqual(sp2.notes, '');
  assert.ok(!b.chapters.includes(sp2.id)); assert.ok(b.chapters.includes(c2.id));
  assert.strictEqual(s.chapters[2], c2); assert.strictEqual(c2.body, 'Last.');
  assert.ok(C.unmerge(s, u));
  assert.deepStrictEqual(s.chapters.map(c => c.body), ['One.', 'Two', '😊 three.', 'Last.']);
  // notes, status and cover survive a reload; old saves get none
  s.status = 'Ongoing'; s.cover = 'teal';
  const back = C.validate(JSON.parse(JSON.stringify(st)));
  assert.strictEqual(back.stories[0].status, 'Ongoing'); assert.strictEqual(back.stories[0].cover, 'teal');
  assert.strictEqual(back.stories[0].chapters[0].notes, 'check names');
  const old = C.validate({ stories: [{ id: 's', title: 'Old', status: 'weird', cover: '#fff', chapters: [{ id: 'c', body: 'x' }] }] });
  assert.strictEqual(old.stories[0].status, ''); assert.strictEqual(old.stories[0].cover, ''); assert.strictEqual(old.stories[0].chapters[0].notes, '');
});

t('characters: relationships both ways, names found in the text', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const ana = C.addCharacter(s, 'Ana Reyes'), ben = C.addCharacter(s, 'Ben'), rose = C.addCharacter(s, 'Rose');
  const c1 = s.chapters[0]; C.updateChapter(s, c1.id, { body: 'Ana smiled at Benny. A rose grew.' });
  const c2 = C.addChapter(s, ''); C.updateChapter(s, c2.id, { body: '“Bee!” Rose called. Ana-Reyes was late.' });
  C.updateCharacter(s, ben.id, { aka: 'Bee, Mr. B' });
  assert.deepStrictEqual(C.nameVariants(ana), ['Ana Reyes', 'Ana']);
  assert.deepStrictEqual(C.nameVariants(ben), ['Ben', 'Bee', 'Mr. B']);
  assert.deepStrictEqual(C.mentions(s, ana.id), [c1.id, c2.id]);
  assert.deepStrictEqual(C.mentions(s, ben.id), [c2.id]); // "Benny" isn't Ben; "Bee" is
  assert.deepStrictEqual(C.mentions(s, rose.id), [c2.id]); // the flower "rose" isn't Rose
  C.setAppears(s, ana.id, c2.id, true);
  assert.deepStrictEqual(C.namedNotTicked(s, c2.id).map(c => c.name), ['Ben', 'Rose']);
  // relationships
  assert.ok(C.setLink(s, ana.id, ben.id, ' sister '));
  assert.ok(!C.setLink(s, ana.id, ana.id, 'self'));
  assert.ok(!C.setLink(s, ana.id, 'nobody', 'x'));
  assert.deepStrictEqual(C.linksOf(s, ana.id).map(l => [l.ch.name, l.label, l.mine]), [['Ben', 'sister', true]]);
  assert.deepStrictEqual(C.linksOf(s, ben.id).map(l => [l.ch.name, l.label, l.mine]), [['Ana Reyes', 'sister', false]]);
  C.setLink(s, ana.id, ben.id, 'best friend'); // replaces
  assert.strictEqual(ana.links.length, 1); assert.strictEqual(ana.links[0].label, 'best friend');
  C.deleteCharacter(s, ben.id);
  assert.deepStrictEqual(C.linksOf(s, ana.id), []); // hidden while Ben is deleted
  C.restoreFromTrash(s, ben.id);
  assert.strictEqual(C.linksOf(s, ana.id).length, 1); // back with him
  const back = C.validate(JSON.parse(JSON.stringify(st)));
  const a2 = back.stories[0].characters.find(c => c.id === ana.id);
  assert.deepStrictEqual(a2.links, [{ to: ben.id, label: 'best friend' }]);
  assert.strictEqual(back.stories[0].characters.find(c => c.id === ben.id).aka, 'Bee, Mr. B');
  C.setLink(s, ana.id, ben.id, '');
  assert.deepStrictEqual(ana.links, []);
  const old = C.validate({ stories: [{ id: 's', characters: [{ id: 'p', name: 'Old', links: [{ to: 'p', label: 'me' }, { to: 'q' }, null] }] }] });
  assert.deepStrictEqual(old.stories[0].characters[0].links, []); assert.strictEqual(old.stories[0].characters[0].aka, '');
});

t('importing a text file: chapters split at headings', () => {
  const txt = '﻿My Tale\r\n\r\nCHAPTER ONE: The Storm\r\nIt rained.\r\n\r\nChapter 2\nSun.\n  Chapter 3 - Home\nBack.\nEpilogue\nEnd.\nThe chapter 4 was long.\nKabanata 5\nWakas.\nChapter twenty-one\nLate.\nPart IV: Away\nGone.';
  assert.deepStrictEqual(C.splitText(txt, 'My Tale'), [
    { title: 'The Storm', body: 'It rained.' }, { title: '', body: 'Sun.' }, { title: 'Home', body: 'Back.' },
    { title: 'Epilogue', body: 'End.\nThe chapter 4 was long.' }, { title: '', body: 'Wakas.' }, { title: '', body: 'Late.' },
    { title: 'Away', body: 'Gone.', part: true }]); // "Part IV: Away" starts a part; its text is a chapter in it
  // text before the first heading that isn't just the title is kept as its own chapter
  assert.deepStrictEqual(C.splitText('A note first.\nChapter 1\nGo.', 'X').map(c => c.body), ['A note first.', 'Go.']);
  assert.deepStrictEqual(C.splitText('For my mother\nChapter 1\nGo.', 'X').map(c => c.body), ['For my mother', 'Go.']); // a dedication is kept
  assert.deepStrictEqual(C.splitText('MOONLIGHT\nChapter 1\nGo.', 'Moonlight').map(c => c.body), ['Go.']); // the title line isn't
  assert.deepStrictEqual(C.splitText('No headings here.\n\nJust text.'), [{ title: '', body: 'No headings here.\n\nJust text.' }]);
  assert.deepStrictEqual(C.splitText(''), [{ title: '', body: '' }]);
  assert.deepStrictEqual(C.splitText('Prologue\nOnce.\nChapter 1: Begin\nThen.').map(c => c.title), ['Prologue', 'Begin']);
  const st = C.defaults(), s = C.importStory(st, txt, 'My Tale');
  assert.strictEqual(st.stories[0], s); assert.strictEqual(s.chapters.length, 7);
  assert.strictEqual(C.chapterLabel(s, s.chapters[1]), 'Chapter 2');
  assert.strictEqual(C.importStory(st, '', 'Empty').chapters.length, 1);
});

t('character photo: only a small JPEG data URL is kept', () => {
  const st = C.defaults(), s = C.addStory(st, 'S'), p = C.addCharacter(s, 'Ana');
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
  assert.ok(C.setPhoto(s, p.id, jpg)); assert.strictEqual(p.photo, jpg);
  assert.ok(!C.setPhoto(s, p.id, 'data:image/svg+xml;base64,AAAA')); // no other kinds (could carry script)
  assert.ok(!C.setPhoto(s, p.id, 'javascript:alert(1)'));
  assert.ok(!C.setPhoto(s, p.id, 'data:image/jpeg;base64,' + 'A'.repeat(300000)));
  assert.strictEqual(p.photo, jpg);
  assert.strictEqual(C.validate(JSON.parse(JSON.stringify(st))).stories[0].characters[0].photo, jpg);
  const bad = C.validate({ stories: [{ id: 's', characters: [{ id: 'p', name: 'X', photo: '" onerror="alert(1)' }] }] });
  assert.strictEqual(bad.stories[0].characters[0].photo, undefined);
  assert.ok(C.setPhoto(s, p.id, '')); assert.strictEqual(p.photo, undefined);
});

t('parts: start, label, groups, rename, remove', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const c1 = s.chapters[0], c2 = C.addChapter(s, 'B'), c3 = C.addChapter(s, 'C'), c4 = C.addChapter(s, 'D');
  assert.deepStrictEqual(s.parts, []);
  assert.strictEqual(c1.part, '');
  const p1 = C.startPart(s, c1.id, '');
  assert.deepStrictEqual(s.chapters.map(c => c.part), [p1.id, p1.id, p1.id, p1.id]); // the whole run moves in
  const p2 = C.startPart(s, c3.id, '  The Fall ');
  assert.strictEqual(p2.title, 'The Fall');
  assert.deepStrictEqual(s.chapters.map(c => c.part), [p1.id, p1.id, p2.id, p2.id]);
  assert.strictEqual(C.partLabel(s, p1), 'Part 1');
  assert.strictEqual(C.partLabel(s, p2), 'The Fall');
  const g = C.chapterGroups(s);
  assert.strictEqual(g.length, 2);
  assert.strictEqual(g[1].part, p2); assert.deepStrictEqual(g[1].chapters.map(x => x.i), [2, 3]);
  // starting a part where one already starts just renames it
  assert.strictEqual(C.startPart(s, c3.id, 'Fallen'), p2); assert.strictEqual(s.parts.length, 2); assert.strictEqual(p2.title, 'Fallen');
  // a new chapter joins the part it is added in
  assert.strictEqual(C.addChapter(s, 'E').part, p2.id);
  assert.strictEqual(C.addChapter(s, 'A2', c1.id).part, p1.id);
  C.renamePart(s, p1.id, 'Beginnings'); assert.strictEqual(C.partLabel(s, p1), 'Beginnings');
  // removing a part: its chapters stay and join the part before (none here, so no part)
  assert.ok(C.removePart(s, p1.id));
  assert.deepStrictEqual(s.parts.map(p => p.id), [p2.id]);
  assert.deepStrictEqual(s.chapters.map(c => c.part), ['', '', '', p2.id, p2.id, p2.id]);
  assert.strictEqual(C.partLabel(s, p2), 'Fallen');
  assert.ok(C.removePart(s, p2.id));
  assert.ok(s.chapters.every(c => c.part === ''));
  void c2; void c4;
});

t('parts: moving chapters between parts, deleting and restoring', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  const a = s.chapters[0], b = C.addChapter(s, 'B'), c = C.addChapter(s, 'C'), d = C.addChapter(s, 'D');
  const p1 = C.startPart(s, a.id, 'One'), p2 = C.startPart(s, c.id, 'Two');
  // moved without saying where: joins the part of the chapter before it
  assert.ok(C.moveChapter(s, 0, 2)); // A after C
  assert.deepStrictEqual(s.chapters.map(x => x.title), ['B', 'C', '', 'D']);
  assert.strictEqual(a.part, p2.id);
  // moved to the top: joins the part after it
  assert.ok(C.moveChapter(s, 3, 0)); assert.strictEqual(d.part, p1.id);
  // the same place but a different part (dragged just below the next heading)
  const ib = C.chapterIndex(s, b.id); // B is the last of part One
  assert.ok(C.moveChapter(s, ib, ib, p2.id)); assert.strictEqual(b.part, p2.id);
  assert.ok(!C.moveChapter(s, ib, ib, p2.id)); // nothing changes the second time
  // the last chapter leaving a part removes the part
  assert.deepStrictEqual(s.chapters.map(x => x.part), [p1.id, p2.id, p2.id, p2.id]);
  assert.ok(C.moveChapter(s, 0, 1)); // D goes into part Two
  assert.deepStrictEqual(s.parts.map(p => p.id), [p2.id]);
  // delete a part's only chapter and restore it: the part comes back with its name
  const p3 = C.startPart(s, s.chapters[3].id, 'Three'), last = s.chapters[3];
  C.deleteChapter(s, last.id);
  assert.deepStrictEqual(s.parts.map(p => p.id), [p2.id]);
  C.restoreFromTrash(s, last.id);
  assert.strictEqual(last.part, p3.id); assert.strictEqual(C.findPart(s, p3.id).title, 'Three');
  // restoring into the middle of another part joins that part
  const mid = s.chapters[1]; C.deleteChapter(s, mid.id);
  mid.part = 'gone'; // its part was removed meanwhile
  C.restoreFromTrash(s, mid.id); assert.strictEqual(mid.part, p2.id);
  void c;
});

t('parts: kept by validate, old files load, export and import round trip', () => {
  const st = C.defaults(), s = C.addStory(st, 'Tale');
  C.updateChapter(s, s.chapters[0].id, { body: 'Once.' });
  const c2 = C.addChapter(s, 'Storm'); C.updateChapter(s, c2.id, { body: 'Rain.' });
  const c3 = C.addChapter(s, ''); C.updateChapter(s, c3.id, { body: 'Sun.' });
  C.startPart(s, s.chapters[0].id, ''); C.startPart(s, c2.id, 'The Fall');
  const v = C.validate(JSON.parse(JSON.stringify(st)));
  assert.deepStrictEqual(v.stories[0].parts, s.parts);
  assert.deepStrictEqual(v.stories[0].chapters.map(c => c.part), s.chapters.map(c => c.part));
  // damaged: a chapter pointing at a part that isn't there, a part no chapter is in, junk
  const raw = JSON.parse(JSON.stringify(st));
  raw.stories[0].chapters[0].part = 'nope'; raw.stories[0].parts.push({ id: 'empty', title: 'x' }, null, { id: 5 });
  const v2 = C.validate(raw).stories[0];
  assert.strictEqual(v2.chapters[0].part, '');
  assert.deepStrictEqual(v2.parts.map(p => p.title), ['The Fall']);
  // a file from before parts existed loads with no parts
  const old = C.validate({ stories: [{ id: 's1', title: 'Old', chapters: [{ id: 'c1', title: '', body: 'x' }] }] }).stories[0];
  assert.deepStrictEqual(old.parts, []); assert.strictEqual(old.chapters[0].part, '');
  // export shows part headings; importing that text gives the same parts back
  const txt = C.storyText(s);
  assert.ok(/\nPart 1\n/.test(txt) && /\nPart 2: The Fall\n/.test(txt), txt);
  const st2 = C.defaults(), s2 = C.importStory(st2, txt, 'Tale');
  assert.deepStrictEqual(s2.chapters.map(c => c.body), ['Once.', 'Rain.', 'Sun.']);
  assert.deepStrictEqual(s2.parts.map(p => C.partLabel(s2, p)), ['Part 1', 'The Fall']);
  assert.deepStrictEqual(s2.chapters.map(c => s2.parts.findIndex(p => p.id === c.part)), [0, 1, 1]);
  // a file that is only a part heading still gives a chapter to write in
  assert.strictEqual(C.importStory(C.defaults(), 'Part 1', 'X').chapters.length, 1);
});

t('parts: review fixes (restore without a part, removed headings stay removed, undo keeps the part, round trips)', () => {
  // bug: undoing the delete of a chapter outside any part put it into Part 1 / fixed: it stays outside
  {
    const s = C.addStory(C.defaults(), 'S'), x = s.chapters[0], a = C.addChapter(s, 'A'); C.addChapter(s, 'B');
    const p = C.startPart(s, a.id, 'Book One');
    C.deleteChapter(s, x.id); C.restoreFromTrash(s, x.id);
    assert.strictEqual(s.chapters[0], x); assert.strictEqual(x.part, ''); assert.strictEqual(a.part, p.id);
  }
  // bug: restoring a chapter brought back a part heading she had removed / fixed: only a part's only chapter brings it back
  {
    const s = C.addStory(C.defaults(), 'S'), a = s.chapters[0], b = C.addChapter(s, 'B'), c = C.addChapter(s, 'C'), d = C.addChapter(s, 'D');
    const one = C.startPart(s, a.id, 'One'), two = C.startPart(s, c.id, 'Two');
    C.deleteChapter(s, d.id);
    C.removePart(s, two.id);
    C.restoreFromTrash(s, d.id);
    assert.deepStrictEqual(s.parts.map(p => p.title), ['One']);
    assert.ok(s.chapters.every(x => x.part === one.id));
    void b;
  }
  // bug: Undo of "remove heading" made a new part id, so a later restore showed the heading twice / fixed: restorePart
  {
    const s = C.addStory(C.defaults(), 'S'), a = s.chapters[0], b = C.addChapter(s, 'B'), c = C.addChapter(s, 'C'), d = C.addChapter(s, 'D');
    C.startPart(s, a.id, 'One'); const two = C.startPart(s, c.id, 'Two');
    C.deleteChapter(s, d.id);
    const gone = { id: two.id, title: two.title }, members = s.chapters.filter(x => x.part === two.id).map(x => x.id);
    C.removePart(s, two.id);
    assert.ok(C.restorePart(s, gone, members));
    C.restoreFromTrash(s, d.id);
    assert.deepStrictEqual(C.chapterGroups(s).map(g => g.part && g.part.title), ['One', 'Two']);
    assert.deepStrictEqual(s.chapters.map(x => x.part === two.id), [false, false, true, true]);
    assert.ok(!C.restorePart(s, gone, members)); // already there
    void b;
  }
  // a damaged file with a part split in two runs, or a part-less chapter after a part, shows each heading once
  {
    const raw = { stories: [{ id: 's', title: 'S', parts: [{ id: 'g1', title: 'One' }, { id: 'g2', title: 'Two' }],
      chapters: [{ id: 'a', part: 'g1' }, { id: 'b', part: 'g2' }, { id: 'c', part: 'g1' }, { id: 'd', part: '' }] }] };
    const s = C.validate(raw).stories[0];
    assert.deepStrictEqual(s.chapters.map(x => x.part), ['g1', 'g2', 'g2', 'g2']);
    assert.strictEqual(C.chapterGroups(s).length, 2);
  }
  // bug: titles like "Part of Me", "Chapter Seven", "Part Nine" or very long ones didn't come back from export / fixed
  {
    const st = C.defaults(), s = C.addStory(st, 'T'), long = 'L'.repeat(200);
    const a = s.chapters[0]; C.updateChapter(s, a.id, { title: 'Prologue', body: 'p.' });
    const b = C.addChapter(s, 'Chapter Seven'); b.body = 'b.';
    const c = C.addChapter(s, long); c.body = 'c.';
    const d = C.addChapter(s, 'Epilogue: After'); d.body = 'd.';
    C.startPart(s, b.id, 'Part of Me'); C.startPart(s, c.id, 'Part Nine'); C.startPart(s, d.id, long);
    const s2 = C.importStory(C.defaults(), C.storyText(s), 'T');
    assert.deepStrictEqual(s2.chapters.map(x => [x.title, x.body]), [['Prologue', 'p.'], ['Chapter Seven', 'b.'], [long, 'c.'], ['Epilogue: After', 'd.']]);
    assert.deepStrictEqual(s2.parts.map(p => p.title), ['Part of Me', 'Part Nine', long]);
    assert.deepStrictEqual(s2.chapters.map(x => s2.parts.findIndex(p => p.id === x.part)), [-1, 0, 1, 2]);
  }
});

t('world: places, things, groups, lore; chapters they are in; delete/restore; loading', () => {
  const st = C.defaults(), s = C.addStory(st, 'S');
  assert.deepStrictEqual(s.world, []);
  const c1 = s.chapters[0], c2 = C.addChapter(s, 'Two');
  C.updateChapter(s, c1.id, { body: 'They met at The Old Mill. The rain fell.' });
  C.updateChapter(s, c2.id, { body: 'Back at the mill, the Watch waited.' });
  const mill = C.addWorld(s, '  The Old Mill ', 'Place'), watch = C.addWorld(s, 'The Night Watch', 'Group'), x = C.addWorld(s, '', 'Bogus');
  assert.strictEqual(mill.name, 'The Old Mill'); assert.strictEqual(x.name, 'Unnamed'); assert.strictEqual(x.kind, 'Place');
  assert.deepStrictEqual(C.groupedWorld(s).map(g => [g.kind, g.list.length]), [['Place', 2], ['Group', 1]]);
  // named in the text: the whole name (not "The" alone), or an "also called" name
  assert.deepStrictEqual(C.worldMentions(s, mill.id), [c1.id]);
  assert.deepStrictEqual(C.worldMentions(s, watch.id), []);
  C.updateWorld(s, watch.id, { aka: 'the Watch, Watchmen', about: 'Guards.', kind: 'Lore' });
  assert.deepStrictEqual(C.worldMentions(s, watch.id), [c2.id]);
  assert.strictEqual(watch.kind, 'Lore');
  assert.strictEqual(C.updateWorld(s, watch.id, { name: '  ' }).name, 'The Night Watch'); // a blank name isn't saved
  assert.ok(C.setWorldIn(s, mill.id, c1.id, true)); assert.ok(!C.setWorldIn(s, mill.id, c1.id, true)); assert.ok(!C.setWorldIn(s, mill.id, 'nope', true));
  assert.deepStrictEqual(C.worldIn(s, c1.id), [mill]);
  // chapters: split/duplicate keep it ticked; delete + restore brings the tick back
  const d = C.duplicateChapter(s, c1.id); assert.ok(mill.chapters.includes(d.id));
  C.deleteChapter(s, c1.id); assert.ok(!mill.chapters.includes(c1.id));
  C.restoreFromTrash(s, c1.id); assert.ok(mill.chapters.includes(c1.id));
  // join: the joined chapter gets it; undo takes it away again
  C.setWorldIn(s, watch.id, c2.id, true);
  const i1 = C.chapterIndex(s, c1.id); s.chapters.splice(i1 + 1, 0, s.chapters.splice(C.chapterIndex(s, c2.id), 1)[0]); // c2 right after c1
  const u = C.mergeWithNext(s, c1.id); assert.ok(watch.chapters.includes(c1.id));
  assert.ok(C.unmerge(s, u)); assert.ok(!watch.chapters.includes(c1.id)); assert.ok(watch.chapters.includes(c2.id));
  // delete + restore an entry
  assert.ok(C.deleteWorld(s, mill.id)); assert.strictEqual(C.findWorld(s, mill.id), null);
  assert.strictEqual(C.restoreFromTrash(s, mill.id).kind, 'world'); assert.strictEqual(s.world[0], mill);
  // saved and loaded (incl. trash); junk dropped; old files without a world load
  C.deleteWorld(s, x.id);
  const v = C.validate(JSON.parse(JSON.stringify(st))).stories[0];
  assert.deepStrictEqual(v.world, s.world); assert.strictEqual(v.trash.filter(t => t.kind === 'world').length, 1);
  const raw = JSON.parse(JSON.stringify(st)); raw.stories[0].world.push(null, { id: 3 }, { id: 'w9', kind: 'Spaceship', name: '', chapters: ['gone', c2.id, 7] });
  const v2 = C.validate(raw).stories[0].world.find(w => w.id === 'w9');
  assert.deepStrictEqual([v2.kind, v2.name, v2.chapters], ['Place', 'Unnamed', [c2.id]]);
  assert.deepStrictEqual(C.validate({ stories: [{ id: 'o', title: 'Old', chapters: [] }] }).stories[0].world, []);
});

t('review fixes: ticks survive both being deleted, split undo keeps new ticks, unsafe ids from a file', () => {
  // bug: a chapter and a world entry/character both deleted lost the tick, whatever order they came back in / fixed
  for (const order of [['ch', 'w', 'ch', 'w'], ['ch', 'w', 'w', 'ch'], ['w', 'ch', 'w', 'ch'], ['w', 'ch', 'ch', 'w']]) {
    const s = C.addStory(C.defaults(), 'S'), c1 = s.chapters[0]; C.addChapter(s, 'Two');
    const w = C.addWorld(s, 'Mill', 'Place'), p = C.addCharacter(s, 'Ana');
    C.setWorldIn(s, w.id, c1.id, true); C.setAppears(s, p.id, c1.id, true);
    const del = { ch: () => C.deleteChapter(s, c1.id), w: () => { C.deleteWorld(s, w.id); C.deleteCharacter(s, p.id); } };
    const res = { ch: () => C.restoreFromTrash(s, c1.id), w: () => { C.restoreFromTrash(s, w.id); C.restoreFromTrash(s, p.id); } };
    del[order[0]](); del[order[1]](); res[order[2]](); res[order[3]]();
    assert.deepStrictEqual(C.findWorld(s, w.id).chapters, [c1.id], order.join(' '));
    assert.deepStrictEqual(C.findCharacter(s, p.id).chapters, [c1.id], order.join(' '));
  }
  // bug: Undo of a split dropped ticks added to the split-off part / fixed: they move to the whole chapter
  {
    const s = C.addStory(C.defaults(), 'S'), c = s.chapters[0];
    C.updateChapter(s, c.id, { body: 'First half. Second half.' });
    const whole = c.body, n = C.splitChapter(s, c.id, 12);
    const w = C.addWorld(s, 'Inn', 'Place'); C.setWorldIn(s, w.id, n.id, true);
    assert.ok(C.unsplit(s, c.id, n.id, whole));
    assert.deepStrictEqual(w.chapters, [c.id]);
  }
  // bug: ids from a restored file went into the page unescaped / fixed: kept to [A-Za-z0-9_-], links still match
  {
    const bad = 'x"><img src=x onerror=alert(1)>';
    const v = C.validate({ stories: [{ id: bad, title: 'S', parts: [{ id: bad, title: 'P' }],
      chapters: [{ id: bad, part: bad, body: 'b' }], characters: [{ id: 'p"1', name: 'A', chapters: [bad], links: [] }],
      world: [{ id: 'w<1>', name: 'W', chapters: [bad] }] }], notes: [{ id: 'n"', text: 'hi', at: '2026-12-01T00:00:00Z' }] });
    const s = v.stories[0];
    const ids = [s.id, s.chapters[0].id, s.chapters[0].part, s.parts[0].id, s.characters[0].id, s.world[0].id, v.notes[0].id];
    ids.forEach(id => assert.ok(/^[A-Za-z0-9_-]+$/.test(id), id));
    assert.deepStrictEqual(s.characters[0].chapters, [s.chapters[0].id]);
    assert.deepStrictEqual(s.world[0].chapters, [s.chapters[0].id]);
    assert.strictEqual(s.chapters[0].part, s.parts[0].id);
  }
});

console.log('unit: ' + n + ' tests passed');
