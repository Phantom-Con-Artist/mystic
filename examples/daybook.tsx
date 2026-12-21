import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Layers,
  Inbox,
  CircleCheck,
  LayoutList,
  Trash2,
  Search,
  Plus,
  ArrowUpRight,
} from "lucide-react";
import "./daybook.css";
type Task = { title: string; id: number; done: boolean };
const seed = [
  "Review the new onboarding flow",
  "Prepare notes for the design review",
  "Share the release checklist",
  "Archive last week’s research",
].map((title, id) => ({ title, id, done: id === 3 }));
const views = [
  ["/", "Inbox", Inbox],
  ["/done", "Completed", CircleCheck],
  ["/all", "All tasks", LayoutList],
] as const;
function App() {
  const [tasks, setTasks] = useState<Task[]>(
    () => JSON.parse(localStorage.getItem("tasks") || "null") ?? seed,
  );
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const completed = tasks.filter((t) => t.done).length;
  const visible = tasks.filter(
    (t) =>
      (pathname === "/all" || t.done === (pathname === "/done")) &&
      t.title.toLowerCase().includes(query.toLowerCase()),
  );
  function save(next: Task[]) {
    try {
      localStorage.setItem("tasks", JSON.stringify(next));
      setTasks(next);
      setError("");
      return true;
    } catch {
      setError("Could not save. Check your storage and try again.");
      return false;
    }
  }
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (
      title.trim() &&
      save([{ id: Date.now(), title: title.trim(), done: false }, ...tasks])
    ) {
      setTitle("");
      setQuery("");
      if (pathname === "/done") navigate("/");
    }
  }
  return (
    <main>
      <aside>
        <div className="brand">
          <Layers size={28} /> <span>Daybook</span>
        </div>
        <div className="caption">WORKSPACE</div>
        {views.map(([to, text, Icon]) => (
          <NavLink key={to} to={to} end>
            <Icon size={19} />
            <span>{text}</span>
          </NavLink>
        ))}
        <div className="progress">
          <CircleCheck size={23} />
          <div>{completed + " of " + tasks.length + " complete"}</div>
          <div className="track">
            <div
              style={{
                width:
                  (tasks.length ? (100 * completed) / tasks.length : 0) + "%",
              }}
            />
          </div>
        </div>
      </aside>
      <section>
        <header>
          <h1>{views.find((v) => pathname === v[0])?.[1]}</h1>
          <div className="search">
            <Search size={18} />
            <input
              aria-label="Search"
              placeholder="Search tasks"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </header>
        <form onSubmit={add}>
          <Plus size={21} />
          <input
            aria-label="New task"
            required
            placeholder="What needs doing?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button className="add">
            <span>Add task</span>
            <ArrowUpRight size={17} />
          </button>
        </form>
        {error && <div>{error}</div>}
        <div className="caption">
          {visible.length + " TASK" + (visible.length === 1 ? "" : "S")}
        </div>
        <article>
          {visible.map((task) => (
            <div key={task.id} className={task.done ? "row done" : "row"}>
              <input
                type="checkbox"
                aria-label={task.title}
                checked={task.done}
                onChange={() =>
                  save(
                    tasks.map((t) =>
                      t === task ? { ...t, done: !t.done } : t,
                    ),
                  )
                }
              />
              <div>{task.title}</div>
              <button
                className="delete"
                aria-label={"Delete " + task.title}
                onClick={() => save(tasks.filter((t) => t !== task))}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
          {!visible.length && (
            <div className="row">
              {query ? "No matching tasks" : "Nothing here yet"}
            </div>
          )}
        </article>
      </section>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
