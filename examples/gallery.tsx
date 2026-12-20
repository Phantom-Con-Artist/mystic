import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import mark from "./mark.svg";
import landscape from "./ridge.png";
import "./gallery.css";
const places = [
  "Juniper Ridge",
  "Moss Creek",
  "Aspen Grove",
  "Heron Lake",
  "Silver Falls",
  "Red Pine Pass",
  "Cedar Loop",
  "Willow Bay",
];
function Gallery() {
  const [filter, set] = useState("");
  const [active, choose] = useState(places[0]);
  const list = places.filter((x) =>
    x.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <main>
      <header>
        <img src={mark} alt="Mystic" />
        <div className="heading">Field notes</div>
        <div className="status">Local collection</div>
      </header>
      <section>
        <div className="sidebar">
          <input
            aria-label="Filter trails"
            placeholder="Filter trails"
            value={filter}
            onInput={(e) => set(e.currentTarget.value)}
          />
          <div className="list">
            {list.map((x) => (
              <button
                key={x}
                className={x === active ? "selected" : ""}
                onClick={() => choose(x)}
              >
                {x}
              </button>
            ))}
            {!list.length && <div>No trails found</div>}
          </div>
        </div>
        <div className="card">
          <img src={landscape} alt="Layered hills at sunset" />
          <div className="caption">
            <div className="eyebrow">{`TRAIL / ${String(places.indexOf(active) + 1).padStart(2, "0")}`}</div>
            <div className="title">{active}</div>
            <div className="bar">
              <div className="progress" />
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<Gallery />);
