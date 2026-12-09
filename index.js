/**
 * Shiro Gifs for SillyTavern.
 *
 * When a character's reply contains a tag like [gif: facepalm], this extension takes the tag out of
 * the message, searches Giphy or KLIPY for those words, and shows the GIF inside the message, after
 * the paragraph the tag was in. The result is saved with the message, so reloading the chat shows
 * the same GIF and never searches again. Small arrows on the GIF step through the GIFs found so
 * far; the right arrow on the last one searches for another.
 *
 * The GIF is not stored as SillyTavern media: the extension draws it itself, so SillyTavern's picture
 * toolbar does not appear and nothing is ever sent to the model. Nothing is added to the prompt:
 * tell the model about the tag in your preset.
 */

import { DEFAULT_EVERY, gifAllowed, parseEvery, stripGifTags } from './src/tags.js';
import { findAnchorChild } from './src/place.js';
import {
    DEFAULT_ORIENTATION,
    DEFAULT_PROVIDER,
    DEFAULT_RATING,
    GifSearchError,
    ORIENTATIONS,
    PROVIDERS,
    RATINGS,
    normalizeOrientation,
    normalizeProvider,
    normalizeRating,
    pickGif,
    searchGifs,
} from './src/providers.js';

const MODULE = 'shiro_gifs';
const LOG_PREFIX = '[Shiro Gifs]';
const TITLE = 'Shiro Gifs';

const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    provider: DEFAULT_PROVIDER,
    giphyKey: '',
    klipyKey: '',
    rating: DEFAULT_RATING,
    orientation: DEFAULT_ORIENTATION,
    every: DEFAULT_EVERY,
    customerId: '',
});

// Generations that are not replies in the chat.
const SKIPPED_TYPES = new Set(['quiet', 'impersonate', 'first_message', 'command', 'extension']);
// New text replaces the old, so a GIF from the previous version of the message goes too.
const REPLACING_TYPES = new Set(['swipe', 'regenerate']);

// -- Small helpers ----------------------------------------------------------

function ctx() {
    return SillyTavern.getContext();
}

function settings() {
    const store = ctx().extensionSettings;
    if (!store[MODULE] || typeof store[MODULE] !== 'object') store[MODULE] = { ...DEFAULT_SETTINGS };
    const current = store[MODULE];
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        if (!(key in current)) current[key] = value;
    }
    return current;
}

function save() {
    ctx().saveSettingsDebounced();
}

/** An anonymous id some GIF services ask for with every search. Made once and kept in the settings. */
function customerId() {
    const s = settings();
    if (!s.customerId) {
        s.customerId = globalThis.crypto?.randomUUID?.() ?? `shiro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        save();
    }
    return s.customerId;
}

function currentKey() {
    const s = settings();
    return String(s[PROVIDERS[normalizeProvider(s.provider)].keySetting] || '').trim();
}

function notify(kind, text) {
    const toast = globalThis.toastr?.[kind];
    if (toast) toast.call(globalThis.toastr, text, TITLE);
    else console.log(LOG_PREFIX, text);
}

let warnedAboutKey = false;

function searchAll(term) {
    const s = settings();
    return searchGifs(s.provider, {
        key: currentKey(),
        term,
        rating: s.rating,
        customerId: customerId(),
    });
}

/** The width and height of a picture, found by loading it. Used when the service does not send sizes. */
function measureImage(url, timeoutMs = 5000) {
    return new Promise(resolve => {
        const image = new Image();
        const finish = value => {
            clearTimeout(timer);
            image.onload = image.onerror = null;
            resolve(value);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        image.onload = () => finish({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => finish(null);
        image.src = url;
    });
}

function pick(results, exclude) {
    return pickGif(results, { orientation: settings().orientation, exclude, measure: measureImage });
}

// -- The GIF stored on a message -------------------------------------------------
//
// message.extra.shiro_gif = { term, provider, anchor, block, items: [{ url, id }], index }
//   anchor: the end of the paragraph before the tag; the GIF is shown after that paragraph
//           ('' = before the first paragraph, null = not recorded)
//   block: how many blocks of text came before the tag; used when the anchor cannot be found
//          (null = at the end)
//   items: every GIF found for this message; index: the one shown

/** Takes a 0.1.0 GIF out of the message's SillyTavern media (it was stored there before 0.2.0). */
function dropLegacyMedia(message, url) {
    const media = message.extra?.media;
    if (!url || !Array.isArray(media)) return;
    message.extra.media = media.filter(item => item?.url !== url);
    if (!message.extra.media.length) {
        delete message.extra.media;
        delete message.extra.media_display;
        delete message.extra.media_index;
        delete message.extra.inline_image;
    } else {
        message.extra.media_index = Math.max(0, Math.min(message.extra.media_index ?? 0, message.extra.media.length - 1));
    }
}

/** The message's GIF record, with a 0.1.0 record upgraded to the current layout. */
function ownGif(message) {
    const own = message?.extra?.shiro_gif;
    if (!own || typeof own !== 'object') return null;
    if (!Array.isArray(own.items)) {
        dropLegacyMedia(message, own.url);
        own.items = own.url ? [{ url: own.url, id: own.id ?? '' }] : [];
        own.index = 0;
        own.anchor = null;
        own.block = null;
        delete own.url;
        delete own.id;
        ctx().saveChat?.();
    }
    if (!own.items.length) return null;
    own.index = Math.max(0, Math.min(Number(own.index) || 0, own.items.length - 1));
    return own;
}

function removeOwnGif(message) {
    const own = message.extra?.shiro_gif;
    if (!own) return;
    dropLegacyMedia(message, own.url);
    delete message.extra.shiro_gif;
}

// -- Drawing the GIF inside the message -------------------------------------------

function buildInline(own) {
    const item = own.items[own.index];
    const wrap = $('<div class="shirogifs-inline"></div>');
    const image = $('<img class="shirogifs-img" decoding="async">').attr({ src: item.url, alt: own.term, title: own.term });
    image.on('error', () => wrap.addClass('shirogifs-broken'));
    const controls = $('<div class="shirogifs-controls"></div>');
    const previous = $('<div class="shirogifs-prev fa-solid fa-chevron-left" title="Previous GIF"></div>');
    if (own.index === 0) previous.addClass('shirogifs-disabled');
    const counter = $('<div class="shirogifs-counter"></div>').text(`${own.index + 1}/${own.items.length}`);
    const next = $('<div class="shirogifs-next fa-solid fa-chevron-right" title="Next GIF (searches for a new one after the last)"></div>');
    controls.append(previous, counter, next);
    wrap.append(image, controls);
    return wrap;
}

function signature(own) {
    return `${own.items[own.index].url}|${own.index}|${own.items.length}|${own.term}`;
}

/**
 * Where a message's GIF belongs inside its drawn text: after the paragraph the tag followed, found
 * by the remembered end of that paragraph; failing that, by counting paragraphs; failing that, at
 * the end. Returns { mode: 'start' | 'end' } or { mode: 'after', element }.
 */
function targetFor(text, own) {
    if (own.anchor === '') return { mode: 'start' };
    if (own.anchor) {
        const element = findAnchorChild(text[0], own.anchor, '.shirogifs-inline');
        if (element) return { mode: 'after', element };
    }
    const block = Number.isInteger(own.block) ? own.block : Infinity;
    const paragraphs = text.children('p');
    if (block <= 0) return { mode: 'start' };
    if (block >= paragraphs.length) return { mode: 'end' };
    return { mode: 'after', element: paragraphs[block - 1] };
}

function isInPlace(gif, text, target) {
    if (gif.parent()[0] !== text[0]) return false;
    if (target.mode === 'start') return gif.prevAll().length === 0;
    if (target.mode === 'end') return gif.nextAll('p').length === 0;
    return gif.prev()[0] === target.element;
}

/**
 * Makes sure every message that has a GIF shows it in the right place in its text. Safe to run any
 * number of times; it does nothing when everything is already in place. Runs after SillyTavern
 * redraws a message, which wipes the GIF.
 */
function placeGifs() {
    const context = ctx();
    $('#chat .mes').each(function () {
        const element = $(this);
        const message = context.chat?.[Number(element.attr('mesid'))];
        const text = element.find('.mes_text').first();
        const existing = text.children('.shirogifs-inline').first();
        const own = message ? ownGif(message) : null;
        if (!own) {
            if (existing.length) existing.remove();
            return;
        }
        // Do not draw into the box while the message is being edited.
        if (!text.length || text.find('.edit_textarea').length) return;

        let gif = existing;
        if (!gif.length || gif.attr('data-sig') !== signature(own)) {
            gif = buildInline(own).attr('data-sig', signature(own));
            existing.remove();
        }
        const target = targetFor(text, own);
        if (isInPlace(gif, text, target)) return;
        if (target.mode === 'start') text.prepend(gif);
        else if (target.mode === 'end') text.append(gif);
        else $(target.element).after(gif);
    });
}

let placePending = false;
function schedulePlace() {
    if (placePending) return;
    placePending = true;
    requestAnimationFrame(() => {
        placePending = false;
        try {
            placeGifs();
        } catch (error) {
            console.error(LOG_PREFIX, 'Could not place a GIF', error);
        }
    });
}

function watchChat() {
    const chat = document.getElementById('chat');
    if (!chat) return;
    new MutationObserver(records => {
        // Our own GIF being drawn is not a reason to look again.
        if (records.every(record => $(record.target).closest('.shirogifs-inline').length)) return;
        schedulePlace();
    }).observe(chat, { childList: true, subtree: true });
}

// -- Finding GIFs -------------------------------------------------------------------

/** Results of the last search for a message, so stepping to another GIF does not search again. Lost on reload. */
const resultsCache = new WeakMap();

async function attachGif(message, gif, placement) {
    const context = ctx();
    // The chat was closed or changed while the search ran.
    if (context.chat.indexOf(message) < 0) return;
    message.extra = message.extra && typeof message.extra === 'object' ? message.extra : {};
    // One GIF record per message.
    if (message.extra.shiro_gif) return;
    message.extra.shiro_gif = {
        term: placement.term,
        provider: normalizeProvider(settings().provider),
        anchor: typeof placement.anchor === 'string' ? placement.anchor : null,
        block: Number.isInteger(placement.block) ? placement.block : null,
        items: [{ url: gif.url, id: gif.id }],
        index: 0,
    };
    placeGifs();
    await context.saveChat();
    setTimeout(() => context.scrollOnMediaLoad?.(), 100);
}

async function findAndAttach(message, placement) {
    try {
        const results = await searchAll(placement.term);
        const gif = await pick(results, new Set());
        if (!gif) {
            notify('info', `No GIF found for "${placement.term}".`);
            return;
        }
        resultsCache.set(message, { term: placement.term, provider: normalizeProvider(settings().provider), results });
        await attachGif(message, gif, placement);
    } catch (error) {
        console.error(LOG_PREFIX, error);
        notify('warning', error instanceof GifSearchError ? error.message : `Could not add a GIF: ${error?.message || error}`);
    }
}

const rerolling = new WeakSet();

/** Adds another GIF for the same words to the message and shows it. */
async function reroll(message) {
    if (rerolling.has(message)) return;
    const own = ownGif(message);
    if (!own) return;
    if (!currentKey()) {
        notify('warning', `No ${PROVIDERS[normalizeProvider(settings().provider)].label} API key is set.`);
        return;
    }
    rerolling.add(message);
    const image = $(`#chat .mes[mesid="${ctx().chat.indexOf(message)}"] .shirogifs-img`).addClass('fa-fade');
    try {
        const provider = normalizeProvider(settings().provider);
        let cached = resultsCache.get(message);
        if (!cached || cached.term !== own.term || cached.provider !== provider) {
            cached = { term: own.term, provider, results: await searchAll(own.term) };
            resultsCache.set(message, cached);
        }
        const gif = await pick(cached.results, new Set(own.items.map(item => item.url)));
        if (!gif) {
            notify('info', `No other GIFs found for "${own.term}".`);
            return;
        }
        // The chat or message changed while the search ran.
        if (!ctx().chat.includes(message) || ownGif(message) !== own) return;
        own.items.push({ url: gif.url, id: gif.id });
        own.index = own.items.length - 1;
        placeGifs();
        await ctx().saveChat();
    } catch (error) {
        console.error(LOG_PREFIX, error);
        notify('warning', error instanceof GifSearchError ? error.message : `Could not find another GIF: ${error?.message || error}`);
    } finally {
        rerolling.delete(message);
        image.removeClass('fa-fade');
    }
}

async function stepGif(message, direction) {
    const own = ownGif(message);
    if (!own) return;
    if (direction === 'previous') {
        if (own.index === 0) return;
        own.index--;
    } else if (own.index < own.items.length - 1) {
        own.index++;
    } else {
        await reroll(message);
        return;
    }
    placeGifs();
    await ctx().saveChat();
}

function bindControls() {
    $(document).on('click', '.shirogifs-prev, .shirogifs-next', function (event) {
        event.preventDefault();
        event.stopPropagation();
        const button = $(this);
        const message = ctx().chat?.[Number(button.closest('.mes').attr('mesid'))];
        if (message) stepGif(message, button.hasClass('shirogifs-prev') ? 'previous' : 'next');
    });
}

// -- Reading new replies ---------------------------------------------------------

const rerenderAfterTags = new WeakSet();

/**
 * Takes the tag out of a new reply (and out of its swipe), so it neither shows nor goes back to the
 * model, then looks for a GIF in the background. The text is cleaned straight away; the GIF
 * follows when the search is done.
 */
function onMessageReceived(messageId, type) {
    if (!settings().enabled || SKIPPED_TYPES.has(type)) return;
    const context = ctx();
    const message = context.chat?.[messageId];
    if (!message || message.is_user || message.is_system) return;
    if (REPLACING_TYPES.has(type)) removeOwnGif(message);
    const stripped = stripGifTags(message.mes);
    if (!stripped.changed) return;
    message.mes = stripped.text;
    if (Array.isArray(message.swipes) && Number.isInteger(message.swipe_id) && message.swipe_id < message.swipes.length) {
        message.swipes[message.swipe_id] = stripped.text;
    }
    if (typeof message.extra?.display_text === 'string') {
        message.extra.display_text = stripGifTags(message.extra.display_text).text;
    }
    rerenderAfterTags.add(message);
    // Streamed replies are already on screen; others are drawn right after this event.
    if ($(`#chat .mes[mesid="${messageId}"]`).length) context.updateMessageBlock?.(messageId, message);

    const [placement] = stripped.placements;
    if (!placement || message.extra?.shiro_gif) return;
    if (!currentKey()) {
        if (!warnedAboutKey) {
            warnedAboutKey = true;
            notify('warning', `A reply asked for a GIF, but no ${PROVIDERS[normalizeProvider(settings().provider)].label} API key is set.`);
        }
        return;
    }
    if (!gifAllowed(context.chat, message, settings().every)) {
        console.debug(LOG_PREFIX, 'Cooldown: no GIF for this reply.');
        return;
    }
    findAndAttach(message, placement);
}

/**
 * A swipe or regenerate is about to replace the last reply, so its GIF goes now, not when the new
 * text has finished arriving. (A swipe back to an older version of the reply does not bring it back.)
 */
function onGenerationStarted(type, _options, dryRun) {
    if (dryRun || !REPLACING_TYPES.has(type) || !settings().enabled) return;
    const message = ctx().chat?.at(-1);
    if (!message || message.is_user || !message.extra?.shiro_gif) return;
    removeOwnGif(message);
    placeGifs();
    ctx().saveChat?.();
}

function onMessageRendered(messageId) {
    const context = ctx();
    const message = context.chat?.[messageId];
    if (!message || !rerenderAfterTags.has(message)) return;
    rerenderAfterTags.delete(message);
    context.updateMessageBlock?.(messageId, message);
}

// -- Settings panel ----------------------------------------------------------

async function runTest() {
    const label = PROVIDERS[normalizeProvider(settings().provider)].label;
    if (!currentKey()) {
        notify('warning', `Enter a ${label} API key first.`);
        return;
    }
    try {
        const results = await searchAll('hello');
        const gif = await pick(results, new Set());
        if (!gif) notify('info', `${label} works, but found nothing for "hello".`);
        else notify('success', `${label} works. Found a GIF on ${new URL(gif.url).hostname}.`);
    } catch (error) {
        notify('error', error instanceof GifSearchError ? error.message : `Test failed: ${error?.message || error}`);
    }
}

async function renderSettings() {
    const response = await fetch(new URL('./settings.html', import.meta.url));
    $('#extensions_settings2').append(await response.text());
    const s = settings();

    $('#shirogifs_enabled').prop('checked', s.enabled).on('change', function () {
        settings().enabled = $(this).prop('checked');
        save();
    });
    $('#shirogifs_provider').val(normalizeProvider(s.provider)).on('change', function () {
        settings().provider = normalizeProvider($(this).val());
        warnedAboutKey = false;
        save();
    });
    for (const [id, field] of [['shirogifs_giphy_key', 'giphyKey'], ['shirogifs_klipy_key', 'klipyKey']]) {
        $(`#${id}`).val(s[field]).on('input', function () {
            settings()[field] = String($(this).val() || '').trim();
            warnedAboutKey = false;
            save();
        });
    }
    $('.shirogifs-key-toggle').on('click', function () {
        const input = $(this).siblings('input');
        const hidden = input.attr('type') === 'password';
        input.attr('type', hidden ? 'text' : 'password');
        $(this).toggleClass('fa-eye', !hidden).toggleClass('fa-eye-slash', hidden);
    });
    $('#shirogifs_rating').empty().append(RATINGS.map(value => $('<option>').val(value).text(value.toUpperCase())))
        .val(normalizeRating(s.rating)).on('change', function () {
            settings().rating = normalizeRating($(this).val());
            save();
        });
    $('#shirogifs_orientation').empty().append(ORIENTATIONS.map(value => $('<option>').val(value).text(value[0].toUpperCase() + value.slice(1))))
        .val(normalizeOrientation(s.orientation)).on('change', function () {
            settings().orientation = normalizeOrientation($(this).val());
            save();
        });
    $('#shirogifs_every').val(parseEvery(s.every)).on('change', function () {
        settings().every = parseEvery($(this).val());
        $(this).val(settings().every);
        save();
    });
    $('#shirogifs_test').on('click', runTest);
}

async function init() {
    settings();
    try {
        await renderSettings();
    } catch (error) {
        console.error(LOG_PREFIX, 'Could not render the settings panel', error);
    }
    bindControls();
    watchChat();
    const context = ctx();
    context.eventSource.on(context.eventTypes.GENERATION_STARTED, onGenerationStarted);
    context.eventSource.on(context.eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    context.eventSource.on(context.eventTypes.CHARACTER_MESSAGE_RENDERED, onMessageRendered);
    context.eventSource.on(context.eventTypes.CHAT_CHANGED, () => setTimeout(schedulePlace, 0));
    // Messages already drawn before this extension loaded.
    schedulePlace();
}

jQuery(async () => {
    try {
        await init();
    } catch (error) {
        console.error(LOG_PREFIX, 'Failed to start', error);
    }
});
