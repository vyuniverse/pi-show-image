# pi-show-image

Pi extension that displays image files inline in the terminal using the [Kitty graphics protocol](https://sw.kovidgoyal.net/kitty/graphics-protocol/). Works in Ghostty, Kitty, WezTerm, Warp, and iTerm2.

The built-in `read` tool already does this for native Pi models. Cursor models use Cursor’s own `read`, which returns text metadata only. This package registers a custom `show_image` tool that Pi (and Cursor via the pi-cursor-sdk bridge as `pi__show_image`) can call so the image still renders in the TUI.

## Install

```bash
pi install git:github.com/vyuniverse/pi-show-image
```

HTTPS URL also works:

```bash
pi install https://github.com/vyuniverse/pi-show-image
```

Then restart pi or run `/reload`.

## Usage

Display an image immediately, without an LLM turn:

```text
/icat test1.png
/show test1.png
```

Or ask the agent to show a file (the agent calls `show_image`):

```text
show test1.png
```

Supported types: `png`, `jpg`/`jpeg`, `gif`, `webp`, `bmp`, `avif`, `svg`. Paths are relative to the session working directory, absolute, or `~/...`.

With Cursor models, the tool is exposed as `pi__show_image`. If the model uses Cursor `read` instead, ask it to use `pi__show_image`.

Requires `terminal.showImages` enabled in Pi settings (default on).

## Layout

```text
extensions/show-image.ts   # the extension
package.json               # Pi package manifest
LICENSE                    # MIT
```

## License

[MIT](LICENSE) © 2026 vyniverse
