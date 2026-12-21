# Mystic development report · 21 December 2026

**Status — suitable for a controlled Linux pilot with trusted apps. General production readiness is still open.** Mystic remains a browserless CPU renderer using QuickJS, Rust, Taffy, tiny-skia, cosmic-text, winit, softbuffer and AccessKit. The measurements below use development builds of version 0.1.0 with the release profile.

## What changed

- Local DOM mutations now reuse unmodified branches, shared styles and repeated text measurements. Offscreen rows keep geometry and keyboard navigation while the painter discards clipped operations. Hit data crosses the JS boundary as a typed array.
- The renderer now indexes operations by damaged tile, reuses scratch buffers and accelerates aligned opaque fills. Added opacity groups, rounded descendant clipping, per-corner radii, angled linear and radial gradients with stops, ordered 2D transform matrices and inverse pointer tests.
- Added horizontal scrolling, draggable horizontal thumbs, basic sticky and fixed positioning, display scaling, monotonic animation callbacks and native cursor handling. Clicks activate on release. Added capture, cancelable beforeinput, IME preedit and commit handling, focus and visibility events.
- Added named JS error reports, a 256 MiB QuickJS heap limit, bytecode interruption and a limit on continuously saturated microtask queues. These controls do not sandbox code or interrupt blocking native functions.
- Added repeatable input, composition, incremental cascade, 500-row workload and native X11 tests. Snapshot options include `--size=640x480`, `--scale=1.25`, `--event=resize:470x370@1.5`, `--frame-ms=16.666667`, `--stats` and `--verify-frames`.

## Measurements

Fedora Linux x86-64, Ryzen 5 3450U, release build. The 960 × 640 workload mounted 500 rows with 4,508 retained nodes. These are CPU times for changed updates, including host work and painting. They exclude display presentation, executable launch and initial JS bundle evaluation. Results vary with machine load. The list measurements were collected during optimization, before the final input changes.

| Operation | Before | Optimized |
|---|---:|---:|
| First rendered update, single sample | 1,250.95 ms | 759.35 ms |
| Text change, median of 6 | 459.92 ms | 6.33 ms |
| Row class change, median of 6 | 1,257.93 ms | 5.89 ms |
| Hover, median of 6 | 470.71 ms | 5.37 ms |
| Scroll, median of 6 | 29.40 ms | 9.49 ms |
| First keyboard focus, single sample | 1,263.97 ms | 6.23 ms |
| Typing, median of 6 | 615.29 ms | 6.02 ms |

The 900 × 580 GSAP and Lenis run after the input changes measured 8.40 ms median, 21.00 ms p95 and 227.98 ms maximum across 178 changed updates including startup and scrolling. Three baseline runs had medians of 11.71–12.32 ms and p95 of 25.36–31.50 ms. The maximum is still high. **A steady 60 FPS is unproven.**

## Verification and release work

- Native Linux X11 checks passed on Xvfb and Openbox with a private clipboard and temporary storage. Daybook exercised typing, copy, paste, save, resize and restart. Frameless Studio exercised maximize, restore, minimize and close. Studio notes are session-only. Daybook is the persistent example.
- Headless checks passed for incremental CSS, individual frame comparisons, 1×, 1.25× and 1.5× scales, resize, transformed pointer targets, sticky and fixed positioning, scroll, pointer capture, canceled clicks, composition events and animation timing.
- The React, Vue, plain JS, gallery, Canvas, forms, persistence, IndexedDB, loopback HTTP and WS checks passed during this work. The full matrix was not rerun after every later input change. Run the commands below sequentially before releasing.
- Remaining release work includes native Windows, macOS and Wayland tests, real IME and assistive technology checks, sustained high-DPI profiling, broader CSS and Web API coverage, concurrent-writer protection for storage, public TLS and WSS validation, packaging notices and signing. Full storage snapshots still write synchronously. Use a single writer per profile. Use trusted bundles only.

```sh
npm ci
npm run test:incremental
npm run test:composition
npm run test:input
npm run test:workload
npm test
npm run test:features
npm run test:runtime
npm run test:motion
npm run test:daybook
npm run test:studio
cargo test --release --locked
# Linux only with Xvfb, xauth, Openbox, xdotool, xwininfo, xclip and dbus-run-session
npm run test:native
# Select the frameless window again
npm run package -- examples/studio.tsx examples/studio.json
npm start
```

All builds share `dist/`. The last build selects the app. See the [runtime guide](runtime.md) for application manifests and storage limits, and the [motion study](motion.md) for GSAP and Lenis test details.
