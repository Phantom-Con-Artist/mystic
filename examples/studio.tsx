import React, { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import mark from "./mark.svg";
import minimize from "./icons/minimize.svg";
import maximize from "./icons/maximize.svg";
import restore from "./icons/restore.svg";
import close from "./icons/close.svg";
import add from "./icons/add.svg";
import note from "./icons/note.svg";
import active from "./icons/active.svg";
import view from "./panorama.svg";
import "./studio.css";

Mystic.frameless();
function Chrome() {
  const [large, setLarge] = useState(false);
  Mystic.onMaximize = setLarge;
  return (
    <header>
      <div className="drag" data-drag="true">
        <img src={mark} alt="" />
        <div className="brand">Mystic</div>
        <div className="divider" />
        <div className="subtitle">Field notes</div>
      </div>
      <button aria-label="Minimize" onClick={Mystic.minimize}>
        <img src={minimize} alt="" />
      </button>
      <button
        aria-label={large ? "Restore" : "Maximize"}
        onClick={Mystic.toggleMaximize}
      >
        <img src={large ? restore : maximize} alt="" />
      </button>
      <button className="close" aria-label="Close" onClick={Mystic.close}>
        <img src={close} alt="" />
      </button>
    </header>
  );
}
const trails = [
  "Juniper Ridge",
  "Moss Creek",
  "Aspen Grove",
  "Heron Lake",
  "Silver Falls",
  "Red Pine Pass",
  "Cedar Loop",
  "Willow Bay",
  "Windward Trail",
  "Sagebrush Hill",
  "Granite Peak",
  "Fern Hollow",
];
const initial = trails.map((title, id) => ({
  title,
  id,
  body:
    id === 0
      ? "We reached the ridge just before sunset. The last stretch was steep, but the view opened up all at once.\n\nThree swifts circled over the valley. By the time we packed up, the pines had turned almost black against the sky.\n\nNext time, bring binoculars."
      : "",
}));
const drafts = new Map<number, string>();
function Page({ selected, current }) {
  const editor = useRef(null);
  const [body, setBody] = useState(drafts.get(current) ?? selected.body);
  return (
    <article>
      <img
        className="vista"
        src={view}
        alt="Sun setting over a forested valley"
      />
      <div className="title">{selected.title}</div>
      <textarea
        key={current}
        ref={editor}
        aria-label="Note body"
        placeholder="Start writing…"
        value={body}
        onInput={(e) => {
          const body = e.currentTarget.value;
          drafts.set(current, body);
          setBody(body);
        }}
      />
      <footer>
        <div className="dot" />
        <div className="session">Session only</div>
        <div className="count">
          {(body.trim().match(/\S+/g) || []).length + " words"}
        </div>
      </footer>
    </article>
  );
}
function Studio() {
  const [notes, setNotes] = useState(initial),
    [current, setCurrent] = useState(0),
    [query, filter] = useState("");

  const selected = notes.find((n) => n.id === current);
  const visible = notes.filter((n) =>
    n.title.toLowerCase().includes(query.toLowerCase()),
  );
  function create() {
    const id = notes.length;
    setNotes([
      { title: "New note " + (id - trails.length + 1), body: "", id },
      ...notes,
    ]);
    filter("");
    setCurrent(id);
    list.current.scrollTop = 0;
  }
  const list = useRef(null);
  return (
    <main>
      <Chrome />
      <section>
        <aside>
          <button className="new" onClick={create}>
            <img src={add} alt="" />
            <div>New note</div>
          </button>
          <input
            aria-label="Search notes"
            placeholder="Search notes"
            value={query}
            onInput={(e) => filter(e.currentTarget.value)}
          />
          <div className="label">{"NOTES   /   " + visible.length}</div>
          <div ref={list} className="list">
            {visible.map((n) => (
              <button
                key={n.id}
                className={n.id === current ? "chosen" : "entry"}
                onClick={() => setCurrent(n.id)}
                aria-label={n.title}
              >
                <img src={n.id === current ? active : note} alt="" />
                <div>{n.title}</div>
              </button>
            ))}
            {!visible.length && <div>No matching notes</div>}
          </div>
        </aside>
        <Page key={current} selected={selected} current={current} />
      </section>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<Studio />);
