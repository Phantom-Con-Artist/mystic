# GSAP and Lenis in Mystic

The motion study in `examples/motion.ts` uses GSAP 3.15.1, Lenis 1.3.32 and Canvas 2D in a 900 × 580 desktop window. It draws its own covers and animates 176 waveform bars across eight rows. It has no playback engine or network dependency.

```sh
npm run test:motion
npm start
```

Use the wheel to scroll, click Replay motion or press R to restart, press H to pause at 32%, and press S for a programmatic scroll. M prints the timeline state and measured cover bounds. The test builds the selected example and leaves it ready to launch.

## What is exercised

- A GSAP timeline with overlapping tweens, staggered starts, easing, yoyo repeats, opacity and 2D translation, rotation and scale. The front cover is a Canvas bitmap inside a transformed parent.
- Lenis drives the native root scroll container through a GSAP ticker callback. Wheel events are cancelable. The test sends a 310 px wheel delta and then programmatically scrolls to 260 px.
- The test checks paused geometry across multiple ticks, the final rotation against the calculated bounds, opacity, rendered colors at three locations, intermediate scroll events and the final scroll positions. Each inspected snapshot compares incremental pixels with a full repaint.
- `tick_us` reports host work and CPU paint time for changed updates. The harness reports their combined median, p95 and maximum in milliseconds. The startup run includes initial style resolution, shaping and GSAP initialization. The scroll run also includes startup. Ticker callbacks can run without any repaint.

## Reproduce a recording

```sh
target/release/mystic --snapshot target/motion-end.png --passive --inspect \
  --wait-ms=2300 --event=text:m --event=point:120,440,wheel:390 \
  --event=wait:1500 --event=text:m --event=point:120,440,wheel:-390 \
  --event=wait:1450 --event=text:m --record-dir=target/frames
```

Choose a fresh capture directory. Mystic writes raw RGBA buffers at the physical pixel dimensions of the viewport after applying the display scale with elapsed microseconds in the filenames. The recording stops writing after 512 MiB. File I/O affects timing. Run performance tests without recording. Captures and diagnostic output can contain app data.

## Limits

These checks exercise core GSAP and vertical Lenis behavior on Linux through the headless native renderer. They do not verify ScrollTrigger, scroll pinning, all GSAP plugins, arbitrary matrix composition, 3D, touch inertia, live compositor latency or other operating systems. Run `npm run test:composition` for separate checks of inverse pointer transforms, rounded clips and group opacity. Rotated and scaled operations can require temporary CPU surfaces. Large animated trees, initial style resolution and startup remain performance risks.
