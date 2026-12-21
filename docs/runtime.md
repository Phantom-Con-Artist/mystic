# Mystic application runtime

Mystic packages trusted frontend code in a native desktop executable. Vite runs at build time. QuickJS runs the installed app. A retained Rust layout tree, software rasterizer and native window handle presentation. There is no local web server or browser process.

## Try an installed app

From the repository root with Node 24, Rust stable and native build prerequisites installed, run the following commands.

```sh
npm ci
npm run package -- examples/daybook.tsx examples/daybook.json
./target/apps/mystic.daybook/mystic
```

Use `mystic.exe` on Windows. Create a task with Enter, check it off, open Completed, then close and reopen. Search and delete operate on the same saved collection. Daybook uses React DOM, React Router, Lucide icons and regular CSS. It runs offline. Studio remains available through `npm run studio` and keeps notes in memory.

## Port an entry point

Use an installed project’s JS, TS, JSX or TSX entry module. Import CSS and images through Vite. Include a Vue single-file component through a JS or TS entry. Mystic creates the mount element, so scripts and markup from an HTML shell must move into the entry. A minimal manifest for a React project using `createRoot(document.getElementById("root"))` looks like this.

```json
{
  "id": "org.example.planner",
  "root": "root",
  "title": "Planner",
  "width": 960,
  "height": 640,
  "base": "https://planner.example/",
  "origins": ["https://api.example"]
}
```

```sh
npm run package -- path/to/main.tsx path/to/manifest.json
```

The command builds the release executable and copies it with the Mystic and font licenses into `target/apps/org.example.planner/`. Rebuild after source or manifest changes. Every build replaces `dist/`. Run builds and tests sequentially. Package once on each target OS and review third-party license obligations before redistribution. This command produces a local build without an installer or signing.

| Field | Meaning |
|---|---|
| id | Stable storage namespace and output directory. Use a unique explicit ID per app. The fallback uses the entry filename and can collide. |
| root | Mount element ID, default `app`. |
| title, width, height | Initial native window title and logical dimensions. Dimensions default to 660 × 440, or 900 × 620 with the frameless host. |
| base | Initial app URL and base for relative URLs. Defaults to `https://mystic.invalid/`. No document is downloaded. |
| origins | Exact HTTP(S) and WS(S) origins enabled for the corresponding clients. The default is an empty list. The base origin also needs an entry to permit requests. |

## Application services

- **HTTP** — `fetch`, `Request`, `Response`, `Headers`, UTF-8 text, JSON, URL-encoded bodies, Blob, ArrayBuffer and typed array views. Read responses with `arrayBuffer()`, `bytes()`, `blob()`, `json()` or `text()`. Check `response.ok` for HTTP status. Worker threads handle I/O. The native client permits eight outstanding requests, a 15-second timeout and 4 MiB each way. Redirects are never followed. Aborting rejects the promise while a started request can still finish on the server. No cookies, streaming bodies or multipart uploads. This client has no browser CORS enforcement. Keep origin lists narrow.
- **WebSockets** — Add an exact origin such as `wss://api.example` separately from its HTTPS entry. The native client uses Tungstenite and rustls. Text, ArrayBuffer and Blob messages, subprotocol requests, close status and events are available. Limits are eight sockets and 4 MiB per message. Outgoing queues are bounded. The integration test uses loopback WS. Public WSS services have not been tested.
- **IndexedDB** — `indexedDB.open`, version changes, transactions, object stores, indexes, cursors and key ranges use the pinned fake-indexeddb engine. Mystic persists each committed write to an atomic per-profile `indexeddb.json` snapshot with a 32 MiB serialized limit. Aborts leave the prior snapshot intact. Failed commits abort the transaction. The JS serializer supports common structured data and typed arrays. Avoid opaque host objects, Blob records and non-finite numbers. Full snapshots can block the UI and expand binary data. Use small datasets and one writer process per profile. Recheck the private storage hooks in build.mjs before upgrading the engine.
- **Storage** — Use the method APIs on `localStorage` and `sessionStorage`. The former writes a per-app file atomically under the OS local data directory in `Mystic/<id>/storage.json`. The serialized limit is 5 MiB. Writes are synchronous and concurrent app instances can overwrite each other. Save on meaningful actions, avoid storing secrets and handle write failures. Session storage ends at process exit.
- **Navigation** — Same-origin links, URL parsing, URLSearchParams, history state, back and forward traversal, popstate and hash changes support in-process routing. There is no external page loading or multi-document navigation.
- **DOM and input** — Selector queries, classList, dataset, fragments, HTML parsing, cloning, capture and bubble listeners, mutation and resize observers, keyboard input, form submission, required fields, checkboxes, radios, expandable select lists, multi-select, draggable ranges, number/date stepping, reset, custom validity and string FormData entries. Date and color values use text editing with validation. Layout reads reflect the last committed frame. Use ResizeObserver for measurements after mounting.
- **Styling** — Imported styles compile at build time. Style elements and sheet insertion/deletion use a runtime parser and join the same cascade. Width and height media conditions in pixels work with matchMedia. Full CSSOM, dynamic keyframes and arbitrary CSS syntax are outside this subset.
- **Text and SVG** — Adjacent text and simple inline spans in paragraphs can share wrapping, colors, font sizes and line breaks. Line height and basic white-space modes affect measurement and paint. Inline SVG uses the native vector pipeline, including currentColor and path icons. Keep markup under 262,144 JS string units. External SVG resource paths are disabled.
- **Canvas 2D** — Native tiny-skia bitmaps with fill, stroke, rectangles, Bézier curves, ellipses, arcs, clipping, linear gradients, transforms, global alpha, selected composite modes, text measurement and fill, image drawing, RGBA readback/writeback and PNG export. A canvas is limited to 8,388,608 pixels. No WebGL, Path2D objects, filters, radial gradients or full browser text metrics.
- **Layout and type** — Adaptive grid repeats, implicit tracks, grid flow, logical spacing, order, wrap reversal, CSS font shorthand, bold and italic Noto Sans subsets, letter spacing, case transforms, text decoration and single-line ellipsis. Text wrapping uses shaped advances before extra letter spacing. The included faces cover common Latin, Greek and Cyrillic text. General downloadable fonts are unavailable.
- **Motion** — See the [GSAP and Lenis test](motion.md) for a runnable example and limitations of the CPU transform path.

## Limits and verification

Trusted bundles only. QuickJS bytecode runs under a watchdog. Native calls can still block. See [the production report](production-status.md). Avoid unsanitized HTML. The renderer has its own vertical stacking and flex defaults. Inline elements with independent boxes or interaction, font variants, complex nested scrolling, arbitrary transforms, native date/file pickers, audio/video, workers and full browser API compatibility remain incomplete or absent. Verify the actual libraries and layouts your app relies on.

```sh
npm run test:features
npm run test:runtime
npm run test:motion
npm run test:daybook
./target/apps/mystic.daybook/mystic --snapshot target/inbox.png --passive --inspect
```

The runtime test starts a loopback API on a temporary port, builds a client for that origin, runs it twice and deletes the temporary profile. Daybook tests use a separate temporary profile. A regular snapshot uses memory-only storage. Set `MYSTIC_DATA_DIR` to a disposable directory to share state across launches. The same override redirects normal window storage. The passive flag suppresses simulated Tab and Enter. Use `--wait-ms=500` to allow startup work before scripted input. Inspection prints semantic content and checks incremental output against a fresh repaint. Use non-sensitive fixtures.
