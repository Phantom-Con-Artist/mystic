const assert = (v: any, label: string) => {
  if (!v) throw Error(label);
};
function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function database() {
  const req = indexedDB.open("notes", 2);
  req.onupgradeneeded = () => {
    const s = req.result.createObjectStore("items", {
      keyPath: "id",
      autoIncrement: true,
    });
    s.createIndex("tag", "tag", { unique: true });
  };
  const db = await request(req);
  const read = () =>
    request(
      db.transaction("items").objectStore("items").index("tag").get("test"),
    );
  const saved = await read();
  if (saved) assert(saved.id === 1 && saved.data[1] === 255, "persisted bytes");
  else {
    const tx = db.transaction("items", "readwrite");
    tx.objectStore("items").add({
      tag: "test",
      data: new Uint8Array([0, 255]),
    });
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onabort = () => rej(tx.error);
    });
  }
  const tx = db.transaction("items", "readwrite");
  tx.objectStore("items").clear().onsuccess = () => tx.abort();
  await new Promise((res) => (tx.onabort = res));
  assert((await read()).id === 1, "rollback");
  db.close();
  console.log("DATABASE", saved ? "reopened" : "created");
}
async function network() {
  const data = new Uint8Array([99, 0, 128, 255, 98]).subarray(1, 4);
  const response = await fetch("/echo", { method: "POST", body: data });
  const result = await (await response.blob()).arrayBuffer();
  assert(new Uint8Array(result).join() === "0,128,255", "HTTP binary");
  console.log("HTTP binary passed");
  let blocked = false;
  try {
    new WebSocket("ws://localhost:1/blocked");
  } catch {
    blocked = true;
  }
  assert(blocked, "socket origin");
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(location.href.replace("http", "ws"));
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      console.log("WebSocket open");
      ws.send("hello");
      ws.send(data);
    };
    const messages: string[] = [];
    ws.onmessage = (e) => {
      messages.push(
        typeof e.data === "string" ? e.data : new Uint8Array(e.data).join(),
      );
      if (messages.length === 2) {
        console.log("WebSocket echoes received");
        ws.close(1000, "done");
      }
    };
    ws.onerror = () => reject(Error("socket error"));
    ws.onclose = (e) => {
      if (e.code === 1000 && messages.join("|") === "hello|0,128,255")
        resolve();
      else reject(Error("socket close " + e.code + messages));
    };
  });
  console.log("NETWORK passed");
}
Promise.all([network(), database()]).catch((e) =>
  console.error("FAIL", e, e.stack),
);
function drawing() {
  const c = document.createElement("canvas");
  c.width = 300;
  c.height = 110;
  document.getElementById("app")!.append(c);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 300, 0);
  grad.addColorStop(0, "#13564b");
  grad.addColorStop(1, "#113044");
  g.fillStyle = grad;
  g.fillRect(0, 0, 300, 110);
  g.save();
  g.translate(42, 55);
  g.fillStyle = "#ff8030";
  g.beginPath();
  g.arc(0, 0, 24, 0, 2 * Math.PI);
  g.fill();
  g.restore();
  assert(
    g.getImageData(42, 55, 1, 1).data.join() === "255,128,48,255",
    "read pixels",
  );
  g.font = "22px sans-serif";
  g.fillStyle = "white";
  g.fillText("Mystic Canvas", 86, 61);
  assert(g.measureText("Mystic").width > 20, "measure");
  g.save();
  g.beginPath();
  g.rect(0, 0, 10, 10);
  g.clip();
  g.clearRect(0, 0, 300, 110);
  g.restore();
  assert(g.getImageData(2, 2, 1, 1).data[3] === 0, "clip");
  assert(c.toDataURL().startsWith("data:image/png;base64,iVBOR"), "PNG");
  setTimeout(() => {
    g.fillStyle = "#42ff91";
    g.fillRect(35, 48, 14, 14);
  }, 35);
  console.log("CANVAS passed");
}
drawing();
function forms() {
  const f = document.createElement("form");
  f.innerHTML =
    '<select name="team" aria-label="Team"><option value="a">Alpha</option><option value="b">Beta</option></select><input aria-label="Progress" type="range" min="0" max="100" step="5" value="25"><input name="amount" type="number" min="2" max="10" step="2" required value="4"><input type="email" value="bad">';
  document.getElementById("app")!.append(f);
  const [s, r, n, e] = Array.from(f.elements) as any[];
  assert(!f.checkValidity(), "email validation");
  e.value = "a@b.com";
  n.stepUp();
  assert(n.value === "6" && f.checkValidity(), "step");
  s.selectedIndex = 1;
  assert(new FormData(f).get("team") === "b", "selection");
  n.value = "7";
  assert(n.validity.stepMismatch, "step invalid");
  f.reset();
  assert(s.value === "a" && n.value === "4", "reset");
  console.log("FORMS passed");
}
forms();
const grid = document.createElement("div");
grid.style.cssText = "";
grid.setAttribute(
  "style",
  "display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; padding-inline: 12px; grid-auto-rows: 50px",
);
grid.innerHTML =
  '<div style="font: bold 20px/28px Noto Sans; text-transform:uppercase">Heavy</div><div style="font-style:italic; text-decoration:underline">Italic</div><div style="white-space:nowrap; text-overflow:ellipsis; overflow:hidden">A long piece of text that should be shortened</div>';
document.getElementById("app")!.append(grid);
setTimeout(
  () =>
    console.log(
      "GRID",
      grid.firstElementChild!.getBoundingClientRect().width,
      grid.firstElementChild!.getBoundingClientRect().height,
    ),
  60,
);
