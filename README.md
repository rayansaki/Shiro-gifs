# Shiro Gifs

A SillyTavern extension. When a character's reply contains a tag like `[gif: facepalm]`, the extension takes the tag out of the message, searches Giphy or KLIPY for those words, and shows the GIF inside the message, right after the paragraph the tag was in. The GIF is saved with the message, so reloading the chat never searches again.

Nothing is added to the prompt. Tell the model about the tag in your preset.

## The tag the model should write

```
[gif: search words]
```

- Square brackets, the word `gif`, a colon, then 1 to 5 plain English words: `[gif: facepalm]`, `[gif: awkward silence]`.
- No other brackets or line breaks inside it.
- At most one per reply. Put it on its own line directly after the paragraph it reacts to: the GIF appears there. A tag in the middle of a paragraph puts the GIF after that paragraph; a tag at the very end puts it at the end.
- Letter case and extra spaces do not matter.

## What happens

1. A reply finishes.
2. The extension removes the tag from the stored text (and from the swipe), so it never shows and never goes back to the model.
3. It searches the chosen service (20 results), prefers the shape you chose, and picks one of the best three at random, so the same words do not always give the same GIF.
4. The GIF is drawn inside the message and saved with the chat.

If a tag arrives during the cooldown, the tag is removed and no GIF is shown. If nothing matches, or the search fails, the tag is still removed and a notice appears. Only the first tag in a reply is used.

## Arrows on the GIF

Hover over a GIF (on a touch screen the arrows are always faintly visible) to see small arrows and a counter.

- **Left** goes back to the previous GIF.
- **Right** goes to the next one. On the last one it finds another GIF for the same words and adds it, so the counter grows (2/2, 3/3, ...). Earlier ones stay available with the left arrow.
- It reuses the results of the first search while the chat stays open, so stepping through does not use up your key's request limit. After a reload, the first new GIF searches again.
- When every result has been shown, a notice says no other GIFs were found.

The GIF is drawn by this extension, not stored as SillyTavern picture media. That is why SillyTavern's picture toolbar (zoom, caption, delete) and swipe arrows do not appear on it, the "Image Swipe Behavior" setting does not matter, and the GIF is never sent to the model. There is no separate delete for one GIF; regenerate or swipe the reply, or turn the extension off.

## Install

SillyTavern → Extensions → Install extension → paste `https://github.com/rayansaki/Shiro-gifs`.

## Settings

| Setting | What it does |
|---|---|
| Turn tags into GIFs | Master switch. |
| GIF service | Giphy or KLIPY. Tenor is not offered: Google shut its API down on 30 June 2026. |
| API keys | One field per service. Saved in SillyTavern's settings file in plain text, where other extensions can read them. |
| Content rating | The highest rating allowed (G, PG, PG-13, R). Default PG-13. |
| Preferred shape | Landscape (default), any, or portrait. Wide GIFs are chosen when there are any among the results; if there are none, any shape is used. If the service does not send sizes, the extension loads up to eight results in the background to measure them. |
| At most one GIF every N replies | Default 3: a reply with a GIF is followed by two without one. Hidden replies count. |
| Test search | Searches for "hello" and tells you whether the key works. |

## Notes

- GIFs are linked from the service's own servers, not copied into SillyTavern, so they take no space on your volume.
- Searches run in the browser. If the browser blocks one, the extension retries through SillyTavern's CORS proxy, which needs `enableCorsProxy: true` in `config.yaml`.
- Giphy and KLIPY free keys have request limits and their own terms; check them when you make a key.
- Chats with a GIF from 0.1.0 are upgraded automatically the first time they are shown.
- Paragraphs are counted by blank lines. A reply with lists or code blocks may place the GIF one paragraph off. If a reply has no blank-line paragraphs, the GIF goes at the end.

## Not yet checked in SillyTavern (0.2.0)

- That each swipe of a reply keeps its own GIF (or none), and how the GIF behaves when a message is edited.
- KLIPY: its answer format is only partly documented, so the code accepts several layouts.
- Another extension that redraws message text could make the GIF flicker for a moment before it is put back.

## Development

`npm test` runs the tests for the tag parser, the cooldown, the shape choice and the search code. They use no SillyTavern code.
