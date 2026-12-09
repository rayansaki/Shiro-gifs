/**
 * Shiro Gifs for SillyTavern.
 *
 * When a character's reply contains a tag like [gif: facepalm], this extension takes the tag out of
 * the message, searches Giphy or KLIPY for those words, and attaches the GIF it finds to the message.
 * The result is saved with the message, so reloading the chat shows the same GIF and never searches
 * again. Nothing is added to the prompt: tell the model about the tag in your preset.
 */

import { DEFAULT_EVERY, gifAllowed, parseEvery, stripGifTags } from './src/tags.js';
import {
    DEFAULT_PROVIDER,
    DEFAULT_RATING,
    GifSearchError,
    PROVIDERS,
    RATINGS,
    normalizeProvider,
    normalizeRating,
    searchGif,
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

async function search(term) {
    const s = settings();
    return searchGif(s.provider, {
        key: currentKey(),
        term,
        rating: s.rating,
        customerId: customerId(),
    });
}

// -- Putting a GIF on a message ------------------------------------------------

/** Takes a GIF this extension added out of a message (before a swipe or regenerate puts new text in). */
function removeOwnGif(message) {
    const own = message.extra?.shiro_gif;
    if (!own) return;
    if (Array.isArray(message.extra.media)) {
        message.extra.media = message.extra.media.filter(item => item?.url !== own.url);
        message.extra.media_index = Math.max(0, Math.min(message.extra.media_index ?? 0, message.extra.media.length - 1));
        if (!message.extra.media.length) {
            delete message.extra.media;
            delete message.extra.media_display;
            delete message.extra.media_index;
            delete message.extra.inline_image;
        }
    }
    delete message.extra.shiro_gif;
}

async function attachGif(message, gif, term) {
    const context = ctx();
    const messageId = context.chat.indexOf(message);
    // The chat was closed or changed while the search ran.
    if (messageId < 0) return;
    message.extra = message.extra && typeof message.extra === 'object' ? message.extra : {};
    // One GIF per message.
    if (message.extra.shiro_gif) return;
    context.ensureMessageMediaIsArray?.(message);
    if (!Array.isArray(message.extra.media)) message.extra.media = [];
    if (!message.extra.media.length && !message.extra.media_display) message.extra.media_display = 'gallery';
    // A message that already shows media as a gallery keeps doing so.
    message.extra.inline_image = !(message.extra.media.length && !message.extra.inline_image);
    message.extra.media.push({ url: gif.url, type: 'image', title: term, source: 'generated' });
    message.extra.media_index = message.extra.media.length - 1;
    message.extra.shiro_gif = { term, provider: normalizeProvider(settings().provider), id: gif.id, url: gif.url };
    const element = $(`#chat .mes[mesid="${messageId}"]`);
    if (element.length) context.appendMediaToMessage(message, element);
    await context.saveChat();
    setTimeout(() => context.scrollOnMediaLoad?.(), 100);
}

async function findAndAttach(message, term) {
    try {
        const gif = await search(term);
        if (!gif) {
            notify('info', `No GIF found for "${term}".`);
            return;
        }
        await attachGif(message, gif, term);
    } catch (error) {
        console.error(LOG_PREFIX, error);
        notify('warning', error instanceof GifSearchError ? error.message : `Could not add a GIF: ${error?.message || error}`);
    }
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

    const [term] = stripped.terms;
    if (!term || message.extra?.shiro_gif) return;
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
    findAndAttach(message, term);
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
        const gif = await search('hello');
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
    const context = ctx();
    context.eventSource.on(context.eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    context.eventSource.on(context.eventTypes.CHARACTER_MESSAGE_RENDERED, onMessageRendered);
}

jQuery(async () => {
    try {
        await init();
    } catch (error) {
        console.error(LOG_PREFIX, 'Failed to start', error);
    }
});
