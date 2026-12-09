/**
 * Finding a spot in a drawn message from the remembered end of a paragraph. The only part of the
 * extension that reads the page; it takes the message's text box and returns an element.
 */

import { normalizeText } from './tags.js';

const MARKUP = /[*_~`#>\\]/;

/**
 * The text of a box as a reader sees it, normalized like the raw reply, plus the text node each
 * character came from.
 */
function readableText(root, skipSelector) {
    const owners = [];
    let text = '';
    const walker = root.ownerDocument.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (skipSelector && node.parentElement?.closest(skipSelector)) continue;
        for (const character of node.data) {
            if (MARKUP.test(character)) continue;
            if (/\s/.test(character)) {
                if (!text || text.endsWith(' ')) continue;
                text += ' ';
            } else {
                text += character;
            }
            owners.push(node);
        }
    }
    return { text, owners };
}

/**
 * The child of `root` (the message's text box) that holds the end of `anchor`, or null when the
 * anchor is not there or appears more than once (too short to tell which is meant).
 * @param {Element} root
 * @param {string} anchor  from anchorFor() in tags.js
 * @param {string} [skipSelector]  text inside matching elements is ignored (the GIF itself)
 * @returns {Element|null}
 */
export function findAnchorChild(root, anchor, skipSelector = '') {
    const wanted = normalizeText(anchor);
    if (!root || !wanted) return null;
    const { text, owners } = readableText(root, skipSelector);
    const at = text.indexOf(wanted);
    if (at < 0 || text.indexOf(wanted, at + 1) >= 0) return null;
    let node = owners[at + wanted.length - 1];
    while (node && node.parentNode !== root) node = node.parentNode;
    return node && node.nodeType === 1 ? node : null;
}
