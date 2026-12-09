/**
 * GIF search on Giphy and KLIPY: building the request, reading the answer, choosing a result.
 * (Tenor is not offered: Google shut its API down on 30 June 2026.)
 *
 * Both services are called straight from the browser. If the browser blocks that (a network or
 * CORS error), the request is retried once through SillyTavern's CORS proxy, which only exists
 * when `enableCorsProxy: true` is set in SillyTavern's config.yaml.
 */

export const PROVIDERS = {
    giphy: { label: 'Giphy', keySetting: 'giphyKey' },
    klipy: { label: 'KLIPY', keySetting: 'klipyKey' },
};
export const DEFAULT_PROVIDER = 'giphy';
export const RATINGS = ['g', 'pg', 'pg-13', 'r'];
export const DEFAULT_RATING = 'pg-13';

/** How many of the best matches a result is chosen from, so the same word does not always give the same GIF. */
const CHOOSE_FROM = 3;
const RESULTS_REQUESTED = 8;

export function normalizeProvider(value) {
    return Object.hasOwn(PROVIDERS, value) ? value : DEFAULT_PROVIDER;
}

export function normalizeRating(value) {
    return RATINGS.includes(value) ? value : DEFAULT_RATING;
}

/** The search address for a provider. */
export function buildSearchUrl(provider, { key, term, rating, customerId }) {
    const q = encodeURIComponent(term);
    if (provider === 'klipy') {
        const params = new URLSearchParams({ q: term, per_page: String(RESULTS_REQUESTED), page: '1', rating: normalizeRating(rating) });
        if (customerId) params.set('customer_id', customerId);
        return `https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/search?${params}`;
    }
    return `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(key)}&q=${q}&limit=${RESULTS_REQUESTED}&rating=${normalizeRating(rating)}&lang=en`;
}

function httpsUrl(value) {
    return typeof value === 'string' && /^https:\/\//i.test(value) ? value : '';
}

function giphyResults(json) {
    const items = Array.isArray(json?.data) ? json.data : [];
    const results = [];
    for (const item of items) {
        const images = item?.images ?? {};
        // Smaller renditions first: they load quickly in a chat. "original" can be several MB.
        const picked = ['downsized', 'fixed_height', 'downsized_medium', 'original']
            .map(name => images[name])
            .find(rendition => httpsUrl(rendition?.url));
        if (!picked) continue;
        results.push({ id: String(item.id ?? ''), title: String(item.title ?? ''), url: picked.url, width: Number(picked.width) || 0, height: Number(picked.height) || 0 });
    }
    return results;
}

/** The GIF address inside a KLIPY item's file list. The answer's exact shape is not fully documented, so several layouts are tried. */
function klipyFileUrl(files) {
    if (!files || typeof files !== 'object') return null;
    for (const size of ['md', 'sm', 'hd', 'xs']) {
        const entry = files[size]?.gif;
        if (httpsUrl(entry?.url)) return entry;
    }
    if (httpsUrl(files.gif?.url)) return files.gif;
    return null;
}

function klipyResults(json) {
    const data = json?.data;
    const items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    const results = [];
    for (const item of items) {
        const entry = klipyFileUrl(item?.file) ?? klipyFileUrl(item?.files);
        if (!entry) continue;
        results.push({ id: String(item.slug ?? item.id ?? ''), title: String(item.title ?? ''), url: entry.url, width: Number(entry.width) || 0, height: Number(entry.height) || 0 });
    }
    return results;
}

/** The usable results in an answer, best first. */
export function parseResults(provider, json) {
    return provider === 'klipy' ? klipyResults(json) : giphyResults(json);
}

/** One result, picked at random from the best few. */
export function chooseGif(results, random = Math.random) {
    if (!results.length) return null;
    const pool = results.slice(0, CHOOSE_FROM);
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

export class GifSearchError extends Error {}

async function fetchJson(url, fetchImpl, useProxy) {
    let response;
    try {
        response = await fetchImpl(url);
    } catch (error) {
        if (!useProxy) throw new GifSearchError('Could not reach the GIF service (network error).');
        try {
            response = await fetchImpl(`/proxy/${url}`);
        } catch {
            throw new GifSearchError('Could not reach the GIF service. If the browser blocked it, set enableCorsProxy: true in SillyTavern\'s config.yaml.');
        }
    }
    if (response.status === 401 || response.status === 403) throw new GifSearchError('The GIF service refused the API key.');
    if (response.status === 429) throw new GifSearchError('The GIF service says too many searches; try again later.');
    if (!response.ok) throw new GifSearchError(`The GIF service answered HTTP ${response.status}.`);
    try {
        return await response.json();
    } catch {
        throw new GifSearchError('The GIF service sent an answer that could not be read.');
    }
}

/**
 * Searches one provider and returns the chosen GIF, or null when nothing matched.
 * @returns {Promise<{id: string, title: string, url: string, width: number, height: number}|null>}
 */
export async function searchGif(provider, options, { fetchImpl = (...args) => fetch(...args), useProxy = true, random = Math.random } = {}) {
    const name = normalizeProvider(provider);
    if (!options.key) throw new GifSearchError(`No ${PROVIDERS[name].label} API key is set.`);
    if (!options.term) return null;
    const json = await fetchJson(buildSearchUrl(name, options), fetchImpl, useProxy);
    return chooseGif(parseResults(name, json), random);
}
