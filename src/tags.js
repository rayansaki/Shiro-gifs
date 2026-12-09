/**
 * The [gif: search words] tag: finding it, taking it out of a reply, and the cooldown that limits
 * how often a reply may get a GIF. Pure functions with no SillyTavern or browser dependencies, so
 * they can be tested on their own.
 */

export const DEFAULT_EVERY = 3;
/** Giphy's search term limit; KLIPY has none that is documented, so the same cap is used for both. */
export const MAX_TERM_LENGTH = 50;

// "[gif: facepalm]", any letter case, spaces allowed around the colon and inside the brackets.
// The words may not contain brackets or line breaks.
const TAG = /\[\s*gif\s*:\s*([^\[\]\n]{1,120}?)\s*\]/gi;

/** A search term made safe to send: plain spaces, no quotes, cut to the length limit. */
export function cleanTerm(raw) {
    let term = String(raw ?? '')
        .replace(/["'`“”‘’]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (term.length > MAX_TERM_LENGTH) {
        term = term.slice(0, MAX_TERM_LENGTH);
        const lastSpace = term.lastIndexOf(' ');
        if (lastSpace > 20) term = term.slice(0, lastSpace);
    }
    return term.trim();
}

// Characters that Markdown turns into formatting, so they are not in the text a reader sees.
const MARKUP = /[*_~`#>\\]/g;
/** How much of the text before a tag is remembered to find the spot again in the drawn message. */
export const ANCHOR_LENGTH = 40;

/**
 * Text as it reads once drawn: HTML tags and Markdown marks removed, runs of white space turned
 * into one space. The extension compares the raw reply and the drawn message in this form.
 */
export function normalizeText(text) {
    return String(text ?? '').replace(/<[^>]*>/g, '').replace(MARKUP, '').replace(/\s+/g, ' ').trim();
}

/**
 * The end of the last paragraph before a tag, in normalized form (up to 40 characters), or '' when
 * nothing comes before it. Used to find the paragraph in the drawn message, because counting
 * paragraphs in the drawn message goes wrong when a reply has custom tags (<scene>, <tell>, ...)
 * that are drawn as something other than paragraphs.
 */
export function anchorFor(before) {
    const blocks = String(before ?? '').trimEnd().split(/\n[ \t]*\n/);
    return normalizeText(blocks[blocks.length - 1]).slice(-ANCHOR_LENGTH).trim();
}

/** How many blocks of text (separated by blank lines) a text has. */
export function countBlocks(text) {
    const trimmed = String(text ?? '').trim();
    return trimmed ? trimmed.split(/\n[ \t]*\n/).length : 0;
}

/**
 * Every tag in a text, in order, with its position and cleaned search term. `block` is how many
 * blocks of text come before the tag, counting the block the tag is in: the GIF is shown after
 * that many paragraphs.
 */
export function findGifTags(text) {
    const source = String(text ?? '');
    const tags = [];
    for (const match of source.matchAll(TAG)) {
        const before = source.slice(0, match.index).replace(/\[\s*gif\s*:[^\[\]\n]{0,120}\]/gi, '');
        tags.push({ start: match.index, end: match.index + match[0].length, term: cleanTerm(match[1]), block: countBlocks(before), anchor: anchorFor(before) });
    }
    return tags;
}

/**
 * Removes every tag from a text and returns the cleaned text and the search terms (empty ones
 * dropped). Spaces around a removed tag are tidied; a tag in the middle of a line keeps one space
 * between the words on either side.
 * @returns {{text: string, terms: string[], placements: {term: string, block: number, anchor: string}[], changed: boolean}}
 */
export function stripGifTags(text) {
    const source = String(text ?? '');
    const tags = findGifTags(source);
    if (!tags.length) return { text: source, terms: [], placements: [], changed: false };
    let result = '';
    let last = 0;
    for (const tag of tags) {
        let start = tag.start;
        let end = tag.end;
        while (start > last && (source[start - 1] === ' ' || source[start - 1] === '\t')) start--;
        while (end < source.length && (source[end] === ' ' || source[end] === '\t')) end++;
        // A tag alone on its line takes the line with it, so no blank line is left behind.
        const startsLine = start === 0 || source[start - 1] === '\n';
        if (startsLine && source[end] === '\n') end++;
        result += source.slice(last, start);
        const before = result.slice(-1);
        const after = source[end];
        if (before && after && !/\s/.test(before) && !/\s/.test(after)) result += ' ';
        last = end;
    }
    result += source.slice(last);
    result = result.replace(/\n{3,}/g, '\n\n').trim();
    const placements = tags.filter(tag => tag.term).map(tag => ({ term: tag.term, block: tag.block, anchor: tag.anchor }));
    return { text: result, terms: placements.map(item => item.term), placements, changed: true };
}

// -- Cooldown -------------------------------------------------------------------

/** A reply from the character: not the user's, and not one of SillyTavern's own notes (help, narrator, ...). */
export function isReply(message) {
    return Boolean(message) && !message.is_user && !message.extra?.type;
}

/** Whole number of replies, at least 1. */
export function parseEvery(value, fallback = DEFAULT_EVERY) {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number >= 1 ? number : fallback;
}

/**
 * How many replies there have been since the last message that got a GIF, counting the reply
 * being processed. Infinity when no message has had one. Hidden replies still count (hiding sets
 * `is_system` on a normal message, and skipping those would make the count jump around when a
 * tool such as MemoryBooks hides old messages).
 */
export function repliesSinceLastGif(chat, current) {
    const at = chat.indexOf(current);
    if (at < 0) return Infinity;
    let count = 0;
    for (let i = at; i >= 0; i--) {
        const message = chat[i];
        if (message !== current && message?.extra?.shiro_gif) return count;
        if (isReply(message)) count++;
    }
    return Infinity;
}

/** Whether the reply being processed may get a GIF, given "at most one every N replies". */
export function gifAllowed(chat, current, every) {
    return repliesSinceLastGif(chat, current) >= parseEvery(every);
}
