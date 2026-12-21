#[cfg(feature = "accessibility")]
mod access;
mod canvas;
mod clipboard;
mod editor;
mod layout;
mod paint;
mod render;
mod runtime;
mod snapshot;
use render::Renderer;
mod services;
mod sockets;
mod transform;
mod vector;
mod window;
type Semantics = Rc<RefCell<Vec<layout::Semantic>>>;
const IMAGES: &[&[u8]] = include!("../dist/images.rs");
use cosmic_text::{FontSystem, SwashCache};
use rquickjs::{Context, Function, Runtime};
use std::{cell::RefCell, rc::Rc};
use tiny_skia::*;

#[derive(Clone, PartialEq, Debug)]
pub struct Op {
    mapping: Option<([f32; 4], Transform)>,
    masks: paint::Clips,
    corners: paint::Corners,
    groups: Option<Rc<Vec<(u32, f32)>>>,
    id: u64,
    rect: [f32; 4],
    metric: f32,
    align: Option<cosmic_text::Align>,
    typography: layout::Typography,
    clip: Option<[f32; 4]>,
    opacity: f32,
    fill: String,
    text: String,
}
type Scene = Rc<Vec<Op>>;
// Transfer the flat hit-test table as a single owned view, avoiding one JS
// number allocation and property insertion per coordinate.
struct HitBuffer(Vec<f64>);
impl<'js> rquickjs::IntoJs<'js> for HitBuffer {
    fn into_js(self, c: &rquickjs::Ctx<'js>) -> rquickjs::Result<rquickjs::Value<'js>> {
        rquickjs::TypedArray::new(c.clone(), self.0)?.into_js(c)
    }
}
type Tick = dyn Fn(Viewport, i32, i32, &str) -> Result<(Option<Scene>, u32), String>;
#[derive(Clone, Copy, Debug)]
struct Viewport {
    width: usize,
    height: usize,
    scale: f64,
}
impl Viewport {
    fn pixels(self) -> Result<(usize, usize), String> {
        let w = (self.width as f64 * self.scale).round() as usize;
        let h = (self.height as f64 * self.scale).round() as usize;
        if w == 0 || h == 0 || w.saturating_mul(h) > 16_777_216 {
            Err(format!(
                "Unsupported surface size {w}x{h} (maximum 16777216 pixels)"
            ))
        } else {
            Ok((w, h))
        }
    }
}
fn main() -> std::process::ExitCode {
    match run() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Mystic: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
fn run() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let snapshot = match args.first().map(String::as_str) {
        Some("--version") => {
            println!(
                "Mystic {} ({})",
                env!("CARGO_PKG_VERSION"),
                include_str!("../dist/app-id")
            );
            return Ok(());
        }
        Some("--snapshot") => Some(snapshot::Options::parse(&args[1..])?),
        _ => None,
    };
    let clock = snapshot::Clock::new(snapshot.as_ref().and_then(|opts| opts.step));
    let mut db = cosmic_text::fontdb::Database::new();
    db.load_font_data(include_bytes!("../NotoSans-Regular.ttf").to_vec());
    db.load_font_data(include_bytes!("../fonts/NotoSans-Bold.ttf").to_vec());
    db.load_font_data(include_bytes!("../fonts/NotoSans-Italic.ttf").to_vec());
    db.load_font_data(include_bytes!("../fonts/NotoSans-BoldItalic.ttf").to_vec());
    #[cfg(feature = "system-fonts")]
    db.load_system_fonts();
    let fonts = Rc::new(RefCell::new(FontSystem::new_with_locale_and_db(
        "en-US".into(),
        db,
    )));
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    let guard = runtime::Guard::new(&rt);
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;

    let scene = Rc::new(RefCell::new(Scene::default()));
    let semantics = Semantics::default();
    let commands = Rc::new(RefCell::new(Vec::<String>::new()));
    let permit = Rc::new(std::cell::Cell::new(0u8));
    guard.arm();
    ctx.with(|c| -> Result<(), String> {
        c.globals()
            .set(
                "traceLayout",
                std::env::var_os("MYSTIC_TRACE_LAYOUT").is_some(),
            )
            .map_err(|e| e.to_string())?;
        let now = clock.clone();
        c.globals()
            .set(
                "nativeNow",
                Function::new(c.clone(), move || now.now()).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        services::install(&c);
        sockets::install(&c);
        canvas::install(&c, fonts.clone());
        let queue = commands.clone();
        c.globals()
            .set(
                "nativeWindow",
                Function::new(c.clone(), move |cmd: String| queue.borrow_mut().push(cmd)).unwrap(),
            )
            .unwrap();
        let state = semantics.clone();
        clipboard::install(&c, permit.clone());
        c.globals()
            .set(
                "graphemes",
                Function::new(c.clone(), |s: String| {
                    use unicode_segmentation::UnicodeSegmentation;
                    s.graphemes(true).map(str::to_owned).collect::<Vec<_>>()
                })
                .unwrap(),
            )
            .unwrap();

        let fs = fonts.clone();
        let engine = Rc::new(RefCell::new(layout::Engine::default()));
        let bounds = engine.clone();
        c.globals()
            .set(
                "nativeBounds",
                Function::new(c.clone(), move |id: u32| {
                    let e = bounds.borrow();
                    let mut result = e.bounds.get(&id).map(|r| r.to_vec()).unwrap_or_default();
                    if let Some(size) = e.dimensions(id) {
                        result.extend_from_slice(&size);
                    }
                    result
                })
                .unwrap(),
            )
            .unwrap();
        let pointer = engine.clone();
        c.globals()
            .set(
                "nativeElementAt",
                Function::new(c.clone(), move |x: f32, y: f32| {
                    pointer.borrow().element_at(x, y)
                })
                .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        let targets = engine.clone();
        c.globals()
            .set(
                "nativeContains",
                Function::new(c.clone(), move |id: u32, x: f32, y: f32| {
                    targets.borrow().contains(id, x, y)
                })
                .unwrap(),
            )
            .unwrap();
        let geo = engine.clone();
        c.globals()
            .set(
                "fieldHit",
                Function::new(
                    c.clone(),
                    move |id: u32, x: f32, y: f32, key: String, caret: usize| {
                        geo.borrow().field_hit(id, x, y, &key, caret)
                    },
                )
                .unwrap(),
            )
            .unwrap();
        let visual = engine.clone();
        c.globals()
            .set(
                "nativeVisual",
                Function::new(
                    c.clone(),
                    move |id: u32, transform: String, opacity: f32, offset: f32, left: f32| {
                        visual
                            .borrow_mut()
                            .visual(id, transform, opacity, offset, left);
                    },
                )
                .unwrap(),
            )
            .unwrap();
        c.globals()
            .set(
                "nativeMatrix",
                Function::new(c.clone(), |source: String, w: f32, h: f32| {
                    let m = transform::matrix(&source, w, h);
                    vec![m.sx, m.ky, m.kx, m.sy, m.tx, m.ty]
                })
                .unwrap(),
            )
            .unwrap();
        let prototypes = engine.clone();
        c.globals()
            .set(
                "nativeInstance",
                Function::new(
                    c.clone(),
                    move |key: u32,
                          source: u32,
                          label: String,
                          text: String,
                          children: Vec<u32>| {
                        prototypes
                            .borrow_mut()
                            .instantiate(key, source, label, text, children)
                    },
                )
                .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        let updates = engine.clone();
        let target = scene.clone();
        c.globals()
            .set(
                "nativeNode",
                Function::new(
                    c.clone(),
                    move |id: u32, p: layout::Props, text: String, children: Vec<u32>| {
                        updates.borrow_mut().update(id, p, text, children)
                    },
                )
                .unwrap(),
            )
            .unwrap();
        c.globals()
            .set(
                "nativeCommit",
                Function::new(c.clone(), move |id: u32, width: f32, stale: Vec<u32>| {
                    let (ops, hits) =
                        engine
                            .borrow_mut()
                            .commit(&mut fs.borrow_mut(), id, width, stale);
                    std::mem::swap(&mut *state.borrow_mut(), &mut engine.borrow_mut().semantics);
                    *target.borrow_mut() = Rc::new(ops);
                    HitBuffer(hits)
                })
                .unwrap(),
            )
            .unwrap();
        c.globals()
            .set(
                "print",
                Function::new(c.clone(), |s: String| println!("{}", s)).unwrap(),
            )
            .unwrap();
        for (name, src) in [
            ("host.js", include_str!("host.js")),
            ("edit.js", include_str!("edit.js")),
            ("input.js", include_str!("input.js")),
            ("styles.js", include_str!("styles.js")),
            ("bundle-styles.js", include_str!("../dist/styles.js")),
            ("config.js", include_str!("../dist/config.js")),
        ] {
            guard.eval(&c, name, src)?;
        }
        if let Some(test) = &snapshot {
            let config: rquickjs::Object =
                c.globals().get("appConfig").map_err(|e| e.to_string())?;
            if let Some((w, h)) = test.size {
                config.set("width", w).map_err(|e| e.to_string())?;
                config.set("height", h).map_err(|e| e.to_string())?;
            }
            if let Some(scale) = test.scale {
                config.set("scale", scale).map_err(|e| e.to_string())?;
            }
            if test.step.is_some() {
                guard.eval(
                    &c,
                    "test-clock.js",
                    "Date.now = () => 1700000000000 + Math.floor(nativeNow());",
                )?;
            }
        }
        for (name, source) in [
            ("platform.js", include_str!("../dist/platform.js")),
            ("app.js", include_str!("../dist/app.js")),
            ("startup.js", "globalThis.finishStartup?.()"),
        ] {
            guard.eval(&c, name, source)?;
        }
        Ok(())
    })?;
    let frameless = ctx.with(|c| c.globals().get::<_, bool>("frameless").unwrap_or(false));
    let (w, h, title) = ctx.with(|c| -> Result<_, String> {
        let config: rquickjs::Object = c.globals().get("appConfig").map_err(|e| e.to_string())?;
        Ok((
            config
                .get::<_, usize>("width")
                .unwrap_or(if frameless { 900 } else { 660 })
                .clamp(240, 4096),
            config
                .get::<_, usize>("height")
                .unwrap_or(if frameless { 620 } else { 440 })
                .clamp(180, 4096),
            config
                .get::<_, String>("title")
                .unwrap_or_else(|_| "Mystic".to_owned()),
        ))
    })?;
    let tick = move |viewport: Viewport, x: i32, y: i32, key: &str| {
        let (changed, delay) = guard.frame(&ctx, &rt, (viewport, x, y, key), &permit)?;
        Ok((changed.then(|| scene.borrow().clone()), delay))
    };
    if let Some(test) = snapshot {
        let viewport = test.initial(w, h);
        test.run(&tick, fonts, semantics, viewport, frameless, clock)?;
        if test.inspect {
            println!("window {:?}", commands.borrow());
        }
        Ok(())
    } else {
        window::run(
            Box::new(tick),
            fonts,
            semantics,
            commands,
            frameless,
            (w as u32, h as u32),
            title,
        )
    }
}
#[test]
fn incremental_matches_full() {
    let mut fonts = FontSystem::new();
    let mut cache = SwashCache::new();
    let mut renderer = Renderer::default();
    let rect = |id, x, fill: &str| Op {
        id,
        mapping: None,
        masks: None,
        groups: None,
        corners: paint::Corners([6.; 4]),
        rect: [x, 8., 30., 24.],
        fill: fill.into(),
        text: String::new(),
        metric: 6.,
        align: None,
        typography: Default::default(),
        clip: None,
        opacity: 1.,
    };
    let base = rect(1, 5., "#202080");
    let a = rect(2, 17., "#ff000080");
    let b = rect(2, 21., "#33aa4480");
    for (i, ops) in [
        vec![base.clone(), a],
        vec![base.clone(), b.clone()],
        vec![b.clone(), base.clone()],
        vec![base.clone()],
        vec![base],
    ]
    .into_iter()
    .enumerate()
    {
        let scene = Rc::new(ops);
        let area = renderer.update(&scene, 120, 80, &mut fonts, &mut cache, 1.);
        if i > 0 {
            assert!(area < 120 * 80)
        }
        if i == 4 {
            assert_eq!(area, 0)
        }
        let mut full = Renderer::default();
        full.update(&scene, 120, 80, &mut fonts, &mut cache, 1.);
        assert!(
            renderer.pix.as_ref().unwrap().data() == full.pix.as_ref().unwrap().data(),
            "frame {i}"
        )
    }
}
