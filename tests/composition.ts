import "./composition.css";
const app = document.getElementById("app")!;
app.innerHTML = `
<main>
  <div class="clips"><button id="round"></button></div>
  <div class="group"><div></div></div>
  <button id="rotate"></button>
  <div class="gradient"></div>
  <div class="radial"></div>
  <div class="edged"></div>
  <div class="gallery"><div></div><div></div><div></div></div>
  <div class="panel"><div id="sticky"></div><div></div></div>
  <div id="fixed"></div>
  <div class="pattern"><div></div></div>
  <div class="adaptive"></div>
</main>`;
const get = (selector: string) =>
  document.querySelector<HTMLElement>(selector)!;
const gallery = get(".gallery"),
  panel = get(".panel"),
  rotated = get("#rotate");
const events: string[] = [];
for (const id of ["rotate", "round"])
  get("#" + id).addEventListener("click", () => events.push(id));
let passes = 0;
new ResizeObserver(() => passes++).observe(get(".adaptive"));
function measure(selector: string) {
  const b = get(selector).getBoundingClientRect();
  return [b.x, b.y, b.width, b.height];
}
addEventListener("keydown", (event) => {
  switch (event.key) {
    case "m":
      console.log(
        "COMPOSITION",
        JSON.stringify({
          events,
          passes,
          rotate: measure("#rotate"),
          offset: [rotated.offsetWidth, rotated.offsetHeight],
          matrix: getComputedStyle(rotated).transform,
          x: gallery.scrollLeft,
          y: panel.scrollTop,
          width: gallery.scrollWidth,
          sticky: measure("#sticky"),
          fixed: measure("#fixed"),
          adaptive: measure(".adaptive"),
          ratio: devicePixelRatio,
          innerWidth,
          innerHeight,
        }),
      );
      break;
    case "j":
      gallery.scrollBy({ left: 75 });
      panel.scrollTo({ top: 65 });
      break;
    case "k":
      rotated.style.transform = "scale(1.5) translate(10px, 4px)";
      get(".group").style.opacity = "0.75";
      get(".clips").style.borderRadius = "0px";
      break;
    case "w":
      window.scrollTo({ top: 60 });
      break;
    case "z":
      rotated.style.transform = "matrix(1,0.25,0,1,10,-5)";
      break;
  }
});
