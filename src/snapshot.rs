//! Deterministic, display-free harness for the same event and paint paths as
//! the window. No command can evaluate JS or change a bundle's permissions.
use crate::{FontSystem, Renderer, Scene, Semantics, SwashCache, Tick, Viewport};
use std::{
    cell::Cell,
    path::PathBuf,
    rc::Rc,
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct Clock {
    epoch: Instant,
    step: Option<f64>,
    elapsed: Rc<Cell<f64>>,
}
impl Clock {
    pub fn new(step: Option<f64>) -> Self {
        Self {
            epoch: Instant::now(),
            step,
            elapsed: Rc::new(Cell::new(0.)),
        }
    }
    pub fn now(&self) -> f64 {
        if self.step.is_some() {
            self.elapsed.get()
        } else {
            self.epoch.elapsed().as_secs_f64() * 1000.
        }
    }
    fn advance(&self, sleep: bool) {
        if let Some(step) = self.step {
            self.elapsed.set(self.elapsed.get() + step);
        } else if sleep {
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}
#[derive(Default)]
pub struct Options {
    filename: PathBuf,
    pub inspect: bool,
    verify: bool,
    passive: bool,
    trace: bool,
    stats: bool,
    wait: u64,
    events: Vec<String>,
    click: Option<(i32, i32)>,
    capture: Option<PathBuf>,
    pub step: Option<f64>,
    pub size: Option<(usize, usize)>,
    pub scale: Option<f64>,
}
fn dimensions(src: &str) -> Result<(usize, usize), String> {
    let (w, h) = src.split_once('x').ok_or("Expected WIDTHxHEIGHT")?;
    let pair = (w.parse().unwrap_or(0), h.parse().unwrap_or(0));
    if !(1..=8192).contains(&pair.0) || !(1..=8192).contains(&pair.1) {
        return Err("Viewport dimensions must be in 1..8192".into());
    }
    Ok(pair)
}
fn scale(src: &str) -> Result<f64, String> {
    let n = src.parse::<f64>().unwrap_or(0.);
    if (0.5..=4.).contains(&n) {
        Ok(n)
    } else {
        Err("Scale must be in 0.5..4".into())
    }
}
fn wait(src: &str) -> Result<u64, String> {
    src.parse::<u64>()
        .map(|v| v.min(30000))
        .map_err(|_| "Expected a wait in milliseconds".into())
}
fn point(src: Option<&str>) -> Result<i32, String> {
    src.and_then(|s| s.parse().ok())
        .ok_or_else(|| "Expected pointer coordinates".into())
}
impl Options {
    pub fn parse(args: &[String]) -> Result<Self, String> {
        let mut iter = args.iter().map(String::as_str);
        let file = iter
            .next()
            .filter(|s| !s.is_empty() && !s.starts_with("--"))
            .ok_or("Provide a PNG file after --snapshot")?;
        let mut opts = Self {
            filename: file.into(),
            ..Default::default()
        };
        while let Some(arg) = iter.next() {
            match arg {
                "--passive" => opts.passive = true,
                "--inspect" => opts.inspect = true,
                "--verify-frames" => opts.verify = true,
                "--timing" => opts.trace = true,
                "--stats" => opts.stats = true,
                "--click" => opts.click = Some((point(iter.next())?, point(iter.next())?)),
                _ => match arg.split_once('=') {
                    Some(("--wait-ms", s)) => opts.wait = wait(s)?,
                    Some(("--record-dir", s)) => opts.capture = Some(s.into()),
                    Some(("--event", s)) => opts.events.push(s.into()),
                    Some(("--size", s)) => opts.size = Some(dimensions(s)?),
                    Some(("--scale", s)) => opts.scale = Some(scale(s)?),
                    Some(("--frame-ms", s)) => {
                        let value = s.parse::<f64>().unwrap_or(0.);
                        if !(1.0..=1000.).contains(&value) {
                            return Err("Frame step must be in 1..1000 ms".into());
                        }
                        opts.step = Some(value);
                    }
                    _ => return Err(format!("Unknown snapshot option {arg}")),
                },
            }
        }
        Ok(opts)
    }
    pub fn initial(&self, w: usize, h: usize) -> Viewport {
        let (width, height) = self.size.unwrap_or((w, h));
        Viewport {
            width,
            height,
            scale: self.scale.unwrap_or(1.),
        }
    }
    pub fn run(
        &self,
        tick: &Tick,
        fonts: Rc<std::cell::RefCell<FontSystem>>,
        semantics: Semantics,
        viewport: Viewport,
        frameless: bool,
        clock: Clock,
    ) -> Result<(), String> {
        if let Some(dir) = &self.capture {
            std::fs::create_dir(dir).map_err(|e| format!("Create a new capture directory: {e}"))?;
        }
        let mut run = Run {
            opts: self,
            tick,
            fonts,
            renderer: Renderer::default(),
            cache: SwashCache::new(),
            clock,
            viewport,
            scene: Scene::default(),
            count: 0,
            bytes_left: 512 * 1024 * 1024,
        };
        let deadline = run.clock.now() + self.wait as f64;
        for i in 0.. {
            if i >= 24 && run.clock.now() >= deadline {
                break;
            }
            let key = match i {
                _ if frameless || self.passive => "",
                10 => "tab",
                11 => "enter",
                _ => "",
            };
            run.step(-1, -1, key)?;
            if i == 9 {
                run.text("before");
            }
            run.clock.advance(true);
        }
        run.text("after");
        for arg in &self.events {
            let mut key = arg.as_str();
            let mut duration = 0;
            let mut x = -1;
            let mut y = -1;
            if let Some(ms) = arg.strip_prefix("wait:") {
                duration = wait(ms)?;
                key = "";
            } else if let Some(coords) = arg.strip_prefix("point:") {
                let mut event = coords.splitn(3, ',');
                x = point(event.next())?;
                y = point(event.next())?;
                key = event.next().unwrap_or("");
            } else if let Some(size) = arg.strip_prefix("resize:") {
                let (size, ratio) = size
                    .split_once('@')
                    .map_or((size, None), |(s, d)| (s, Some(d)));
                let (w, h) = dimensions(size)?;
                run.viewport.width = w;
                run.viewport.height = h;
                if let Some(r) = ratio {
                    run.viewport.scale = scale(r)?;
                }
                key = "";
            }
            let end = run.clock.now() + duration as f64;
            for i in 0.. {
                if i >= 3 && run.clock.now() >= end {
                    break;
                }
                if i == 0 {
                    run.step(x, y, key)?;
                } else {
                    run.step(-1, -1, "")?;
                }
                run.clock.advance(duration > 0);
            }
        }
        if self.inspect {
            println!("semantics {:?}", semantics.borrow());
            run.compare()?;
        }
        run.renderer
            .pix
            .as_ref()
            .ok_or("The application did not render a frame")?
            .save_png(&self.filename)
            .map_err(|e| format!("Could not save snapshot: {e}"))?;
        if let Some((x, y)) = self.click {
            for i in 0..10 {
                if i == 0 {
                    run.step(x, y, "")?;
                } else if i == 1 {
                    run.step(x, y, "release")?;
                } else {
                    run.step(-1, -1, "")?;
                }
                run.clock.advance(true);
            }
            run.text("pointer");
        }
        Ok(())
    }
}

struct Run<'a> {
    opts: &'a Options,
    tick: &'a Tick,
    fonts: Rc<std::cell::RefCell<FontSystem>>,
    renderer: Renderer,
    cache: SwashCache,
    clock: Clock,
    viewport: Viewport,
    scene: Scene,
    count: usize,
    bytes_left: usize,
}
impl Run<'_> {
    fn step(&mut self, x: i32, y: i32, key: &str) -> Result<(), String> {
        let (w, h) = self.viewport.pixels()?;
        let start = Instant::now();
        let (scene, _delay) = (self.tick)(self.viewport, x, y, key)?;
        let host = start.elapsed();
        let Some(scene) = scene else { return Ok(()) };
        let area = self.renderer.update(
            &scene,
            w,
            h,
            &mut self.fonts.borrow_mut(),
            &mut self.cache,
            self.viewport.scale as f32,
        );
        let paint = start.elapsed() - host;
        self.scene = scene;
        self.count += 1;
        if self.opts.trace {
            println!("tick_us {} {}", host.as_micros(), paint.as_micros());
        }
        if self.opts.stats {
            println!(
                "render_stats frame={} ops={} pixels={} tiles={} width={} height={}",
                self.count,
                self.scene.len(),
                area,
                self.renderer.damage.len(),
                w,
                h
            );
        }
        if self.opts.verify {
            self.compare()?;
        }
        if let Some(dir) = &self.opts.capture {
            let frame = self
                .renderer
                .pix
                .as_ref()
                .ok_or("Frame unavailable")?
                .data();
            if frame.len() <= self.bytes_left {
                let t = (self.clock.now() * 1000.).round() as u64;
                std::fs::write(dir.join(format!("{t:012}.rgba")), frame)
                    .map_err(|e| e.to_string())?;
                self.bytes_left -= frame.len();
            }
        }
        Ok(())
    }
    fn text(&self, phase: &str) {
        println!(
            "{phase} {:?}",
            self.scene.iter().map(|op| &op.text).collect::<Vec<_>>()
        );
    }
    fn compare(&mut self) -> Result<(), String> {
        let (w, h) = self.viewport.pixels()?;
        let mut reference = Renderer::default();
        reference.update(
            &self.scene,
            w,
            h,
            &mut self.fonts.borrow_mut(),
            &mut self.cache,
            self.viewport.scale as f32,
        );
        let actual = self.renderer.pix.as_ref().ok_or("Frame unavailable")?;
        let expected = reference.pix.as_ref().ok_or("Full repaint unavailable")?;
        if let Some(i) = actual
            .pixels()
            .iter()
            .zip(expected.pixels())
            .position(|(a, b)| a != b)
        {
            return Err(format!(
                "Incremental pixel mismatch on frame {} at ({}, {})",
                self.count,
                i % w,
                i / w
            ));
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_snapshot_flags_are_errors() {
        for arg in [
            "--scale=NaN",
            "--size=999999x999999",
            "--wait-ms=-1",
            "--frame-ms=0",
            "--click",
        ] {
            assert!(Options::parse(&["out.png".into(), arg.into()]).is_err());
        }
    }
}
