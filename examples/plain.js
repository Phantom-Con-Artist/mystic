const app = document.querySelector("#app");
Object.assign(app.style, { padding: 36, gap: 16 });
const label = document.createElement("div");
label.style.fontSize = 48;
let count = 0;
label.textContent = "00";
const button = document.createElement("button");
Object.assign(button.style, {
  padding: 16,
  background: "#b5ee88",
  borderRadius: 12,
});
button.textContent = "+ Add session";
button.addEventListener("click", () => {
  label.textContent = String(++count).padStart(2, "0");
});
app.appendChild(label);
app.appendChild(button);
