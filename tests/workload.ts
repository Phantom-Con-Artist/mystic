import "./workload.css";

// All 500 rows are mounted. No virtualization, browser or framework scheduler.
function add(parent: HTMLElement, tag: string, text = "") {
  const n = parent.appendChild(document.createElement(tag));
  if (text) n.textContent = text;
  return n;
}
const app = document.getElementById("app")!;
const bar = add(app, "header");
add(bar, "strong", "Dispatch board");
const input = add(bar, "input") as HTMLInputElement;
input.placeholder = "Search";
const status = add(bar, "span", "500 deliveries").firstChild!;
const list = add(app, "section");
const rows = Array.from({ length: 500 }, (_, i) => {
  const row = add(list, "div");
  row.className = "item";
  add(row, "b", "Shipment " + (10000 + i));
  add(row, "span", ["Scheduled", "In transit", "Delivered"][i % 3]);
  add(row, "span", "Zone " + ((i % 13) + 1));
  add(row, "button", "Inspect");
  return row;
});
let changes = 0;
window.addEventListener("keydown", (e) => {
  if (e.key === "m")
    console.log(
      "SAMPLE",
      JSON.stringify({
        changes,
        y: list.scrollTop,
        count: rows.length,
        query: input.value,
        last: rows.at(-1)!.getBoundingClientRect().y,
      }),
    );
  if (document.activeElement === input) return;
  if (e.key === "n") status.nodeValue = "Updates " + ++changes;
  if (e.key === "s") rows[3].classList.toggle("active");
});
