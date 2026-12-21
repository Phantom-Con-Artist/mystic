async function exercise() {
  const app = document.getElementById("app")!;
  let mutation = false,
    resize = false,
    submitted = false;
  new MutationObserver(() => (mutation = true)).observe(app, {
    childList: true,
  });
  app.innerHTML =
    '<form><input name="title" required value="A &amp; B"><input type="checkbox" name="done" value="yes"><button>Save</button></form>';
  const form = app.querySelector("form")!;
  const events: string[] = [];
  app.addEventListener("click", () => events.push("capture"), true);
  form.addEventListener("click", () => events.push("bubble"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitted = true;
  });
  form.querySelector<HTMLInputElement>('[name="done"]')!.click();
  form.querySelector("button")!.click();
  new ResizeObserver(([e]) => (resize = e.contentRect.width > 0)).observe(form);
  const data = Object.fromEntries(new FormData(form));
  history.pushState({ id: 42 }, "", "/inbox?q=A+B");
  const url = new URL(location.href);
  history.back();
  const last = localStorage.getItem("last");
  const temp = sessionStorage.getItem("temp");
  sessionStorage.setItem("temp", "yes");
  let denied = false,
    aborted = false;
  try {
    await fetch("https://blocked.invalid");
  } catch (e) {
    denied = String(e).includes("Origin not enabled");
  }
  const ctrl = new AbortController();
  ctrl.abort();
  try {
    await fetch("/cancel", { signal: ctrl.signal });
  } catch (e) {
    aborted = e.name === "AbortError";
  }
  const res = await fetch("/tasks");
  const { title } = await res.json();
  const saved = await fetch("/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  localStorage.setItem("last", title);
  app.append(title);
  const p = document.createElement("p");
  const style = document.createElement("style");
  style.textContent = "p { line-height: 19px; }";
  document.head.appendChild(style);
  style.sheet!.insertRule("#app > p { line-height: 30px; }", 1);
  if (!matchMedia("(min-width: 300px)").matches) throw Error("media query");
  p.innerHTML =
    'Current <span style="color:#ff0000;font-size:20px">queue</span><br>Next';
  app.append(p);
  setTimeout(
    () =>
      console.log(
        "RESULT",
        JSON.stringify({
          height: p.offsetHeight,
          last,
          temp,
          denied,
          aborted,
          mutation,
          resize,
          submitted,
          events,
          q: url.searchParams.get("q"),
          path: location.pathname,
          status: saved.status,
          header: res.headers.get("x-test"),
        }),
      ),
    20,
  );
}
exercise().catch((e) => console.error("FAIL", e, e.stack));
