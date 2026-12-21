import { gsap } from "gsap";
import Lenis from "lenis";
import "./motion.css";
const app = document.getElementById("app")!;
const tracks = [
  ["Shoreline", "04:28", "#c5f575"],
  ["Afterglow", "03:17", "#c4baff"],
  ["Out of phase", "06:12", "#ff9a71"],
  ["Parallel lines", "02:48", "#8be0d9"],
  ["In transit", "05:38", "#f8ce6a"],
  ["Dawn chorus", "03:51", "#a9b7ff"],
  ["Small hours", "04:16", "#f1b7ec"],
  ["Gravity", "03:35", "#a3ded6"],
];
app.innerHTML =
  '<main><header><b>MYSTIC   /   AUDIO</b><span>MOTION STUDY     01</span></header><section><div class="intro"><small>FEATURED COLLECTION</small><h1>Waveforms</h1><p>Eight tracks for slow mornings.</p><button>Replay motion</button></div><div class="album"><div class="cover rear"></div><div class="cover middle"></div><div class="cover front"><canvas width="228" height="228"></canvas></div></div></section><div class="divider"><b>Track list</b><small>08   RECORDINGS</small></div><article>' +
  tracks
    .map(
      ([name, time, color], i) =>
        '<div class="track"><small>0' +
        (i + 1) +
        '</small><div class="dot" style="background:' +
        color +
        '"></div><span>' +
        name +
        '</span><div class="wave">' +
        Array.from(
          { length: 22 },
          (_, j) =>
            '<div class="bar" style="height:' +
            Math.round(
              6 + 23 * Math.abs(Math.sin(i + j * 0.42) * Math.cos(j * 0.73)),
            ) +
            "px;background:" +
            color +
            '"></div>',
        ).join("") +
        "</div><small>" +
        time +
        "</small></div>",
    )
    .join("") +
  "</article></main>";
const ctx = document.querySelector("canvas")!.getContext("2d")!;
ctx.fillStyle = "#c5f575";
ctx.fillRect(0, 0, 228, 228);
ctx.strokeStyle = "#132218";
ctx.lineWidth = 2.1;
for (let j = 0; j < 27; j++) {
  ctx.beginPath();
  ctx.ellipse(
    114,
    101,
    87 - j * 2.1,
    45 - j * 0.8,
    0.032 * j - 0.7,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
}
ctx.fillStyle = "#132218";
ctx.font = "bold 13px sans-serif";
ctx.fillText("WAVEFORMS", 16, 208);
ctx.fillText("01", 192, 208);
requestAnimationFrame(() => {
  const lenis = new Lenis({ lerp: 0.16 });
  const cards = Array.from(document.querySelectorAll<HTMLElement>(".cover"));
  let count = 0,
    scrolls = 0,
    peak = 0,
    prev = performance.now();
  lenis.on("scroll", () => {
    scrolls++;
  });
  gsap.ticker.add((time) => {
    lenis.raf(time * 1000);
    count++;
    const now = performance.now();
    peak = Math.max(peak, now - prev);
    prev = now;
  });
  const tl = gsap.timeline();
  tl.from(".intro > *", {
    x: -46,
    opacity: 0,
    duration: 0.54,
    stagger: 0.08,
    ease: "power3.out",
  })
    .fromTo(
      cards,
      { x: 118, rotation: 24, scale: 0.68, opacity: 0 },
      {
        x: (i) => [55, 26, 0][i],
        rotation: (i) => [14, 5, -6][i],
        scale: 1,
        opacity: 1,
        duration: 0.82,
        stagger: 0.09,
        ease: "power3.out",
      },
      0,
    )
    .from(
      ".track",
      { opacity: 0, y: 30, stagger: 0.055, duration: 0.4, ease: "power2.out" },
      0.19,
    )
    .from(
      ".bar",
      {
        scaleY: 0.18,
        duration: 0.36,
        stagger: { amount: 0.36 },
        ease: "sine.inOut",
        repeat: 1,
        yoyo: true,
      },
      0.32,
    );
  app.querySelector("button")!.onclick = () => tl.restart();
  const report = () => {
    const r = cards[2].getBoundingClientRect();
    console.log(
      "MOTION",
      JSON.stringify({
        frames: count,
        peak,
        scrolls,
        limit: lenis.limit,
        y: window.scrollY,
        progress: tl.progress(),
        card: [r.x, r.y, r.width, r.height],
        transform: cards[2].style.transform,
        opacity: cards[2].style.opacity,
        track: app.querySelector(".track")!.style.transform,
        trackAlpha: app.querySelector(".track")!.style.opacity,
      }),
    );
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "m") report();
    if (e.key === "s") lenis.scrollTo(260, { duration: 0.65 });
    if (e.key === "r") tl.restart();
    if (e.key === "h") tl.pause().progress(0.32);
  });
  console.log("LIBS", gsap.version, window.lenisVersion, lenis.limit);
});
