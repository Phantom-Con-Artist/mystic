import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "./react.css";
function App() {
  const [count, set] = useState(0);
  return (
    <main>
      <header>Mystic / React</header>
      <div className="title">Focus sessions</div>
      <section className="stats">
        <div>Completed today</div>
        <div className="count">{String(count).padStart(2, "0")}</div>
      </section>
      <div className="actions">
        <button className="primary" onClick={() => set(count + 1)}>
          + Add session
        </button>
        <button onClick={() => set(0)}>Reset</button>
      </div>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<App />);
