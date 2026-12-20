<div align="center">

# Mystic

**Run React, Vue and plain JavaScript apps as small native desktop apps, without a browser engine.**

[![Status: under development](https://img.shields.io/badge/status-under%20development-orange)](#project-status)
[![Desktop CI](https://github.com/Phantom-Con-Artist/mystic/actions/workflows/desktop.yml/badge.svg)](https://github.com/Phantom-Con-Artist/mystic/actions/workflows/desktop.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](#license)
[![Rust: stable](https://img.shields.io/badge/rust-stable-B7410E?logo=rust)](https://www.rust-lang.org)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS-lightgrey)](#platform-support)

<img src="docs/images/studio.png" alt="The Mystic studio example, a frameless React notes app with a sidebar, an illustrated header and a multiline editor" width="760">

<sub>The studio example: a React app in a frameless window, rendered on the CPU by Mystic. No Chromium, no WebView, no GPU.</sub>

</div>

---

## Project status

> [!WARNING]
> **Mystic is under active development and is not ready for production.** It is an experimental prototype for **trusted** app bundles. APIs, the supported CSS subset and the build pipeline change without notice. Native behaviour on Windows and macOS has not yet been verified by hand.

## Overview

Mystic is a lightweight desktop GUI engine for existing npm, JavaScript, TypeScript and frontend-framework apps. It is an alternative to shipping a whole browser through Electron, or depending on the system WebView through Tauri. Mystic compiles your app with Vite and embeds the bundle in a single Rust executable. At runtime it executes the bundle with QuickJS against a deliberately small DOM, lays it out with Taffy and draws every pixel on the CPU.

**Design goals**

- **Small**: one self-contained executable, with no browser engine, WebView or Node.js runtime on the target machine.
- **Consistent**: a bundled font and deterministic CPU rasterization. Tests check that incremental repaints match full repaints pixel for pixel.
- **Responsive**: incremental, damage-tracked rendering. Only changed nodes cross the JS boundary, and only damaged tiles are repainted.
- **No GPU required**: no 3D API or GPU backend, so it runs wherever a native window can be opened.

## Features

| Area | What works today |
|---|---|
| **Frameworks** | React 19, Vue 3 (including single-file components) and plain JS. TypeScript and JSX are transpiled by Vite. |
| **Layout** | Flexbox and grid via [Taffy], absolute positioning, z-index among siblings, aspect ratio, `display: none` |
| **Styling** | Build-time compiled CSS with cascade, specificity, inheritance, custom properties, media queries, `calc`/`clamp`/`min`/`max`, CSS Modules |
| **Motion** | CSS transitions and keyframe animations with easing, delays, iterations, direction, fill modes and pause |
| **Text** | Shaped, bidirectional text with [COSMIC Text], rustybuzz and swash, using the bundled Noto Sans font |
| **Editing** | `<input>` and `<textarea>`: selection, grapheme-aware navigation, undo and redo, clipboard shortcuts, committed IME text |
| **Scrolling** | Vertical wheel and touchpad scrolling, draggable scrollbar thumbs, Page Up/Down, focus reveal |
| **Images** | PNG, JPEG and WebP (normalized at build time), and SVG rendered at physical resolution with [resvg] |
| **Windows** | Native windows via [winit], or a frameless window with app-drawn controls and native minimize, maximize and close |
| **Accessibility** | An [AccessKit] tree with roles, names, focus, disabled state and bounds, on by default |

## How it works

```mermaid
flowchart LR
    app["Your app<br/>React · Vue · JS"] --> build["Vite + PostCSS<br/>build.mjs · css.mjs"]
    build --> bundle["dist/<br/>app.js · styles.js · images"]
    bundle -- "embedded at compile time" --> exe
    subgraph exe["mystic executable"]
        js["QuickJS<br/>DOM subset + CSS cascade"] -- "changed nodes only" --> layout["Taffy layout<br/>+ text shaping"]
        layout --> paint["Display list<br/>tiny-skia tile raster"]
        paint --> present["Winit + Softbuffer<br/>damaged-region present"]
        present -- "input events" --> js
    end
```

1. **Build.** `build.mjs` bundles one JS entry with Vite. `css.mjs` compiles the imported stylesheets (selectors, media queries, keyframes) into data the runtime can match quickly. Sharp normalizes raster images, and SVGs keep their original bytes.
2. **Run.** QuickJS executes the bundle against `src/host.js`, a limited DOM with events, timers, focus and scrolling. `src/styles.js` resolves the cascade.
3. **Bridge.** After each update the host compares computed styles, text and child order. Only changed nodes cross into Rust, as direct native calls with no JSON on the frame path.
4. **Layout and paint.** A retained Taffy tree produces geometry, clipping, hit-testing and accessibility data. The renderer matches stable paint IDs against the previous frame and repaints only damaged 96-pixel tiles with tiny-skia.
5. **Present.** Softbuffer copies only the changed regions to the window when the buffer age allows it.

| Layer | Implementation |
|---|---|
| Build | npm, Vite, `@vitejs/plugin-vue`, PostCSS, Sharp, Cargo |
| Runtime | Rust, QuickJS via [rquickjs] |
| Host | `src/host.js` (DOM subset), `src/styles.js` (cascade and animation), `src/edit.js` (editing) |
| Layout | [Taffy] (`src/layout.rs`) |
| Typography | COSMIC Text, rustybuzz, fontdb, swash, bundled Noto Sans |
| Painting | [tiny-skia], csscolorparser, usvg and resvg |
| Desktop | winit, Softbuffer, AccessKit, arboard |

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org) 24 with npm
- [Rust](https://www.rust-lang.org/tools/install), stable toolchain
- A C compiler (QuickJS is compiled from source by `rquickjs`)
- On Linux, an X11 or Wayland session for a visible window

### Build and run

```bash
git clone https://github.com/Phantom-Con-Artist/mystic.git
cd mystic
npm ci
npm run studio   # bundle the studio example and build the release executable
npm start        # run the most recently built bundle
```

In the studio, drag the title bar to move the window, double-click it to maximize or restore, and drag the outer 4-pixel edge to resize. Notes live in memory only and are lost when the window closes.

## Examples

| Example | Build command | What it shows |
|---|---|---|
| **Studio** | `npm run studio` | Frameless React notes app: custom window controls, search, scrolling list, multiline editor, SVG art |
| **Field notes gallery** | `npm run gallery` | Live filtering, scrollable lists, embedded raster and SVG images, keyframe progress bar |
| **React counter** | `npm run build` | React state, imported CSS, pointer and keyboard activation |
| **Vue counter** | `npm run vue` | A Vue 3 single-file component with a style block |
| **Plain JS** | `node build.mjs examples/plain.js && cargo build --release` | Framework-free DOM usage |

Each build replaces `dist/` and selects that example for the next `npm start`. Don't build two entries at the same time.

<p align="center">
  <img src="docs/images/gallery.png" alt="The field notes gallery example with a filter field, a trail list and an illustrated detail card" width="49%">
  <img src="docs/images/react-counter.png" alt="The React counter example showing a focus session counter with Add session and Reset buttons" width="49%">
</p>

## Using Mystic with your own app

Point the build at your entry file, then build the executable:

```bash
node build.mjs path/to/main.tsx
cargo build --release
./target/release/mystic
```

Rebuild after every JavaScript or CSS change: the executable embeds the bundle at compile time.

### Styles and images

Import stylesheets and assets from your entry, as you would with Vite:

```tsx
import "./app.css";
import logo from "./logo.svg";

<img src={logo} alt="Mystic" style={{ width: 48, height: 48 }} />
```

Use `object-fit: cover` or `contain` for proportional image sizing. Prefer paths over `<text>` in SVG files, because embedded SVG fonts and external resources are not supported.

### Frameless windows

Mystic exposes a small global `Mystic` object for native window control. Call `Mystic.frameless()` before mounting, mark a drag region with `data-drag`, and wire up accessible buttons:

```tsx
Mystic.frameless();

function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  Mystic.onMaximize = setMaximized;   // called when the native state changes
  return (
    <header>
      <div data-drag="true">My app</div>
      <button aria-label="Minimize" onClick={Mystic.minimize}>–</button>
      <button aria-label={maximized ? "Restore" : "Maximize"} onClick={Mystic.toggleMaximize}>□</button>
      <button aria-label="Close" onClick={Mystic.close}>×</button>
    </header>
  );
}
```

See [`examples/studio.tsx`](examples/studio.tsx) for a complete implementation. The window manager has the final say over these operations.

## Supported web platform subset

Mystic implements a **selective** subset of the DOM and CSS. It is not a browser, and apps that rely on unsupported features will render differently.

<details>
<summary><strong>CSS selectors and cascade</strong></summary>

- Tags, classes, IDs, attribute presence, equality and substring operators, groups, child, descendant, adjacent and general sibling combinators
- `:root`, `:first-child`, `:last-child`, `:nth-child()`, `:only-child`, `:empty`, `:is()`, `:where()`, `:not()`
- `:hover`, `:focus`, `:focus-within`, `:disabled`, `:enabled`, `:read-only`, `:placeholder-shown`
- Specificity, source order, inline overrides and stylesheet `!important`
- Inheritance of color, font size and custom properties; `var()` with fallbacks
- Media queries on min/max width and height in px; units `px`, `em`, `rem` (16px base), `vw`, `vh`
- Nested `calc()`, `clamp()`, `min()` and `max()` with numeric arithmetic (percentage arithmetic is not supported)
- CSS Modules through Vite class names

</details>

<details>
<summary><strong>Layout, paint and animation</strong></summary>

- Flexbox: direction (including reverse), grow, shrink, basis, wrap, gaps, selected `align-items` and `justify-content` values, `place-items`
- Grid: px, `fr` and `auto` tracks, numeric `repeat()`, simple `minmax()`, row sizing, start and end lines, spans
- Absolute positioning with insets, `z-index` among siblings, `aspect-ratio`, `box-sizing: content-box`
- Vertical scrolling via `overflow-y: auto | scroll`; rectangular clipping for `overflow: hidden`
- Solid backgrounds, evenly spaced linear gradients (downward or rightward), uniform borders and border radius, opacity
- A single outer `box-shadow`, drawn as a layered approximation
- `translateX` and `translateY` in px (no general transforms)
- Comma-separated transitions and animations with `linear`, `ease*`, `cubic-bezier()` and `steps()` timing, finite or infinite iteration counts, `alternate`/`reverse`, `animation-play-state` and fill modes

</details>

<details>
<summary><strong>Differences from browser defaults</strong></summary>

- Containers stack children vertically by default. Explicit flex containers default to rows, and row children without a width or `flex-grow` share the space equally.
- Line height is fixed at 1.5 × the font size. Text wraps at word boundaries, then at glyph boundaries.
- Opacity multiplies each descendant's paint rather than isolating the group.
- Rounded corners affect fills, but clipping of descendants is rectangular.
- Keyboard focus moves between visible, enabled controls with Tab and Shift+Tab. Enter and Space activate buttons.

</details>

<details>
<summary><strong>Text editing and clipboard</strong></summary>

- Grapheme-aware arrow keys, Home and End, and selection with Shift or mouse drag
- Ctrl/⌘ with A, X, C, V, Z and Shift+Z; Ctrl+Y also redoes
- `select()`, `selectionStart`, `selectionEnd` and `setSelectionRange()` with UTF-16 indices
- Clipboard access only happens in response to the corresponding shortcut, and transfers are plain text. Password fields block copy and cut.
- Not yet supported: IME preedit display, rich text, full bidirectional selection

</details>

<details>
<summary><strong>Accessibility</strong></summary>

The default `accessibility` feature publishes a flat [AccessKit] tree with label, button, input, multiline input and image roles. It includes names (`aria-label`, `alt`), masked password values, focus, disabled state and physical bounds. Focus and click actions flow back to the app, and `aria-hidden` excludes subtrees. ARIA relationships, text selection ranges and live regions are not implemented yet. Test with real assistive technology on each platform before relying on it.

</details>

## Headless snapshots and profiling

The executable has a headless mode for tests, screenshots and timing:

```bash
target/release/mystic --snapshot out.png --inspect \
  --event=point:320,325 --event=release --event=text:hello --timing
```

| Flag | Effect |
|---|---|
| `--snapshot <file.png>` | Render without a window and write a PNG. Must be the first argument. |
| `--inspect` | Print the semantic tree and window commands, and assert that the incremental output matches a fresh full repaint |
| `--event=point:X,Y` · `--event=release` · `--event=text:…` | Replay pointer and text input in order |
| `--timing` | Print host and paint microseconds per rendered tick (`tick_us <host> <paint>`) |
| `--click X Y` | Click at the given point and print the resulting text |

Snapshot mode uses a private, in-memory clipboard and never touches the system clipboard. `--inspect` prints on-screen text, so avoid running it on private data.

## Testing

```bash
npm test               # CSS unit checks, gallery, plain JS, Vue and React (leaves React selected)
cargo test --release   # Native geometry, text wrapping, AccessKit, incremental-vs-full pixel equality
npm run test:studio    # Rebuilds studio: editing, clipboard, window commands, scroll dragging, repaint equality
```

Run `npm run test:studio` last if you want the studio to stay selected. The [Desktop CI workflow](.github/workflows/desktop.yml) runs `npm test` and `cargo test` on Linux, Windows and macOS. Headless tests don't cover native window behaviour.

## Platform support

| Platform | Status |
|---|---|
| Linux | Primary development platform; built and launched natively |
| Windows | Experimental: covered by the CI matrix, native behaviour not yet verified by hand |
| macOS | Experimental: covered by the CI matrix, native behaviour not yet verified by hand |

## Building for distribution

Build on each target OS separately. `target/release/mystic` (`mystic.exe` on Windows) embeds QuickJS, your bundle, the host scripts and the Noto Sans font. Node.js is not needed at runtime, but the platform's windowing libraries are. A Linux release build with accessibility enabled is about **11.4 MiB**.

| Command | Use |
|---|---|
| `cargo build --release` | Default build with accessibility |
| `cargo build --release --no-default-features` | Omit the AccessKit adapter, for footprint comparisons |
| `cargo build --release --features system-fonts` | Allow system font fallback. This adds startup work and can change metrics between machines. |

If you redistribute builds, include [`OFL.txt`](OFL.txt) for the bundled font and review all dependency licenses. Installers and code signing are not provided yet.

## Project structure

```text
.
├── src/
│   ├── main.rs        QuickJS runtime, frame loop, CPU tile painter, headless CLI
│   ├── window.rs      winit window, Softbuffer presentation, input, native chrome
│   ├── layout.rs      Retained Taffy tree; paint, clip, hit-test and semantic output
│   ├── editor.rs      Shaped multiline text editing
│   ├── vector.rs      SVG parsing (usvg) and rasterization (resvg)
│   ├── clipboard.rs   Shortcut-gated plain-text clipboard (arboard)
│   ├── access.rs      AccessKit adapter
│   ├── host.js        DOM subset, events, timers, focus and scrolling
│   ├── styles.js      CSS cascade, variables, transitions and animations
│   └── edit.js        Input and textarea behaviour
├── examples/          Studio, gallery, React, Vue and plain JS apps
├── build.mjs          Vite bundling of one entry into dist/
├── css.mjs            Build-time CSS compilation
├── *.test.mjs         Headless end-to-end and CSS tests
└── .github/workflows/ Desktop CI (Linux, Windows, macOS)
```

## Limitations and security

- **Trusted code only.** Bundles run with no sandbox and no execution deadline. Malformed input, deep nesting or a failed native surface can end the process. Don't run untrusted bundles.
- **Not a browser.** There is no general browser or Node.js API compatibility, no complete Web Animations API, and no runtime stylesheet insertion.
- **No type checking.** TypeScript is transpiled without type checking.
- **Not yet supported:** general transforms, horizontal scrolling, touch gestures, inline formatting contexts, Gaussian shadow blur, rich text and persistent storage.
- **Resource limits.** SVG draws above 8 megapixels are skipped, and the raster cache evicts at 32 MiB. Avoid very large unbounded resources.
- **Frameworks.** Svelte and Angular have not been validated.

## Roadmap

- [x] React, Vue and plain JS bundles on QuickJS
- [x] Flexbox and grid layout, with a CSS subset including transitions and animations
- [x] Incremental, damage-tracked CPU rendering with pixel-equality tests
- [x] Text editing, clipboard, SVG and raster images, accessibility
- [x] Frameless windows with native window controls
- [ ] Profile and cut style-invalidation and hover cost; track p50/p95 frame times on 100- and 1,000-node scenes
- [ ] Inline formatting, Gaussian shadow blur and broader CSS sizing
- [ ] Horizontal scrolling and IME composition UI
- [ ] Verified Windows and macOS behaviour, with screen reader testing on each platform
- [ ] Resolution-aware image and vector scaling
- [ ] Error boundaries and JavaScript execution budgets
- [ ] Packaging: installers and code signing

## Contributing

Mystic is changing quickly, so please open an issue to discuss larger changes before starting work. Before sending a pull request:

1. Run `npm test`, `cargo test --release` and `npm run test:studio`.
2. Keep features browserless, and note the effect on binary size and responsiveness.
3. Add a regression test for rendering changes, including pixel-equality checks where relevant.

## License

Mystic is licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

at your option.

Unless you explicitly state otherwise, any contribution you intentionally submit for inclusion in this work, as defined in the Apache-2.0 license, will be dual licensed as above, without any additional terms or conditions.

The bundled [Noto Sans](https://fonts.google.com/noto/specimen/Noto+Sans) font is licensed under the SIL Open Font License 1.1 ([OFL.txt](OFL.txt)). Third-party crates and npm packages keep their own licenses.

## Acknowledgements

Mystic builds on [QuickJS] and [rquickjs], [Taffy], [tiny-skia], [COSMIC Text], [rustybuzz], [swash], [winit], [Softbuffer], [AccessKit], [resvg], [arboard] and [Vite].

[QuickJS]: https://bellard.org/quickjs/
[rquickjs]: https://github.com/DelSkayn/rquickjs
[Taffy]: https://github.com/DioxusLabs/taffy
[tiny-skia]: https://github.com/linebender/tiny-skia
[COSMIC Text]: https://github.com/pop-os/cosmic-text
[rustybuzz]: https://github.com/harfbuzz/rustybuzz
[swash]: https://github.com/dfrg/swash
[winit]: https://github.com/rust-windowing/winit
[Softbuffer]: https://github.com/rust-windowing/softbuffer
[AccessKit]: https://github.com/AccessKit/accesskit
[resvg]: https://github.com/linebender/resvg
[arboard]: https://github.com/1Password/arboard
[Vite]: https://vite.dev
