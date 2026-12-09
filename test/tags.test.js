import assert from 'node:assert/strict';
import { test } from 'node:test';

import { anchorFor, cleanTerm, countBlocks, findGifTags, gifAllowed, normalizeText, parseEvery, repliesSinceLastGif, stripGifTags } from '../src/tags.js';

test('a tag at the end of a reply is found and removed', () => {
    const stripped = stripGifTags('She groans.\n\n[gif: facepalm]');
    assert.equal(stripped.text, 'She groans.');
    assert.deepEqual(stripped.terms, ['facepalm']);
    assert.equal(stripped.changed, true);
});

test('letter case and spacing inside the tag do not matter', () => {
    assert.deepEqual(findGifTags('x [GIF :  awkward   silence ] y').map(t => t.term), ['awkward silence']);
    assert.deepEqual(findGifTags('[gif:wave]').map(t => t.term), ['wave']);
});

test('a tag in the middle of a line keeps one space between the words', () => {
    assert.equal(stripGifTags('Well [gif: shrug] then.').text, 'Well then.');
    assert.equal(stripGifTags('Well,[gif: shrug]then').text, 'Well, then');
});

test('a tag alone on its line leaves no blank line behind', () => {
    assert.equal(stripGifTags('A\n[gif: x]\nB').text, 'A\nB');
    assert.equal(stripGifTags('[gif: x]\nB').text, 'B');
    assert.equal(stripGifTags('A\n\n[gif: x]\n\nB').text, 'A\n\nB');
});

test('several tags are all removed and every term is returned in order', () => {
    const stripped = stripGifTags('A\n[gif: one]\nB\n[gif: two]');
    assert.equal(stripped.text, 'A\nB');
    assert.deepEqual(stripped.terms, ['one', 'two']);
});

test('text without a tag is returned untouched', () => {
    const text = 'Hello  there.\n\n\nStill here. [not a tag] [gif]';
    const stripped = stripGifTags(text);
    assert.equal(stripped.changed, false);
    assert.equal(stripped.text, text);
    assert.deepEqual(stripped.terms, []);
});

test('a tag with brackets or a line break inside is not a tag', () => {
    assert.equal(findGifTags('[gif: a [b] c]').length, 0);
    assert.equal(findGifTags('[gif: a\nb]').length, 0);
});

test('an empty tag is removed but gives no search term', () => {
    for (const text of ['Done. [gif: ]', 'Done. [gif: "  "]']) {
        const stripped = stripGifTags(text);
        assert.equal(stripped.changed, true);
        assert.equal(stripped.text, 'Done.');
        assert.deepEqual(stripped.terms, []);
    }
});

test('search terms lose quotes, extra spaces and are cut to 50 characters at a word', () => {
    assert.equal(cleanTerm('  "the   office"  '), 'the office');
    const long = cleanTerm('word '.repeat(30));
    assert.ok(long.length <= 50);
    assert.ok(!long.endsWith(' '));
});

test('parseEvery needs a whole number of at least 1', () => {
    assert.equal(parseEvery('5'), 5);
    assert.equal(parseEvery(2.9), 2);
    assert.equal(parseEvery(0), 3);
    assert.equal(parseEvery('abc'), 3);
    assert.equal(parseEvery(undefined), 3);
});

const reply = extra => ({ is_user: false, mes: 'r', extra });
const user = () => ({ is_user: true, mes: 'u' });

test('the cooldown counts replies since the last GIF, including the current one', () => {
    const gifReply = reply({ shiro_gif: { url: 'x' } });
    const r1 = reply();
    const r2 = reply();
    const r3 = reply();
    const chat = [user(), gifReply, user(), r1, user(), r2, user(), r3];
    assert.equal(repliesSinceLastGif(chat, r1), 1);
    assert.equal(repliesSinceLastGif(chat, r2), 2);
    assert.equal(repliesSinceLastGif(chat, r3), 3);
    assert.equal(gifAllowed(chat, r2, 3), false);
    assert.equal(gifAllowed(chat, r3, 3), true);
    assert.equal(gifAllowed(chat, r1, 1), true);
});

test('with no earlier GIF the cooldown never blocks', () => {
    const r = reply();
    assert.equal(gifAllowed([user(), r], r, 10), true);
});

test('hidden replies still count, system notes and the user do not', () => {
    const gifReply = reply({ shiro_gif: { url: 'x' } });
    const hidden = { is_user: false, is_system: true, mes: 'h' };
    const note = { is_user: false, is_system: true, mes: 'n', extra: { type: 'narrator' } };
    const current = reply();
    const chat = [gifReply, user(), hidden, note, current];
    assert.equal(repliesSinceLastGif(chat, current), 2);
});

test("the message being processed does not block itself", () => {
    const current = reply({ shiro_gif: { url: 'old' } });
    assert.equal(repliesSinceLastGif([user(), current], current), Infinity);
});

test('blocks are separated by blank lines', () => {
    assert.equal(countBlocks(''), 0);
    assert.equal(countBlocks('  \n '), 0);
    assert.equal(countBlocks('One line.\nStill one.'), 1);
    assert.equal(countBlocks('A\n\nB\n  \nC'), 3);
    assert.equal(countBlocks('A\n\n\nB\n\n'), 2);
});

test('a tag after the second paragraph is placed after two blocks', () => {
    const stripped = stripGifTags('First.\n\nSecond.\n[gif: shrug]\n\nThird.');
    assert.deepEqual(stripped.placements, [{ term: 'shrug', block: 2, anchor: 'Second.' }]);
    assert.equal(stripped.text, 'First.\n\nSecond.\n\nThird.');
});

test('a tag in the middle of a paragraph is placed after that paragraph', () => {
    const stripped = stripGifTags('First.\n\nShe says [gif: wave] hello.\n\nThird.');
    assert.deepEqual(stripped.placements, [{ term: 'wave', block: 2, anchor: 'She says' }]);
});

test('a tag at the very start is placed before the first block, at the very end after the last', () => {
    assert.equal(stripGifTags('[gif: a]\nText.').placements[0].block, 0);
    assert.equal(stripGifTags('One.\n\nTwo.\n\n[gif: b]').placements[0].block, 2);
});

test('earlier tags do not change the position of later ones', () => {
    const stripped = stripGifTags('One.\n[gif: a]\n\nTwo.\n[gif: b]');
    assert.deepEqual(stripped.placements, [{ term: 'a', block: 1, anchor: 'One.' }, { term: 'b', block: 2, anchor: 'Two.' }]);
});

test('placements leave out tags with no search term', () => {
    const stripped = stripGifTags('One.\n[gif: "  "]\n[gif: real]');
    assert.deepEqual(stripped.placements.map(p => p.term), ['real']);
});

test('text is normalized the way a reader sees it', () => {
    assert.equal(normalizeText('<tell note="x">She *leans*  back</tell> and\n\ncrosses'), 'She leans back and crosses');
    assert.equal(normalizeText('  _a_ `b` ~c~ '), 'a b c');
});

test('the anchor is the end of the last paragraph before the tag, up to 40 characters', () => {
    const reply = '<scene>Sunday | night</scene>\n\nShiro scowls.\n\n"Seriously, Rayan, these shoes are an absolute health hazard, who designed these things?"\n[gif: eye roll]\n\n<tell>She leans back</tell>';
    const [placement] = stripGifTags(reply).placements;
    assert.equal(placement.anchor, 'health hazard, who designed these things?"'.slice(-40));
    assert.equal(placement.anchor.length, 40);
    assert.equal(placement.block, 3);
});

test('an anchor is empty when nothing comes before the tag', () => {
    assert.equal(anchorFor(''), '');
    assert.equal(stripGifTags('[gif: a]\nText.').placements[0].anchor, '');
});
