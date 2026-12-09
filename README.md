# Shiro Gifs

A SillyTavern extension. When a character's reply contains a tag like `[gif: facepalm]`, the extension takes the tag out of the message, searches Giphy or KLIPY for those words, and attaches the GIF it finds to the message. The GIF is saved with the message, so reloading the chat never searches again.

Nothing is added to the prompt. Tell the model about the tag in your preset.

## The tag the model should write

```
[gif: search words]
```

- Square brackets, the word `gif`, a colon, then 1 to 5 plain English words: `[gif: facepalm]`, `[gif: awkward silence]`.
- No other brackets or line breaks inside it.
- At most one per reply, on its own line at the very end. The extension finds it anywhere, but the end is easiest for a model to get right.
- Letter case and extra spaces do not matter.

## What happens

1. A reply finishes.
2. The extension removes the tag from the stored text (and from the swipe), so it never shows and never goes back to the model.
3. It searches the chosen service and picks one of the best three matches at random, so the same words do not always give the same GIF.
4. The GIF is attached under the message and saved with the chat.

If a tag arrives during the cooldown, the tag is removed and no GIF is shown. If nothing matches, or the search fails, the tag is still removed and a notice appears. Only the first tag in a reply is used.

## Install

SillyTavern → Extensions → Install extension → paste `https://github.com/rayansaki/Shiro-gifs`.

## Settings

| Setting | What it does |
|---|---|
| Turn tags into GIFs | Master switch. |
| GIF service | Giphy or KLIPY. Tenor is not offered: Google shut its API down on 30 June 2026. |
| API keys | One field per service. Saved in SillyTavern's settings file in plain text, where other extensions can read them. |
| Content rating | The highest rating allowed (G, PG, PG-13, R). Default PG-13. |
| At most one GIF every N replies | Default 3: a reply with a GIF is followed by two without one. Hidden replies count. |
| Test search | Searches for "hello" and tells you whether the key works. |

## Notes

- GIFs are linked from the service's own servers, not copied into SillyTavern, so they take no space on your volume.
- Keep "Send inline media" off in SillyTavern so the GIFs are not sent to the model.
- Searches run in the browser. If the browser blocks one, the extension retries through SillyTavern's CORS proxy, which needs `enableCorsProxy: true` in `config.yaml`.
- Giphy and KLIPY free keys have request limits and their own terms; check them when you make a key.

## Not yet checked in SillyTavern (0.1.0)

- That each swipe of a reply keeps its own GIF (or none).
- KLIPY: its answer format is only partly documented, so the code accepts several layouts. If the Test search finds nothing, send me the answer.
- That the GIF shows when it arrives after the reply has finished streaming.

## Development

`npm test` runs the tests for the tag parser, the cooldown and the search code. They use no SillyTavern code.
