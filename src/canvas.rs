// Each JS context owns a surface through a bound function. The compositor
// retains only a weak reference, so detached canvases can be collected.
use crate::services::Bytes;
use rquickjs::{Ctx, Function, TypedArray};
use std::{
    cell::RefCell,
    collections::HashMap,
    rc::{Rc, Weak},
};
use tiny_skia::*;
type Surface = RefCell<Pixmap>;
thread_local! {static SURFACES:RefCell<HashMap<u32,Weak<Surface>>>=RefCell::new(HashMap::new());}
fn surface(id: u32) -> Option<Rc<Surface>> {
    SURFACES.with_borrow(|s| s.get(&id)?.upgrade())
}
fn create(c: Ctx<'_>, id: u32, w: u32, h: u32) -> rquickjs::Result<Option<Function<'_>>> {
    if w as u64 * h as u64 > 8_388_608 {
        return Ok(None);
    }
    let Some(pix) = Pixmap::new(w, h) else {
        return Ok(None);
    };
    let pix = Rc::new(RefCell::new(pix));
    SURFACES.with_borrow_mut(|s| {
        s.retain(|_, p| p.strong_count() > 0);
        s.insert(id, Rc::downgrade(&pix));
    });
    Function::new(c, move || {
        Bytes(pix.borrow().encode_png().unwrap_or_default())
    })
    .map(Some)
}
pub fn composite(id: u32, target: &mut Pixmap, rect: [f32; 4], opacity: f32, mask: Option<&Mask>) {
    if let Some(src) = surface(id) {
        let p = src.borrow();
        let [x, y, w, h] = rect;
        target.draw_pixmap(
            0,
            0,
            p.as_ref(),
            &PixmapPaint {
                opacity,
                quality: FilterQuality::Bilinear,
                ..Default::default()
            },
            Transform::from_row(w / p.width() as f32, 0., 0., h / p.height() as f32, x, y),
            mask,
        );
    }
}
fn read(id: u32, x: i32, y: i32, w: u32, h: u32) -> Bytes {
    let Some(s) = surface(id) else {
        return Bytes(vec![]);
    };
    if w as u64 * h as u64 > 8_388_608 {
        return Bytes(vec![]);
    }
    let p = s.borrow();
    let mut data = Vec::with_capacity((w * h * 4) as usize);
    for j in 0..h {
        for i in 0..w {
            let dx = (x as u32).wrapping_add(i);
            let dy = (y as u32).wrapping_add(j);
            let c = if dx < p.width() && dy < p.height() {
                p.pixel(dx, dy).unwrap()
            } else {
                PremultipliedColorU8::TRANSPARENT
            }
            .demultiply();
            data.extend([c.red(), c.green(), c.blue(), c.alpha()]);
        }
    }
    Bytes(data)
}
fn write(id: u32, x: i32, y: i32, w: u32, bytes: TypedArray<u8>) {
    let Some(s) = surface(id) else { return };
    if w == 0 {
        return;
    }
    let mut p = s.borrow_mut();
    let width = p.width();
    let height = p.height();
    for (i, c) in bytes
        .as_bytes()
        .unwrap_or_default()
        .chunks_exact(4)
        .enumerate()
    {
        let dx = (x as u32).wrapping_add(i as u32 % w);
        let dy = (y as u32).wrapping_add(i as u32 / w);
        if dx < width && dy < height {
            p.pixels_mut()[(dy * width + dx) as usize] =
                ColorU8::from_rgba(c[0], c[1], c[2], c[3]).premultiply()
        }
    }
}
fn path(data: &[f32]) -> Option<Path> {
    let mut b = PathBuilder::new();
    let mut d = data.iter().copied();
    while let Some(cmd) = d.next() {
        match cmd as u8 {
            0 => b.move_to(d.next()?, d.next()?),
            1 => b.line_to(d.next()?, d.next()?),
            2 => b.quad_to(d.next()?, d.next()?, d.next()?, d.next()?),
            3 => b.cubic_to(
                d.next()?,
                d.next()?,
                d.next()?,
                d.next()?,
                d.next()?,
                d.next()?,
            ),
            4 => b.close(),
            _ => return None,
        }
    }
    b.finish()
}
fn clip(p: &Pixmap, clips: Vec<Vec<f32>>) -> Option<Mask> {
    let mut mask = None;
    for data in clips {
        let Some(path) = path(&data) else {
            return Mask::new(p.width(), p.height());
        };
        if let Some(m) = &mut mask {
            Mask::intersect_path(m, &path, FillRule::Winding, true, Transform::identity())
        } else {
            let mut m = Mask::new(p.width(), p.height())?;
            m.fill_path(&path, FillRule::Winding, true, Transform::identity());
            mask = Some(m)
        }
    }
    mask
}
fn color(s: &str, alpha: f32) -> Color {
    let [r, g, b, a] = s
        .parse::<csscolorparser::Color>()
        .map(|c| c.to_rgba8())
        .unwrap_or([0, 0, 0, 255]);
    Color::from_rgba8(r, g, b, (a as f32 * alpha) as u8)
}
fn matrix(v: &[f32]) -> Transform {
    match v {
        [a, b, c, d, e, f, ..] => Transform::from_row(*a, *b, *c, *d, *e, *f),
        _ => Transform::identity(),
    }
}
fn paint(
    id: u32,
    kind: String,
    data: Vec<f32>,
    args: Vec<f32>,
    strings: Vec<String>,
    clips: Vec<Vec<f32>>,
) {
    let Some(s) = surface(id) else { return };
    if args.len() < 3 || strings.len() < 4 {
        return;
    }
    let Some(path) = path(&data) else { return };
    let mut p = s.borrow_mut();
    let mask = clip(&p, clips);
    let mut paint = Paint::default();
    paint.set_color(color(&strings[0], args[0]));
    paint.blend_mode = match strings[3].as_str() {
        "destination-out" => BlendMode::DestinationOut,
        "destination-over" => BlendMode::DestinationOver,
        "multiply" => BlendMode::Multiply,
        "screen" => BlendMode::Screen,
        "lighter" => BlendMode::Plus,
        "xor" => BlendMode::Xor,
        _ => BlendMode::SourceOver,
    };
    if kind == "clear" {
        paint.blend_mode = BlendMode::Clear
    }
    if args.len() >= 7 && strings.len() > 4 {
        let stops = args[7..]
            .iter()
            .zip(&strings[4..])
            .map(|(&offset, c)| GradientStop::new(offset, color(c, args[0])))
            .collect();
        if let Some(shader) = LinearGradient::new(
            Point::from_xy(args[3], args[4]),
            Point::from_xy(args[5], args[6]),
            stops,
            SpreadMode::Pad,
            Transform::identity(),
        ) {
            paint.shader = shader
        }
    }
    if kind == "stroke" {
        let stroke = Stroke {
            width: args[1],
            line_cap: match strings[1].as_str() {
                "round" => LineCap::Round,
                "square" => LineCap::Square,
                _ => LineCap::Butt,
            },
            line_join: match strings[2].as_str() {
                "round" => LineJoin::Round,
                "bevel" => LineJoin::Bevel,
                _ => LineJoin::Miter,
            },
            ..Default::default()
        };
        p.stroke_path(&path, &paint, &stroke, Transform::identity(), mask.as_ref());
    } else {
        p.fill_path(
            &path,
            &paint,
            if args[2] == 1. {
                FillRule::EvenOdd
            } else {
                FillRule::Winding
            },
            Transform::identity(),
            mask.as_ref(),
        )
    }
}
fn image(id: u32, source: String, args: Vec<f32>, clips: Vec<Vec<f32>>) {
    let Some(s) = surface(id) else { return };
    let Some((prefix, index)) = source.split_once(':') else {
        return;
    };
    let Ok(i) = index.parse::<usize>() else {
        return;
    };
    if args.len() != 15 {
        return;
    }
    let img = if prefix == "asset" {
        let Some(bytes) = crate::IMAGES.get(i) else {
            return;
        };
        if bytes.starts_with(b"\x89PNG") {
            Pixmap::decode_png(bytes).ok()
        } else {
            crate::vector::render(i, bytes, args[8] as u32, args[9] as u32)
        }
    } else {
        surface(i as u32).map(|v| v.borrow().clone())
    };
    let Some(mut img) = img else { return };
    if args[13] > 0. && args[14] > 0. {
        let Some(rect) = IntRect::from_xywh(
            args[11] as i32,
            args[12] as i32,
            args[13] as u32,
            args[14] as u32,
        ) else {
            return;
        };
        let Some(part) = img.clone_rect(rect) else {
            return;
        };
        img = part;
    }
    let transform = matrix(&args)
        .pre_translate(args[6], args[7])
        .pre_scale(args[8] / img.width() as f32, args[9] / img.height() as f32);
    let mut p = s.borrow_mut();
    let mask = clip(&p, clips);
    p.draw_pixmap(
        0,
        0,
        img.as_ref(),
        &PixmapPaint {
            opacity: args[10],
            quality: FilterQuality::Bilinear,
            ..Default::default()
        },
        transform,
        mask.as_ref(),
    )
}
pub fn install(c: &Ctx, fonts: Rc<RefCell<cosmic_text::FontSystem>>) {
    let g = c.globals();
    g.set(
        "canvasBase64",
        Function::new(c.clone(), |v: TypedArray<u8>| {
            use base64::Engine;
            base64::engine::general_purpose::STANDARD.encode(v.as_bytes().unwrap_or_default())
        })
        .unwrap(),
    )
    .unwrap();
    g.set("canvasCreate", Function::new(c.clone(), create).unwrap())
        .unwrap();
    g.set("canvasRead", Function::new(c.clone(), read).unwrap())
        .unwrap();
    g.set("canvasWrite", Function::new(c.clone(), write).unwrap())
        .unwrap();
    g.set("canvasPaint", Function::new(c.clone(), paint).unwrap())
        .unwrap();
    g.set("canvasImage", Function::new(c.clone(), image).unwrap())
        .unwrap();
    let cache = RefCell::new(cosmic_text::SwashCache::new());
    g.set(
        "canvasText",
        Function::new(
            c.clone(),
            move |id: u32,
                  text: String,
                  args: Vec<f32>,
                  styles: Vec<String>,
                  clips: Vec<Vec<f32>>| {
                if args.len() != 10 || styles.len() != 4 {
                    return 0.;
                }
                let mut fonts = fonts.borrow_mut();
                let size = args[8].clamp(1., 256.);
                let buffer = crate::layout::Typography::canvas(&styles[3])
                    .layout(&mut fonts, &text, size, None);
                let Some(run) = buffer.layout_runs().next() else {
                    return 0.;
                };
                let w = run.line_w;
                let Some(s) = surface(id) else { return w };
                let x = args[6]
                    - match styles[1].as_str() {
                        "center" => w / 2.,
                        "right" | "end" => w,
                        _ => 0.,
                    };
                let y = args[7]
                    - match styles[2].as_str() {
                        "top" | "hanging" => 0.,
                        "middle" => run.line_height / 2.,
                        "bottom" => run.line_height,
                        _ => run.line_y,
                    };
                let Some(mut img) = Pixmap::new(
                    (w.ceil() as u32).min(16384).max(1),
                    run.line_height.ceil() as u32,
                ) else {
                    return w;
                };
                let c = color(&styles[0], args[9]).to_color_u8();
                let mut cache = cache.borrow_mut();
                if cache.image_cache.len() > 2048 {
                    *cache = cosmic_text::SwashCache::new()
                }
                buffer.draw(
                    &mut fonts,
                    &mut cache,
                    cosmic_text::Color::rgba(c.red(), c.green(), c.blue(), c.alpha()),
                    |x, y, _, _, v| {
                        if x >= 0 && y >= 0 && (x as u32) < img.width() && (y as u32) < img.height()
                        {
                            let i = y as usize * img.width() as usize + x as usize;
                            img.pixels_mut()[i] =
                                ColorU8::from_rgba(v.r(), v.g(), v.b(), v.a()).premultiply()
                        }
                    },
                );
                let mut p = s.borrow_mut();
                let mask = clip(&p, clips);
                p.draw_pixmap(
                    0,
                    0,
                    img.as_ref(),
                    &PixmapPaint::default(),
                    matrix(&args).pre_translate(x, y),
                    mask.as_ref(),
                );
                w
            },
        )
        .unwrap(),
    )
    .unwrap();
}
