import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    GifSearchError,
    buildSearchUrl,
    normalizeOrientation,
    normalizeProvider,
    normalizeRating,
    parseResults,
    pickGif,
    searchGifs,
} from '../src/providers.js';

const giphyAnswer = {
    data: [
        { id: 'a1', title: 'First', images: { downsized: { url: 'https://media.giphy.com/a1/giphy.gif', width: '300', height: '200' }, original: { url: 'https://media.giphy.com/a1/original.gif' } } },
        { id: 'b2', title: 'No usable picture', images: { downsized: { url: 'http://insecure.example/b2.gif' } } },
        { id: 'c3', title: 'Third', images: { fixed_height: { url: 'https://media.giphy.com/c3/200.gif', width: '356', height: '200' } } },
    ],
    pagination: {},
    meta: {},
};

test('providers and ratings fall back to safe defaults', () => {
    assert.equal(normalizeProvider('klipy'), 'klipy');
    assert.equal(normalizeProvider('tenor'), 'giphy');
    assert.equal(normalizeRating('pg'), 'pg');
    assert.equal(normalizeRating('x'), 'pg-13');
});

test('the Giphy address carries key, term, rating and limit, encoded', () => {
    const url = new URL(buildSearchUrl('giphy', { key: 'k e/y', term: 'oh no & stop', rating: 'g' }));
    assert.equal(url.origin + url.pathname, 'https://api.giphy.com/v1/gifs/search');
    assert.equal(url.searchParams.get('api_key'), 'k e/y');
    assert.equal(url.searchParams.get('q'), 'oh no & stop');
    assert.equal(url.searchParams.get('rating'), 'g');
    assert.ok(Number(url.searchParams.get('limit')) > 0);
});

test('the KLIPY address puts the key in the path and sends the customer id', () => {
    const url = new URL(buildSearchUrl('klipy', { key: 'abc123', term: 'facepalm', rating: 'pg', customerId: 'u-1' }));
    assert.equal(url.origin + url.pathname, 'https://api.klipy.com/api/v1/abc123/gifs/search');
    assert.equal(url.searchParams.get('q'), 'facepalm');
    assert.equal(url.searchParams.get('customer_id'), 'u-1');
    assert.equal(url.searchParams.get('rating'), 'pg');
});

test('Giphy results keep only https pictures and prefer the small rendition', () => {
    const results = parseResults('giphy', giphyAnswer);
    assert.deepEqual(results.map(r => r.id), ['a1', 'c3']);
    assert.equal(results[0].url, 'https://media.giphy.com/a1/giphy.gif');
    assert.equal(results[0].width, 300);
});

test('KLIPY results are read from either file layout', () => {
    const nested = { result: true, data: { data: [{ slug: 's1', title: 'T', file: { md: { gif: { url: 'https://static.klipy.com/s1.gif', width: 320, height: 240 } } } }], has_next: false } };
    const flat = { data: [{ slug: 's2', files: { gif: { url: 'https://static.klipy.com/s2.gif' } } }] };
    assert.equal(parseResults('klipy', nested)[0].url, 'https://static.klipy.com/s1.gif');
    assert.equal(parseResults('klipy', flat)[0].id, 's2');
    assert.deepEqual(parseResults('klipy', { result: false }), []);
    assert.deepEqual(parseResults('klipy', null), []);
});

const gifs = (...sizes) => sizes.map(([width, height], n) => ({ id: String(n + 1), url: `https://x/${n + 1}.gif`, width, height }));
const first = () => 0;

test('a GIF is chosen from the best three', async () => {
    const results = gifs([4, 3], [4, 3], [4, 3], [4, 3], [4, 3]);
    assert.equal((await pickGif(results, { random: () => 0 })).id, '1');
    assert.equal((await pickGif(results, { random: () => 0.99 })).id, '3');
    assert.equal(await pickGif([], { random: first }), null);
    assert.equal((await pickGif(results.slice(0, 1), { random: () => 0.9 })).id, '1');
});

test('landscape is preferred when the sizes are known, portrait and square handled', async () => {
    const results = gifs([3, 4], [3, 4], [4, 3], [5, 5], [3, 4]);
    assert.equal((await pickGif(results, { orientation: 'landscape', random: first })).id, '3');
    assert.equal((await pickGif(results, { orientation: 'landscape', random: () => 0.99 })).id, '4');
    assert.equal((await pickGif(results, { orientation: 'portrait', random: first })).id, '1');
    assert.equal((await pickGif(results, { orientation: 'any', random: first })).id, '1');
});

test('with no GIF of the wanted shape, any shape is used', async () => {
    const results = gifs([3, 4], [3, 4]);
    assert.equal((await pickGif(results, { orientation: 'landscape', random: first })).id, '1');
});

test('addresses already shown are skipped, and nothing left gives null', async () => {
    const results = gifs([4, 3], [4, 3], [4, 3]);
    const exclude = new Set(['https://x/1.gif', 'https://x/2.gif']);
    assert.equal((await pickGif(results, { exclude, random: first })).id, '3');
    exclude.add('https://x/3.gif');
    assert.equal(await pickGif(results, { exclude }), null);
});

test('results of unknown size are measured, and the sizes are kept', async () => {
    const results = gifs([0, 0], [0, 0], [0, 0]);
    const sizes = { 'https://x/1.gif': { width: 3, height: 4 }, 'https://x/2.gif': null, 'https://x/3.gif': { width: 8, height: 4 } };
    const asked = [];
    const measure = async url => {
        asked.push(url);
        if (url.endsWith('2.gif')) throw new Error('failed to load');
        return sizes[url];
    };
    const gif = await pickGif(results, { orientation: 'landscape', random: first, measure });
    assert.equal(gif.id, '3');
    assert.equal(results[2].width, 8);
    assert.equal(asked.length, 3);
    // Sizes are not measured when any shape is fine.
    asked.length = 0;
    await pickGif(gifs([0, 0]), { orientation: 'any', measure });
    assert.equal(asked.length, 0);
});

test('shapes fall back to landscape', () => {
    assert.equal(normalizeOrientation('portrait'), 'portrait');
    assert.equal(normalizeOrientation('square'), 'landscape');
});

const answer = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('a search returns the usable results, best first', async () => {
    const results = await searchGifs('giphy', { key: 'k', term: 'hi', rating: 'g' }, { fetchImpl: answer(200, giphyAnswer) });
    assert.deepEqual(results.map(r => r.id), ['a1', 'c3']);
});

test('no key, a refused key and rate limits give clear errors', async () => {
    await assert.rejects(searchGifs('giphy', { key: '', term: 'hi' }), GifSearchError);
    await assert.rejects(searchGifs('giphy', { key: 'k', term: 'hi' }, { fetchImpl: answer(403, {}) }), /refused the API key/);
    await assert.rejects(searchGifs('klipy', { key: 'k', term: 'hi' }, { fetchImpl: answer(429, {}) }), /too many searches/);
});

test('a blocked request is retried once through the proxy', async () => {
    const seen = [];
    const fetchImpl = async url => {
        seen.push(url);
        if (seen.length === 1) throw new TypeError('Failed to fetch');
        return { ok: true, status: 200, json: async () => giphyAnswer };
    };
    const results = await searchGifs('giphy', { key: 'k', term: 'hi' }, { fetchImpl });
    assert.equal(results[0].id, 'a1');
    assert.equal(seen.length, 2);
    assert.ok(seen[1].startsWith('/proxy/https://api.giphy.com/'));
});

test('nothing found gives an empty list, and an empty term does not search', async () => {
    assert.deepEqual(await searchGifs('giphy', { key: 'k', term: 'zzz' }, { fetchImpl: answer(200, { data: [] }) }), []);
    let called = false;
    assert.deepEqual(await searchGifs('giphy', { key: 'k', term: '' }, { fetchImpl: async () => { called = true; } }), []);
    assert.equal(called, false);
});
