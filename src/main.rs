#[cfg(feature = "accessibility")]
mod access;
mod clipboard;
mod editor;
mod layout;
mod vector;
mod window;
type Semantics = Rc<RefCell<Vec<layout::Semantic>>>;
const IMAGES: &[&[u8]] = include!("../dist/images.rs");
thread_local! {static CACHE:RefCell<std::collections::HashMap<(usize,u32,u32),Pixmap>>=RefCell::new(std::collections::HashMap::new());}

use cosmic_text::{FontSystem, SwashCache};
use rquickjs::{CatchResultExt, Context, Function, Runtime};
use std::{cell::RefCell, rc::Rc};
use tiny_skia::*;

#[derive(Clone, PartialEq, Debug)]
pub struct Op {
    id: u64,
    rect: [f32; 4],
    metric: f32,
    align: Option<cosmic_text::Align>,
    clip: Option<[f32; 4]>,
    opacity: f32,
    fill: String,
    text: String,
}
type Scene = Rc<Vec<Op>>;
#[derive(Default)]
struct Renderer {
    last: Scene,
    pix: Option<Pixmap>,
    scale: f32,
    damage: Vec<softbuffer::Rect>,
    shaped: std::collections::HashMap<u64, Shaped>,
}
struct Shaped {
    text: String,
    size: f32,
    width: f32,
    align: Option<cosmic_text::Align>,
    buffer: cosmic_text::Buffer,
}

impl Renderer {
    fn update(
        &mut self,
        ops: &Scene,
        w: usize,
        h: usize,
        fonts: &mut FontSystem,
        cache: &mut SwashCache,
        scale: f32,
    ) -> usize {
        let full = self
            .pix
            .as_ref()
            .is_none_or(|p| p.width() != w as u32 || p.height() != h as u32)
            || self.scale != scale;
        const TILE: usize = 96;
        let cols = w.div_ceil(TILE);
        let rows = h.div_ceil(TILE);
        let mut dirty = vec![full; rows * cols];
        self.damage.clear();
        if !full {
            // Match stable operation IDs so changes to the caret or focus ring
            // do not damage every layer following them.
            let mut old = std::collections::HashMap::new();
            let mut mark = |op: &Op| {
                let [l, t, bw, bh] = op.rect;
                let [cx, cy, cw, ch] = op.clip.unwrap_or([l, t, bw, bh]);
                let left = (l.max(cx) * scale).floor() as usize;
                let top = (t.max(cy) * scale).floor() as usize;
                let right = (((l + bw).min(cx + cw) * scale).ceil() as usize).min(w);
                let bottom = (((t + bh).min(cy + ch) * scale).ceil() as usize).min(h);
                if right <= left || bottom <= top {
                    return;
                }
                for j in top / TILE..bottom.div_ceil(TILE) {
                    dirty[j * cols + left / TILE..j * cols + right.div_ceil(TILE)].fill(true)
                }
            };
            for (i, op) in self.last.iter().enumerate() {
                if op.id % 32 == 6 {
                    mark(op)
                } else {
                    old.insert(op.id, (i, op));
                }
            }
            let mut last_index = None;
            for op in ops.iter() {
                if let Some((index, prev)) = old.remove(&op.id) {
                    if let Some(last) = last_index {
                        if last > index {
                            for layer in &self.last[index..=last] {
                                mark(layer)
                            }
                            mark(op);
                        }
                    }
                    last_index = Some(last_index.unwrap_or(index).max(index));
                    if prev == op {
                        continue;
                    }
                    mark(prev);
                }
                mark(op);
            }
            for (_, prev) in old.into_values() {
                mark(prev)
            }
        }
        self.scale = scale;
        self.last = ops.clone();
        if self.shaped.len() > 256 {
            self.shaped.clear()
        }
        if full {
            self.pix = Some(Pixmap::new(w as u32, h as u32).unwrap())
        }
        let pix = self.pix.as_mut().unwrap();
        let mut painted = 0;
        for y in (0..h).step_by(TILE) {
            for x in (0..w).step_by(TILE) {
                if !dirty[y / TILE * cols + x / TILE] {
                    continue;
                }
                let tw = TILE.min(w - x);
                let th = TILE.min(h - y);
                let mut patch = Pixmap::new(tw as u32, th as u32).unwrap();
                patch.fill(Color::from_rgba8(246, 247, 242, 255));
                self.damage.push(softbuffer::Rect {
                    x: x as u32,
                    y: y as u32,
                    width: (tw as u32).try_into().unwrap(),
                    height: (th as u32).try_into().unwrap(),
                });
                paint(
                    &mut patch,
                    ops,
                    fonts,
                    cache,
                    scale,
                    x as f32,
                    y as f32,
                    &mut self.shaped,
                );
                for (row, src) in patch.data().chunks_exact(4 * tw).enumerate() {
                    let start = ((y + row) * w + x) * 4;
                    pix.data_mut()[start..start + src.len()].copy_from_slice(src)
                }
                painted += tw * th;
            }
        }
        painted
    }
}
fn paint(
    pix: &mut Pixmap,
    ops: &[Op],
    fonts: &mut FontSystem,
    cache: &mut SwashCache,
    scale: f32,
    left: f32,
    top: f32,
    shaped: &mut std::collections::HashMap<u64, Shaped>,
) {
    let w = pix.width() as usize;
    let h = pix.height() as usize;
    for op in ops {
        let [xx, yy, width, height] = op.rect.map(|n| n * scale);
        let (x, y) = (xx - left, yy - top);
        if x >= w as f32 || y >= h as f32 || x + width <= 0. || y + height <= 0. {
            continue;
        }
        if width <= 0. || height <= 0. {
            continue;
        }

        let bounds = op
            .clip
            .map(|c| {
                [
                    c[0] * scale - left,
                    c[1] * scale - top,
                    (c[0] + c[2]) * scale - left,
                    (c[1] + c[3]) * scale - top,
                ]
            })
            .unwrap_or([0., 0., w as f32, h as f32]);
        let [x0, y0, x1, y1] = bounds.map(|n| n.round());
        if x1 <= x0
            || y1 <= y0
            || x >= x1
            || y >= y1
            || x + width <= x0
            || y + height <= y0
            || op.opacity == 0.
        {
            continue;
        }
        let mask = if op.clip.is_some()
            && op.text.is_empty()
            && (x < x0 || y < y0 || x + width > x1 || y + height > y1)
        {
            let mut m = Mask::new(w as u32, h as u32).unwrap();
            for row in y0.max(0.) as usize..(y1 as usize).min(h) {
                let start = (x0 as usize).min(w);
                let end = (x1 as usize).min(w);
                m.data_mut()[row * w + start..row * w + end].fill(255)
            }
            Some(m)
        } else {
            None
        };
        if let Some(i) = op
            .fill
            .strip_prefix("asset:")
            .and_then(|s| s.parse::<usize>().ok())
        {
            if let Some(bytes) = IMAGES.get(i) {
                CACHE.with_borrow_mut(|cache| {
                    let raster = bytes.starts_with(b"\x89PNG");
                    let key = if raster {
                        (i, 0, 0)
                    } else {
                        (i, width.ceil() as u32, height.ceil() as u32)
                    };
                    if !cache.contains_key(&key) {
                        let image = if raster {
                            Pixmap::decode_png(bytes).ok()
                        } else {
                            vector::render(i, bytes, key.1, key.2)
                        };
                        if let Some(img) = image {
                            if cache.values().map(|p| p.data().len()).sum::<usize>()
                                + img.data().len()
                                > 32 * 1024 * 1024
                            {
                                cache.clear()
                            }
                            cache.insert(key, img);
                        }
                    }
                    if let Some(img) = cache.get(&key) {
                        let transform = Transform::from_row(
                            width / img.width() as f32,
                            0.,
                            0.,
                            height / img.height() as f32,
                            x,
                            y,
                        );
                        pix.draw_pixmap(
                            0,
                            0,
                            img.as_ref(),
                            &PixmapPaint {
                                opacity: op.opacity,
                                quality: FilterQuality::Bilinear,
                                ..Default::default()
                            },
                            transform,
                            mask.as_ref(),
                        );
                    }
                });
            }
            continue;
        }
        let gradient = op
            .fill
            .strip_prefix("linear-gradient(")
            .and_then(|s| s.strip_suffix(')'))
            .and_then(|s| {
                let parts: Vec<_> = s.split(',').map(str::trim).collect();
                let (start, end) = match parts.first().copied()? {
                    "to right" | "90deg" => (Point::from_xy(x, y), Point::from_xy(x + width, y)),
                    _ => (Point::from_xy(x, y), Point::from_xy(x, y + height)),
                };
                let colors: Vec<_> = parts
                    .iter()
                    .filter_map(|s| s.parse::<csscolorparser::Color>().ok())
                    .collect();
                if colors.len() < 2 {
                    return None;
                }
                let steps = (colors.len() - 1) as f32;
                let stops = colors
                    .into_iter()
                    .enumerate()
                    .map(|(i, c)| {
                        let [r, g, b, a] = c.to_rgba8();
                        GradientStop::new(
                            i as f32 / steps,
                            Color::from_rgba8(r, g, b, (a as f32 * op.opacity) as u8),
                        )
                    })
                    .collect();
                LinearGradient::new(start, end, stops, SpreadMode::Pad, Transform::identity())
            });
        let [r, g, b, a] = match op.fill.parse::<csscolorparser::Color>() {
            Ok(c) => c.to_rgba8(),
            Err(_) if gradient.is_some() => [0; 4],
            _ => continue,
        };
        let alpha = (a as f32 * op.opacity) as u8;
        if !op.text.is_empty() {
            let size = op.metric * scale;
            if !shaped.get(&op.id).is_some_and(|s| {
                s.text == op.text && s.width == width && s.size == size && s.align == op.align
            }) {
                let mut buffer = layout::shape(fonts, &op.text, op.metric * scale, Some(width));
                if op.align.is_some() {
                    for line in &mut buffer.lines {
                        line.set_align(op.align);
                    }
                    buffer.shape_until_scroll(fonts, false);
                }
                shaped.insert(
                    op.id,
                    Shaped {
                        text: op.text.clone(),
                        width,
                        size,
                        align: op.align,
                        buffer,
                    },
                );
            }
            let buffer = &shaped[&op.id].buffer;
            if cache.image_cache.len() > 4096 {
                *cache = SwashCache::new()
            }
            let base = cosmic_text::Color::rgba(r, g, b, 255);
            // Reject whole lines and glyphs before iterating their coverage masks.
            for run in buffer.layout_runs() {
                if y + run.line_top > h as f32 + size || y + run.line_top + run.line_height < -size
                {
                    continue;
                }
                for glyph in run.glyphs {
                    if x + glyph.x > w as f32 + size || x + glyph.x + glyph.w < -size {
                        continue;
                    }
                    let g = glyph.physical((0., 0.), 1.);
                    cache.with_pixels(fonts, g.cache_key, base, |gx, gy, c| {
                        let dx = g.x + gx;
                        let dy = run.line_y as i32 + g.y + gy;
                        let xx = x.round() as i64 + dx as i64;
                        let yy = y.round() as i64 + dy as i64;
                        if xx < x0 as i64
                            || xx >= x1 as i64
                            || yy < y0 as i64
                            || yy >= y1 as i64
                            || xx < x.floor() as i64
                            || yy < y.floor() as i64
                            || xx >= (x + width).ceil() as i64
                            || yy >= (y + height).ceil() as i64
                            || xx < 0
                            || yy < 0
                            || xx >= w as i64
                            || yy >= h as i64
                        {
                            return;
                        }
                        let start = (yy as usize * w + xx as usize) * 4;
                        let a = c.a() as u32 * alpha as u32 / 255;
                        for (dst, v) in
                            pix.data_mut()[start..start + 3]
                                .iter_mut()
                                .zip([c.r(), c.g(), c.b()])
                        {
                            *dst = ((*dst as u32 * (255 - a) + v as u32 * a + 127) / 255) as u8;
                        }
                    });
                }
            }
        } else {
            let rgba = [r, g, b, alpha];
            let r = (op.metric * scale).max(0.).min(width / 2.).min(height / 2.);
            let (b, d) = (x + width, y + height);
            let mut path = PathBuilder::new();
            path.move_to(x + r, y);
            path.line_to(b - r, y);
            path.quad_to(b, y, b, y + r);
            path.line_to(b, d - r);
            path.quad_to(b, d, b - r, d);
            path.line_to(x + r, d);
            path.quad_to(x, d, x, d - r);
            path.line_to(x, y + r);
            path.quad_to(x, y, x + r, y);
            path.close();
            let mut paint = Paint::default();
            paint.set_color_rgba8(rgba[0], rgba[1], rgba[2], rgba[3]);
            if let Some(shader) = gradient {
                paint.shader = shader
            }
            pix.fill_path(
                &path.finish().unwrap(),
                &paint,
                FillRule::Winding,
                Transform::identity(),
                mask.as_ref(),
            );
        }
    }
}
fn main() {
    let mut db = cosmic_text::fontdb::Database::new();
    db.load_font_data(include_bytes!("../NotoSans-Regular.ttf").to_vec());
    #[cfg(feature = "system-fonts")]
    db.load_system_fonts();
    let fonts = Rc::new(RefCell::new(FontSystem::new_with_locale_and_db(
        "en-US".into(),
        db,
    )));
    let mut cache = SwashCache::new();
    let rt = Runtime::new().unwrap();
    rt.set_max_stack_size(4 * 1024 * 1024);
    let ctx = Context::full(&rt).unwrap();

    let scene = Rc::new(RefCell::new(Scene::default()));
    let semantics = Semantics::default();
    let commands = Rc::new(RefCell::new(Vec::<String>::new()));
    let permit = Rc::new(std::cell::Cell::new(0u8));
    ctx.with(|c| {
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
        let geo = engine.clone();
        c.globals()
            .set(
                "fieldHit",
                Function::new(
                    c.clone(),
                    move |id: u32, x: f32, y: f32, key: String, caret: usize| {
                        geo.borrow()
                            .editors
                            .get(&id)
                            .map_or(caret, |g| g.1.geo.hit(x, y, &key, caret))
                    },
                )
                .unwrap(),
            )
            .unwrap();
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
                    *state.borrow_mut() = std::mem::take(&mut engine.borrow_mut().semantics);
                    *target.borrow_mut() = Rc::new(ops);
                    hits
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
        for src in [
            include_str!("host.js"),
            include_str!("edit.js"),
            include_str!("styles.js"),
            include_str!("../dist/styles.js"),
            include_str!("../dist/app.js"),
        ] {
            c.eval::<(), _>(src).catch(&c).unwrap();
        }
    });
    let frameless = ctx.with(|c| c.globals().get::<_, bool>("frameless").unwrap_or(false));
    let (w, h) = if frameless { (900, 620) } else { (660, 440) };
    let tick = move |w: usize, h: usize, x: i32, y: i32, key: &str| {
        permit.set(match key {
            "paste" => 1,
            "copy" | "cut" => 2,
            _ => 0,
        });
        ctx.with(|c| {
            let f: Function = c.globals().get("dispatchInput").unwrap();
            f.call::<_, ()>((w, h, x, y, key)).catch(&c).unwrap()
        });
        permit.set(0);
        while rt.execute_pending_job().unwrap() {}
        // Framework state jobs finish before layout so a key event produces one frame.
        let result = ctx.with(|c| {
            c.globals()
                .get::<_, Function>("flushFrame")
                .unwrap()
                .call::<_, bool>((w, h))
                .catch(&c)
                .unwrap()
        });
        let delay = ctx.with(|c| {
            c.globals()
                .get::<_, Function>("nextWake")
                .unwrap()
                .call::<_, u32>(())
                .unwrap()
        });
        (result.then(|| scene.borrow().clone()), delay)
    };

    if std::env::args().nth(1).as_deref() == Some("--snapshot") {
        let file = std::env::args().nth(2).expect("provide PNG path");
        let mut data = Scene::default();
        let mut renderer = Renderer::default();
        for i in 0..24 {
            let (s, _) = tick(
                w,
                h,
                -1,
                -1,
                match i {
                    _ if frameless => "",
                    10 => "tab",
                    11 => "enter",
                    _ => "",
                },
            );
            if let Some(s) = s {
                renderer.update(&s, w, h, &mut fonts.borrow_mut(), &mut cache, 1.);
                data = s
            }
            if i == 9 {
                println!(
                    "before {:?}",
                    data.iter().map(|op| &op.text).collect::<Vec<_>>()
                )
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        println!(
            "after {:?}",
            data.iter().map(|op| &op.text).collect::<Vec<_>>()
        );
        let trace = std::env::args().any(|v| v == "--timing");
        for arg in std::env::args().skip(3) {
            if let Some(key) = arg.strip_prefix("--event=") {
                for i in 0..3 {
                    let (x, y, key) = if let Some(coords) = key.strip_prefix("point:") {
                        let mut event = coords.splitn(3, ',');
                        (
                            event.next().unwrap().parse().unwrap(),
                            event.next().unwrap().parse().unwrap(),
                            event.next().unwrap_or(""),
                        )
                    } else {
                        (-1, -1, key)
                    };
                    let start = std::time::Instant::now();
                    let (s, _) = if i == 0 {
                        tick(w, h, x, y, key)
                    } else {
                        tick(w, h, -1, -1, "")
                    };
                    let host = start.elapsed();
                    if let Some(s) = s {
                        renderer.update(&s, w, h, &mut fonts.borrow_mut(), &mut cache, 1.);
                        data = s;
                        if trace {
                            println!(
                                "tick_us {} {}",
                                host.as_micros(),
                                (start.elapsed() - host).as_micros()
                            );
                        }
                    }
                }
            }
        }
        if std::env::args().any(|s| s == "--inspect") {
            println!("semantics {:?}", semantics.borrow());
            let mut full = Renderer::default();
            full.update(&data, w, h, &mut fonts.borrow_mut(), &mut cache, 1.);
            assert!(
                renderer.pix.as_ref().unwrap().data() == full.pix.as_ref().unwrap().data(),
                "incremental pixel mismatch"
            );
        }
        renderer.pix.as_ref().unwrap().save_png(file).unwrap();
        if std::env::args().any(|s| s == "--inspect") {
            println!("window {:?}", commands.borrow());
        }
        if let Some(i) = std::env::args().position(|v| v == "--click") {
            let x = std::env::args().nth(i + 1).unwrap().parse().unwrap();
            let y = std::env::args().nth(i + 2).unwrap().parse().unwrap();
            for i in 0..10 {
                let (s, _) = tick(w, h, if i == 0 { x } else { -1 }, y, "");
                if let Some(s) = s {
                    renderer.update(&s, w, h, &mut fonts.borrow_mut(), &mut cache, 1.);
                    data = s
                }
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            println!(
                "pointer {:?}",
                data.iter().map(|op| &op.text).collect::<Vec<_>>()
            );
        }
        return;
    }

    window::run(
        tick,
        fonts,
        semantics,
        commands,
        frameless,
        (w as u32, h as u32),
    );
}
#[test]
fn incremental_matches_full() {
    let mut fonts = FontSystem::new();
    let mut cache = SwashCache::new();
    let mut renderer = Renderer::default();
    let rect = |id, x, fill: &str| Op {
        id,
        rect: [x, 8., 30., 24.],
        fill: fill.into(),
        text: String::new(),
        metric: 6.,
        align: None,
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
