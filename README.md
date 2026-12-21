<div align="center">

# Mystic

**A browserless 2D desktop runtime for React, Vue and JavaScript apps.**

[![Status: under development](https://img.shields.io/badge/status-under%20development-orange)](#project-status)
[![Desktop CI](https://github.com/Phantom-Con-Artist/mystic/actions/workflows/desktop.yml/badge.svg)](https://github.com/Phantom-Con-Artist/mystic/actions/workflows/desktop.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](#license)
[![Rust: stable](https://img.shields.io/badge/rust-stable-B7410E?logo=rust)](https://www.rust-lang.org)
[![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS-lightgrey)](#platform-support)

<img src="docs/images/studio.png" alt="The Mystic studio example, a frameless React notes app with a sidebar, an illustrated header and a multiline editor" width="760">

<sub>Studio running on Linux. Mystic draws the title bar, editor and SVG landscape on the CPU.</sub>

</div>

---

## Project status

Mystic bundles a frontend with Vite and embeds it in a Rust executable. QuickJS runs the JavaScript, Taffy computes the layout and tiny-skia paints the window. The installed app runs without Chromium, a system WebView, Node.js or a local web server.

> [!IMPORTANT]
> **Under development.** Mystic is suitable for controlled Linux pilots with trusted bundles. It implements part of the DOM, CSS and Web APIs. Test your app's dependencies, layout and input behavior before shipping. The [development report](docs/production-status.md) covers measurements, verification and remaining release work.

[Run an example](#getting-started) · [Package an app](#using-mystic-with-your-own-app) · [Runtime guide](docs/runtime.md) · [GSAP and Lenis](docs/motion.md) · [Testing](#testing)

## Getting started

Install [Node.js](https://nodejs.org) 24 with npm, [stable Rust](https://www.rust-lang.org/tools/install) and a native C compiler and linker for QuickJS. On Linux, use an X11 or Wayland session to open a window. Headless snapshots work without a display.

```sh
git clone https://github.com/Phantom-Con-Artist/mystic.git
cd mystic
npm ci
npm run studio
npm start
```

Drag the title bar to move Studio, double-click it to maximize or restore, and drag an edge to resize. **Studio keeps notes in memory.** For an example that saves data across launches, run `npm run daybook` followed by `npm start`.

## Examples

Each build replaces `dist/`. Run builds and tests sequentially. Use `npm start` to launch the last app you built.

| Example | Build command | What to try |
|---|---|---|
| [Studio](examples/studio.tsx) | `npm run studio` | Search notes, edit multiple lines and use the frameless window controls. |
| [Daybook](examples/daybook.tsx) | `npm run daybook` | Create a task, navigate with React Router and reopen the app to check persistence. |
| [Motion study](examples/motion.ts) | `npm run motion` | Replay a GSAP timeline, scroll with Lenis and inspect the Canvas 2D artwork. |
| [Field notes gallery](examples/gallery.tsx) | `npm run gallery` | Filter a scrollable list and compare embedded raster and SVG images. |
| [React counter](examples/react.tsx) | `npm run build` | Change React state with the pointer and keyboard. |
| [Vue counter](examples/vue.ts) | `npm run vue` | Run a Vue 3 single-file component with its own styles. |
| [Plain JS](examples/plain.js) | `node build.mjs examples/plain.js && cargo build --release --locked` | Use the DOM directly. |

<p align="center">
  <img src="docs/images/daybook.png" width="49%" alt="Daybook showing three tasks in a React Router inbox">
  <img src="docs/images/motion.png" width="49%" alt="Motion study showing Canvas record covers, waveform bars and the Replay motion button">
</p>

## Using Mystic with your own app

Start with a JS, TS, JSX or TSX entry module. Import Vue single-file components, CSS and assets from that entry. Mystic creates a mount element with the ID `app` by default. Move any initialization from your HTML shell into the entry. Vite transpiles TypeScript, so run your project's type checker separately.

Try packaging the included Daybook app first.

```sh
npm run package -- examples/daybook.tsx examples/daybook.json
./target/apps/mystic.daybook/mystic
```

Use `mystic.exe` on Windows. For your own project, replace those two paths with the entry module and a JSON manifest. Choose a unique `id` for the output folder and saved data. Set `root` to the ID your app mounts into.

```json
{
  "id": "org.example.planner",
  "root": "root",
  "title": "Planner",
  "width": 960,
  "height": 640,
  "origins": []
}
```

```sh
npm run package -- path/to/main.tsx path/to/manifest.json
```

The executable embeds the bundle at compile time. Rebuild after changing the entry, styles, assets or manifest. Network access defaults to an empty list of allowed origins. See the [runtime guide](docs/runtime.md) for HTTP and WebSocket configuration, storage paths, API limits and routing.

### Styles and images

Import stylesheets and assets from your entry, as you would with Vite.

```tsx
import "./app.css";
import logo from "./logo.svg";

<img src={logo} alt="Mystic" style={{ width: 48, height: 48 }} />
```

Use `object-fit: cover` or `contain` for proportional image sizing. Prefer paths over `<text>` in SVG files, because embedded SVG fonts and external resources are not supported.

### Frameless windows

Mystic exposes a small global `Mystic` object for native window control. Call `Mystic.frameless()` before mounting, mark a drag region with `data-drag`, and wire up accessible buttons.

```tsx
import { useState } from "react";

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

## Features

| Area | Supported today |
|---|---|
| Frameworks | React 19, React Router, Vue 3, plain JavaScript, TypeScript, JSX and compatible npm libraries |
| Layout and styling | Flexbox, grid, logical spacing, CSS Modules, custom properties, media queries, injected stylesheets and selected CSS math functions |
| Motion | CSS transitions, keyframes, `requestAnimationFrame`, nested 2D transforms and a [tested GSAP and Lenis example](docs/motion.md) |
| Typography | Shaped bidirectional text, basic inline spans, wrapping, ellipsis and bundled Noto Sans regular, bold, italic and bold italic faces |
| Input | Multiline editing, selection, undo, clipboard, composition events, pointer capture, cancelable `beforeinput`, keyboard focus and two-axis scrolling |
| Forms | Checkboxes, radios, selects, ranges, number and date stepping, validation, reset, submit and string FormData entries |
| Graphics | PNG, JPEG, WebP, inline and imported SVG, gradients, Canvas 2D paths, images, text, pixel access and PNG export |
| App services | History, URLs, binary fetch and WebSockets, local and session storage, and IndexedDB backed by per-profile snapshots |
| Desktop | Native or frameless windows, display scaling, app-drawn controls and an AccessKit accessibility tree enabled by default |

## Supported web platform subset

Expand the sections below for compatibility details. The [runtime guide](docs/runtime.md) covers network, database, Canvas and other API limits.

<details>
<summary><strong>CSS selectors and cascade</strong></summary>

- Tags, classes, IDs, attribute presence, equality and substring operators, groups, child, descendant, adjacent and general sibling combinators
- `:root`, `:first-child`, `:last-child`, `:nth-child()`, `:only-child`, `:empty`, `:is()`, `:where()`, `:not()`
- `:hover`, `:focus`, `:focus-within`, `:disabled`, `:checked`, `:required`, `:enabled`, `:read-only`, `:placeholder-shown`
- Specificity, source order, inline overrides and stylesheet `!important`
- Inheritance of color, font size and custom properties, including `var()` with fallbacks
- Media queries on min/max width and height in px, plus units `px`, `em`, `rem` (16px base), `vw`, `vh`
- Nested `calc()`, `clamp()`, `min()` and `max()` with numeric arithmetic (percentage arithmetic is not supported)
- CSS Modules through Vite class names

</details>

<details>
<summary><strong>Layout, paint and animation</strong></summary>

- Flexbox with direction and wrap reversal, ordering, grow, shrink, basis, gaps, selected `align-items` and `justify-content` values, `place-items`
- Grid with px, `fr` and `auto` tracks, numeric `repeat()`, `auto-fit`, `auto-fill`, simple `minmax()`, implicit tracks, start and end lines, spans
- Absolute positioning with insets, basic sticky and fixed positioning, `z-index` among siblings, `aspect-ratio`, `box-sizing: content-box`
- Horizontal and vertical scrolling, draggable thumbs, focus reveal and rounded clipping of overflowing descendants
- Solid backgrounds, angled linear and radial gradients with color stops, uniform borders, independent corner radii and isolated group opacity
- A single outer `box-shadow`, drawn as a layered approximation
- Ordered 2D transforms with translation, rotation, scale, skew and matrices, including inverse transforms for pointer hit testing
- Canvas 2D drawing, pixel access, text, images and PNG export
- Bundled bold and italic face subsets, letter spacing, text decoration, case transforms and single-line ellipsis
- Comma-separated transitions and animations with `linear`, `ease*`, `cubic-bezier()` and `steps()` timing, finite or infinite iteration counts, `alternate`/`reverse`, `animation-play-state` and fill modes

</details>

<details>
<summary><strong>Differences from browser defaults</strong></summary>

- Containers stack children vertically by default. Explicit flex containers default to rows, and row children without a width or `flex-grow` share the space equally.
- Line height defaults to 1.5 × the font size and can be set for static text. Text wraps at word boundaries, then at glyph boundaries.
- Simple inline spans can share a line. Complex inline boxes and full CSS stacking contexts remain incomplete.
- Layout reads reflect the last committed frame. Use `ResizeObserver` when you need measurements after mounting.
- Keyboard focus moves between visible, enabled controls with Tab and Shift+Tab. Enter and Space activate buttons.

</details>

<details>
<summary><strong>Text editing and clipboard</strong></summary>

- Grapheme-aware arrow keys, Home and End, and selection with Shift or mouse drag
- Ctrl/⌘ with A, X, C, V, Z and Shift+Z, plus Ctrl+Y for redo
- `select()`, `selectionStart`, `selectionEnd` and `setSelectionRange()` with UTF-16 indices
- Clipboard access only happens in response to the corresponding shortcut, and transfers are plain text. Password fields block copy and cut.
- IME preedit and commit handling with scripted coverage. Native input methods still need verification. Rich text and full bidirectional selection remain incomplete.

</details>

<details>
<summary><strong>Accessibility</strong></summary>

The default `accessibility` feature publishes a flat [AccessKit] tree with label, button, link, radio, checkbox, input, multiline input and image roles. It includes names (`aria-label`, `alt`), masked password values, focus, disabled state and physical bounds. Focus and click actions flow back to the app, and `aria-hidden` excludes subtrees. ARIA relationships, text selection ranges and live regions are not implemented yet. Test with real assistive technology on each platform before relying on it.

</details>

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

1. Vite bundles one entry. PostCSS compiles imported styles. Sharp normalizes raster assets and the build preserves SVG source data.
2. QuickJS runs the embedded app. The host updates affected DOM branches, reuses computed styles and sends changed nodes through direct Rust calls. Hit data travels in a typed array. The frame bridge uses no JSON serialization.
3. Taffy retains layout geometry. COSMIC Text shapes text and the layout engine reuses measurements. The painter skips clipped operations while retaining offscreen geometry for focus and scrolling.
4. The renderer compares paint operations, indexes them by damaged 96 × 96 pixel tiles and reuses buffers. Softbuffer presents the affected regions when the window buffer can be reused.

## Performance

On a Ryzen 5 3450U running Linux, a 960 × 640 workload with 500 mounted rows and 4,508 retained nodes measured the following CPU times. Each value is the median of six changed updates during optimization, before the final input changes. The measurements include host work and painting and exclude display presentation.

| Update | Before | After |
|---|---:|---:|
| Typing | 615.29 ms | 6.02 ms |
| Row class change | 1,257.93 ms | 5.89 ms |
| Hover | 470.71 ms | 5.37 ms |
| Scroll | 29.40 ms | 9.49 ms |

The first rendered list update still took 759 ms in a single sample. The separate GSAP and Lenis run measured **8.40 ms median and 21.00 ms p95** across 178 changed updates including startup and scrolling. The slowest update took 228 ms. Sustained 60 FPS remains unverified. See the [measurement details and caveats](docs/production-status.md#measurements).

## Headless snapshots and profiling

After `npm run studio`, replay input and a display-scale change in a headless window.

```sh
target/release/mystic --snapshot target/studio.png --passive --inspect \
  --verify-frames --size=900x620 --scale=1.25 \
  --event=point:320,325 --event=release --event=text:hello \
  --event=resize:1000x700@1.5 --stats --timing
```

| Flag | Effect |
|---|---|
| `--snapshot <file.png>` | Render without a window and save the result. Pass this flag first. |
| `--passive` · `--wait-ms=500` | Suppress the default Tab and Enter input or allow startup timers to run before replay. |
| `--size=900x620` · `--scale=1.25` | Set the logical viewport and number of physical pixels per logical pixel. |
| `--event=point:X,Y` · `--event=release` · `--event=text:hello` | Send pointer and text events in order. |
| `--event=resize:1000x700@1.5` | Resize the viewport and change the display scale during replay. |
| `--frame-ms=16.666667` | Advance the snapshot clock in fixed steps for repeatable animation tests. |
| `--inspect` · `--verify-frames` | Print semantics and compare the final frame with a full repaint, or compare every rendered frame. |
| `--stats` · `--timing` | Print operation counts, damaged pixels and tiles, or host and paint time in microseconds per rendered update. |
| `--click X Y` | Click after saving the snapshot and print the resulting text. |

Snapshots use a private clipboard and memory-only storage by default. Set `MYSTIC_DATA_DIR` to a temporary directory to test persistence across launches. This override also applies to normal windows. Diagnostic output and screenshots can contain app data. Use non-sensitive fixtures.

## Testing

Run `npm ci` first. Build an entry before running Cargo tests so the embedded bundle exists. The [Desktop workflow](.github/workflows/desktop.yml) runs framework, runtime, feature, Daybook, motion and Rust checks on Linux, Windows and macOS.

```sh
npm test                    # CSS, gallery, plain JS, Vue and React
npm run test:incremental    # Incremental cascade versus full resolution
npm run test:composition    # Transforms, clipping, opacity, scale and repaint checks
npm run test:input          # Pointer, keyboard and composition events
npm run test:workload       # 500 mounted rows and update timings
npm run test:features       # Layout, Canvas, forms, binary HTTP, WebSockets and IndexedDB
npm run test:runtime        # DOM, injected CSS, HTTP, storage and history
npm run test:motion         # GSAP and Lenis
npm run test:daybook        # Packaged app across restarts
npm run test:studio         # Editing, clipboard, window commands and scrolling
cargo test --release --locked
```

On Linux, `npm run test:native` exercises Daybook and Studio in an isolated X11 session. Install Xvfb, xauth, Openbox, xdotool, xwininfo, xclip and dbus-run-session first. See the [native test script](tests/native-x11.sh) for the interactions it checks.

## Platform support

| Target | Validation |
|---|---|
| Linux | Development platform. Headless rendering and X11 window interactions tested with Xvfb and Openbox. Native Wayland checks remain open. |
| Windows | Desktop CI target. Native interaction and accessibility checks remain open. |
| macOS | Desktop CI target. Native interaction and accessibility checks remain open. |

## Building for distribution

Build on each target OS. `npm run package` copies the executable, Mystic licenses and [font license](OFL.txt) to `target/apps/<id>/`. The executable includes QuickJS, host scripts, fonts and app assets. The system supplies the windowing libraries. Linux x86-64 release executables measured **15.50 MiB for Studio** and **15.36 MiB for Motion** with accessibility enabled.

After bundling an entry with `node build.mjs`, you can also build directly into `target/release/`.

| Command | Use |
|---|---|
| `cargo build --release --locked` | Default build with accessibility |
| `cargo build --release --locked --no-default-features` | Omit the AccessKit adapter for footprint comparisons |
| `cargo build --release --locked --features system-fonts` | Allow system font fallback. This adds startup work and can change metrics between machines. |

Review third-party licenses and include required notices before redistribution. The packaging command produces a local build. Installers and code signing remain separate work.

## Project structure

| Source | Responsibility |
|---|---|
| [build.mjs](build.mjs), [css.mjs](css.mjs), [package-app.mjs](package-app.mjs) | Vite, CSS compilation, assets and per-app packaging |
| [platform.js](src/platform.js), [host.js](src/host.js), [dom.js](src/dom.js), [styles.js](src/styles.js) | Web APIs, DOM, cascade and animation |
| [input.js](src/input.js), [edit.js](src/edit.js), [forms.js](src/forms.js), [editor.rs](src/editor.rs) | Events, form controls and shaped text editing |
| [main.rs](src/main.rs), [runtime.rs](src/runtime.rs) | QuickJS bridge, execution limits and error reporting |
| [layout.rs](src/layout.rs), [transform.rs](src/transform.rs) | Taffy geometry, text layout, transforms and hit testing |
| [paint.rs](src/paint.rs), [render.rs](src/render.rs), [canvas.rs](src/canvas.rs), [vector.rs](src/vector.rs) | CPU painting, damage tracking, Canvas and SVG |
| [window.rs](src/window.rs), [access.rs](src/access.rs), [clipboard.rs](src/clipboard.rs) | Window events, presentation, accessibility and clipboard |
| [services.rs](src/services.rs), [sockets.rs](src/sockets.rs), [database.js](src/database.js) | Network clients and persistence |
| [snapshot.rs](src/snapshot.rs), [tests](tests), [examples](examples) | Headless replay, test scenes and demo apps |

## Limitations and security

- **Run trusted code only.** Mystic has no sandbox. QuickJS has a 256 MiB heap limit and a bytecode watchdog with default budgets of 15 seconds at startup and 2.5 seconds afterward. Native calls can still block the process.
- **Keep allowed origins narrow.** HTTP(S) and WS(S) use separate exact origins. The client has no browser CORS enforcement. The test suites use loopback servers. Public TLS and WSS interoperability still need validation.
- **Use one writer per profile.** Local storage and IndexedDB write synchronous snapshots with serialized limits of 5 MiB and 32 MiB respectively. Large writes can pause the UI. IndexedDB uses a pinned version of `fake-indexeddb` with custom persistence hooks.
- **Check library requirements.** Full inline layout, CSSOM, Web Animations, rich text, touch gestures, 3D, media playback and broad browser or Node API compatibility are outside the current implementation. Svelte and Angular have not been validated.

## Roadmap

- Reduce startup cost and worst-case frame times on long lists and high-DPI displays.
- Extend inline formatting, CSS sizing, shadow rendering and text editing.
- Validate native IME, screen readers, window controls and clipboard behavior on each desktop target.
- Improve persistence under concurrent writes and verify external HTTPS and WSS connections.
- Complete redistribution notices, installers and signing.

## Contributing

Open an issue to discuss larger changes. Include a regression test for rendering changes and compare incremental output with a full repaint where relevant. Run `npm test`, `cargo test --release --locked` and `npm run test:studio` before submitting a pull request. Report changes in binary size and responsiveness.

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
