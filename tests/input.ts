import "./input.css";
const app = document.querySelector("#app")!;
app.innerHTML = `<main><button id="first"><span>Send</span></button>
  <input aria-label="Search" placeholder="Find" />
  <button id="skip" tabindex="-1">Skip</button>
  <button id="last">Last</button>
  <div class="parent"><span>Non-control</span></div></main>`;
const field = document.querySelector("input")!;
const button = document.getElementById("first")!;
const events: string[] = [];
button.addEventListener("pointerdown", (e) => {
  events.push(e.type);
  button.setPointerCapture(e.pointerId);
});
for (const type of [
  "click",
  "pointerup",
  "gotpointercapture",
  "lostpointercapture",
  "pointercancel",
])
  button.addEventListener(type, (e) => events.push(e.type));
button.addEventListener("pointermove", (e) => {
  if (button.hasPointerCapture(e.pointerId)) events.push("move:" + e.clientX);
});
for (const type of [
  "compositionstart",
  "compositionend",
  "compositionupdate",
  "beforeinput",
  "input",
]) {
  field.addEventListener(type, (e) => {
    const value = (e as InputEvent).data || "";
    events.push(type + "-" + value);
    if (type === "beforeinput" && value === "!") e.preventDefault();
  });
}
const stamp: number[] = [];
let interval = 0;
const id = setInterval(() => {
  interval++;
  clearTimeout(id);
}, 2);
requestAnimationFrame((t) => {
  stamp.push(t);
  requestAnimationFrame((t) => stamp.push(t));
});
requestAnimationFrame((t) => stamp.push(t));
const canceled = requestAnimationFrame(() => events.push("bad-raf"));
cancelAnimationFrame(canceled);
document.addEventListener("visibilitychange", () =>
  events.push(document.visibilityState),
);
addEventListener("beforeunload", (e) => {
  events.push("closing");
  e.preventDefault();
});
addEventListener("keydown", (e) => {
  if (e.key === "F2") {
    e.preventDefault();
    console.log(
      "INPUT",
      JSON.stringify({
        value: field.value,
        focus: document.activeElement?.id || document.activeElement?.localName,
        events,
        stamp,
        interval,
        active: getComputedStyle(button).backgroundColor,
        hover: getComputedStyle(document.querySelector(".parent")!)
          .backgroundColor,
        at: document.elementFromPoint(56, 25)?.localName,
      }),
    );
  }
});
