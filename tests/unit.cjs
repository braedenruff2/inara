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
  assert.ok(txt.indexOf('Start\n\nFirst words.') > 0);
  assert.ok(txt.indexOf('Chapter 2') > 0);
  assert.strictEqual(C.fileName(s.title, '.txt'), 'My Story.txt');
  assert.strictEqual(C.fileName('///', '.txt'), 'story.txt');
});

t('ids are unique', () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(C.newId('x', new Date('2026-01-01')));
  assert.strictEqual(seen.size, 5000);
});

console.log('unit: ' + n + ' tests passed');
