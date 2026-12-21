//! Bound runaway JS in a trusted bundle. Native functions are synchronous and
//! cannot be interrupted by the QuickJS bytecode watchdog.
use rquickjs::{CatchResultExt, Context, Ctx, Exception, Function, Runtime, Value};
use std::{
    cell::{Cell, RefCell},
    collections::{hash_map::DefaultHasher, HashMap},
    hash::{Hash, Hasher},
    rc::Rc,
    time::{Duration, Instant},
};

pub struct Guard {
    deadline: Rc<Cell<Instant>>,
    timeout: Option<u64>,
    interrupted: Rc<Cell<bool>>,
    pending: Rc<RefCell<HashMap<u64, String>>>,
    saturated: Cell<u32>,
    startup: Cell<bool>,
}
fn describe(value: Value<'_>) -> String {
    if let Some(exception) = value.as_object().cloned().and_then(Exception::from_object) {
        exception.to_string()
    } else if let Some(message) = value.as_string().and_then(|s| s.to_string().ok()) {
        message
    } else {
        format!("{value:?}")
    }
}
impl Guard {
    pub fn new(rt: &Runtime) -> Self {
        rt.set_max_stack_size(if cfg!(target_os = "windows") {
            1024 * 1024
        } else {
            4 * 1024 * 1024
        });
        rt.set_memory_limit(256 * 1024 * 1024);
        rt.set_gc_threshold(16 * 1024 * 1024);
        let deadline = Rc::new(Cell::new(Instant::now() + Duration::from_secs(15)));
        let interrupted = Rc::new(Cell::new(false));
        let now = deadline.clone();
        let stop = interrupted.clone();
        rt.set_interrupt_handler(Some(Box::new(move || {
            if Instant::now() > now.get() {
                stop.set(true);
            }
            stop.get()
        })));
        let pending = Rc::new(RefCell::new(HashMap::new()));
        let rejects = pending.clone();
        // Delay reporting until the current microtask queue has drained. A
        // rejected promise with a handler attached in this turn is handled.
        rt.set_host_promise_rejection_tracker(Some(Box::new(
            move |_, promise, reason, handled| {
                let mut hasher = DefaultHasher::new();
                promise.hash(&mut hasher);
                let id = hasher.finish();
                if handled {
                    rejects.borrow_mut().remove(&id);
                } else if rejects.borrow().len() < 32 {
                    let message = describe(reason).chars().take(4096).collect::<String>();
                    rejects.borrow_mut().insert(id, message);
                }
            },
        )));
        Self {
            deadline,
            interrupted,
            pending,
            timeout: std::env::var("MYSTIC_JS_TIMEOUT_MS")
                .ok()
                .and_then(|v| v.parse::<u64>().ok())
                .map(|n| n.clamp(100, 30000)),
            saturated: Cell::new(0),
            startup: Cell::new(true),
        }
    }
    pub fn arm(&self) {
        let ms = self
            .timeout
            .unwrap_or(if self.startup.get() { 15000 } else { 2500 });
        self.interrupted.set(false);
        self.deadline
            .set(Instant::now() + Duration::from_millis(ms));
    }
    fn error(&self, phase: &str, error: impl std::fmt::Display) -> String {
        if self.interrupted.get() {
            format!("JavaScript time limit exceeded during {phase}")
        } else {
            format!("{phase} failed: {error}")
        }
    }
    pub fn eval(&self, c: &Ctx<'_>, name: &str, source: &str) -> Result<(), String> {
        let mut options = rquickjs::context::EvalOptions::default();
        options.filename = Some(name.to_owned());
        c.eval_with_options::<(), _>(source, options)
            .catch(c)
            .map_err(|e| self.error(name, e))
    }
    fn jobs(&self, rt: &Runtime, max: usize) -> Result<bool, String> {
        for _ in 0..max {
            match rt.execute_pending_job() {
                Ok(false) => return Ok(false),
                Ok(true) => {}
                Err(e) => return Err(self.error("microtask", e.0.with(|c| describe(c.catch())))),
            }
        }
        Ok(true)
    }
    pub fn frame(
        &self,
        ctx: &Context,
        rt: &Runtime,
        input: (crate::Viewport, i32, i32, &str),
        permit: &Cell<u8>,
    ) -> Result<(bool, u32), String> {
        let (
            crate::Viewport {
                width: w,
                height: h,
                scale,
            },
            x,
            y,
            key,
        ) = input;
        self.arm();
        permit.set(match key {
            "paste" => 1,
            "copy" | "cut" => 2,
            _ => 0,
        });
        let dispatch = ctx.with(|c| {
            c.globals()
                .get::<_, Function>("dispatchInput")
                .and_then(|f| f.call::<_, ()>((w, h, x, y, key, scale)))
                .catch(&c)
                .map_err(|e| self.error("event dispatch", e))
        });
        permit.set(0);
        dispatch?;
        let mut more = self.jobs(rt, 512)?;
        let changed = ctx.with(|c| {
            c.globals()
                .get::<_, Function>("flushFrame")
                .and_then(|f| f.call::<_, bool>((w, h)))
                .catch(&c)
                .map_err(|e| self.error("layout and paint submission", e))
        })?;
        if !more {
            more = self.jobs(rt, 128)?;
        }
        self.startup.set(false);
        if more {
            let consecutive = self.saturated.get() + 1;
            self.saturated.set(consecutive);
            if consecutive > 64 {
                return Err("JavaScript microtask queue did not drain after 64 frames".into());
            }
            return Ok((changed, 0));
        }
        self.saturated.set(0);
        let message = self.pending.borrow_mut().drain().next();
        if let Some((_, reason)) = message {
            return Err(format!("Unhandled promise rejection: {reason}"));
        }
        let delay = ctx.with(|c| {
            c.globals()
                .get::<_, Function>("nextWake")
                .and_then(|f| f.call::<_, u32>(()))
                .catch(&c)
                .map_err(|e| self.error("timer scheduling", e))
        })?;
        Ok((changed, delay))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn test_script(script: &str) -> Result<(), String> {
        let rt = Runtime::new().unwrap();
        let mut guard = Guard::new(&rt);
        guard.timeout = Some(100);
        guard.arm();
        let ctx = Context::full(&rt).unwrap();
        ctx.with(|c| guard.eval(&c, "guard-test.js", script))?;
        guard
            .frame(
                &ctx,
                &rt,
                (
                    crate::Viewport {
                        width: 100,
                        height: 100,
                        scale: 1.,
                    },
                    -1,
                    -1,
                    "",
                ),
                &Cell::new(0),
            )
            .map(|_| ())
    }
    #[test]
    fn failed_bundles_are_diagnostic() {
        assert!(test_script("throw new Error('bad mount')")
            .unwrap_err()
            .contains("bad mount"));
        assert!(test_script("while(true){}")
            .unwrap_err()
            .contains("time limit"));
        assert!(
            test_script("function dispatchInput(){ throw Error('bad pointer') }")
                .unwrap_err()
                .contains("bad pointer")
        );
    }
    #[test]
    fn handles_rejections_at_turn_end() {
        let prelude="function dispatchInput(){} function flushFrame(){return false} function nextWake(){return 20} ";
        test_script(&format!(
            "{prelude} Promise.reject('handled').catch(()=>{{}})"
        ))
        .unwrap();
        let error = test_script(&format!("{prelude} Promise.reject(Error('lost'))")).unwrap_err();
        assert!(
            error.contains("Unhandled promise rejection") && error.contains("lost"),
            "{error}"
        );
    }
}
