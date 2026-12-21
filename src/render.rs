//! Damage tracking and software compositing in physical pixels.
use crate::{canvas, layout, paint, vector, FontSystem, Op, Scene, SwashCache, IMAGES};
use std::{cell::RefCell, collections::HashMap};
use tiny_skia::*;
thread_local! {static CACHE:RefCell<HashMap<(usize,u32,u32),Pixmap>>=RefCell::new(HashMap::new());}
#[derive(Default)]
pub(crate) struct Renderer {
    last: Scene,
    pub pix: Option<Pixmap>,
    patches: HashMap<(usize, usize), Pixmap>,
    scale: f32,
    pub damage: Vec<softbuffer::Rect>,
    shaped: std::collections::HashMap<u64, Shaped>,
}
struct Shaped {
    text: String,
    size: f32,
    width: f32,
    align: Option<cosmic_text::Align>,
    typography: layout::Typography,
    buffer: cosmic_text::Buffer,
}

impl Renderer {
    pub fn update(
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
        let tiles = |op: &Op| {
            let [l, t, bw, bh] = op.rect;
            let [cx, cy, cw, ch] = op.clip.unwrap_or(op.rect);
            let x0 = ((l.max(cx) * scale).floor() as usize).min(w) / TILE;
            let y0 = ((t.max(cy) * scale).floor() as usize).min(h) / TILE;
            let x1 = (((l + bw).min(cx + cw) * scale).ceil() as usize)
                .min(w)
                .div_ceil(TILE);
            let y1 = (((t + bh).min(cy + ch) * scale).ceil() as usize)
                .min(h)
                .div_ceil(TILE);
            (y0..y1).map(move |row| row * cols + x0..row * cols + x1.max(x0))
        };
        self.damage.clear();
        if !full {
            // Match stable operation IDs so changes to the caret or focus ring
            // do not damage every layer following them.
            let mut old = std::collections::HashMap::new();
            let mut mark = |op: &Op| {
                for row in tiles(op) {
                    dirty[row].fill(true);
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
        let mut layers = std::collections::HashMap::new();
        if full {
            self.patches.clear();
        }
        if !dirty.iter().any(|&d| d) {
            return 0;
        }
        // Index the visible display list once, preserving painter order.
        let mut bins = vec![Vec::new(); cols * rows];
        for op in ops.iter() {
            if op.opacity <= 0. {
                continue;
            }
            for row in tiles(op) {
                for i in row {
                    if dirty[i] {
                        bins[i].push(op);
                    }
                }
            }
        }
        let mut painted = 0;
        for y in (0..h).step_by(TILE) {
            for x in (0..w).step_by(TILE) {
                if !dirty[y / TILE * cols + x / TILE] {
                    continue;
                }
                let tw = TILE.min(w - x);
                let th = TILE.min(h - y);
                let patch = self
                    .patches
                    .entry((tw, th))
                    .or_insert_with(|| Pixmap::new(tw as u32, th as u32).unwrap());
                patch.fill(Color::from_rgba8(246, 247, 242, 255));
                self.damage.push(softbuffer::Rect {
                    x: x as u32,
                    y: y as u32,
                    width: (tw as u32).try_into().unwrap(),
                    height: (th as u32).try_into().unwrap(),
                });
                paint(
                    patch,
                    &bins[y / TILE * cols + x / TILE],
                    0,
                    fonts,
                    cache,
                    scale,
                    x as f32,
                    y as f32,
                    &mut self.shaped,
                    &mut layers,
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
#[allow(clippy::too_many_arguments)]
fn paint(
    pix: &mut Pixmap,
    ops: &[&Op],
    depth: usize,
    fonts: &mut FontSystem,
    cache: &mut SwashCache,
    scale: f32,
    left: f32,
    top: f32,
    shaped: &mut std::collections::HashMap<u64, Shaped>,
    layers: &mut std::collections::HashMap<u64, Pixmap>,
) {
    let w = pix.width() as usize;
    let h = pix.height() as usize;
    let mut i = 0;
    while i < ops.len() {
        let op = ops[i];
        let start = i;
        i += 1;
        if let Some(&(id, opacity)) = op.groups.as_ref().and_then(|g| g.get(depth)) {
            while i < ops.len()
                && ops[i]
                    .groups
                    .as_ref()
                    .and_then(|g| g.get(depth))
                    .is_some_and(|v| v.0 == id)
            {
                i += 1;
            }
            let Some(mut layer) = Pixmap::new(w as u32, h as u32) else {
                continue;
            };
            paint(
                &mut layer,
                &ops[start..i],
                depth + 1,
                fonts,
                cache,
                scale,
                left,
                top,
                shaped,
                layers,
            );
            pix.draw_pixmap(
                0,
                0,
                layer.as_ref(),
                &PixmapPaint {
                    opacity,
                    ..Default::default()
                },
                Transform::identity(),
                None,
            );
            continue;
        }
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
        let clean_tile = x0 <= 0. && y0 <= 0. && x1 >= w as f32 && y1 >= h as f32;
        let mask = if op.masks.is_some()
            || (!clean_tile
                && op.clip.is_some()
                && (op.text.is_empty() || op.mapping.is_some())
                && (x < x0 || y < y0 || x + width > x1 || y + height > y1))
        {
            let mut m = Mask::new(w as u32, h as u32).unwrap();
            for row in y0.max(0.) as usize..(y1 as usize).min(h) {
                let start = (x0 as usize).min(w);
                let end = (x1 as usize).min(w);
                m.data_mut()[row * w + start..row * w + end].fill(255)
            }
            if let Some(clips) = &op.masks {
                clips.apply(&mut m, scale, left, top);
            }
            Some(m)
        } else {
            None
        };
        if let Some((r, tx)) = op.mapping {
            let [ox, oy, bw, bh] = r.map(|n| n * scale);
            let (iw, ih) = (bw.ceil() as u32, bh.ceil() as u32);
            if iw == 0 || ih == 0 || iw as u64 * ih as u64 > 8_388_608 {
                continue;
            }
            if !layers.contains_key(&op.id) {
                let mut tmp = Pixmap::new(iw, ih).unwrap();
                let mut local = op.clone();
                local.rect = r;
                local.mapping = None;
                local.clip = None;
                local.masks = None;
                local.groups = None;
                paint(
                    &mut tmp,
                    &[&local],
                    0,
                    fonts,
                    cache,
                    scale,
                    ox,
                    oy,
                    shaped,
                    &mut std::collections::HashMap::new(),
                );
                if layers.values().map(|p| p.data().len()).sum::<usize>() + tmp.data().len()
                    > 32 * 1024 * 1024
                {
                    layers.clear()
                }
                layers.insert(op.id, tmp);
            }
            let mat = Transform::from_row(
                tx.sx,
                tx.ky,
                tx.kx,
                tx.sy,
                tx.tx * scale - left,
                tx.ty * scale - top,
            )
            .pre_translate(ox, oy);
            pix.draw_pixmap(
                0,
                0,
                layers[&op.id].as_ref(),
                &PixmapPaint {
                    quality: FilterQuality::Bilinear,
                    ..Default::default()
                },
                mat,
                mask.as_ref(),
            );
            continue;
        }
        if let Some(id) = op
            .fill
            .strip_prefix("canvas:")
            .and_then(|v| v.split(':').next()?.parse().ok())
        {
            canvas::composite(id, pix, [x, y, width, height], op.opacity, mask.as_ref());
            continue;
        }
        let asset = op
            .fill
            .strip_prefix("asset:")
            .and_then(|s| s.parse::<usize>().ok())
            .and_then(|i| IMAGES.get(i).map(|bytes| (i, *bytes)))
            .or_else(|| {
                use std::hash::{DefaultHasher, Hash, Hasher};
                let svg = op.fill.strip_prefix("svg:")?;
                let mut hash = DefaultHasher::new();
                svg.hash(&mut hash);
                Some((
                    (hash.finish() as usize) | (1 << (usize::BITS - 1)),
                    svg.as_bytes(),
                ))
            });
        if let Some((i, bytes)) = asset {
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
                        if cache.values().map(|p| p.data().len()).sum::<usize>() + img.data().len()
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
            continue;
        }
        let gradient = if op.fill.contains("gradient(") {
            paint::gradient(&op.fill, [x, y, width, height], op.opacity)
        } else {
            None
        };
        let [r, g, b, a] = match op.fill.parse::<csscolorparser::Color>() {
            Ok(c) => c.to_rgba8(),
            Err(_) if gradient.is_some() => [0; 4],
            _ => continue,
        };
        let alpha = (a as f32 * op.opacity) as u8;
        if !op.text.is_empty() {
            let size = op.metric * scale;
            if !shaped.get(&op.id).is_some_and(|s| {
                s.text == op.text
                    && s.width == width
                    && s.size == size
                    && s.align == op.align
                    && s.typography == op.typography
            }) {
                let mut buffer =
                    op.typography
                        .layout(fonts, &op.text, op.metric * scale, Some(width));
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
                        typography: op.typography.clone(),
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
                let spacing = op.typography.spacing * size;
                let advance = run.glyphs.len() as f32 * spacing;
                let offset = match op.align {
                    Some(cosmic_text::Align::Right) => -advance,
                    Some(cosmic_text::Align::Center) => -advance / 2.,
                    _ => 0.,
                };
                if !op.typography.decoration.is_empty() {
                    let start = x + run.glyphs.first().map(|g| g.x).unwrap_or(0.) + offset;
                    for (kind, dy) in [
                        ("underline", 0.10),
                        ("line-through", -0.30),
                        ("overline", -0.83),
                    ] {
                        if !op.typography.decoration.contains(kind) {
                            continue;
                        }
                        let mut paint = Paint::default();
                        paint.set_color_rgba8(r, g, b, alpha);
                        let left = start.max(x).max(x0);
                        let top = (y + run.line_y + dy * size).max(y);
                        if let Some(bounds) = Rect::from_ltrb(
                            left,
                            top,
                            (start + run.line_w + advance).min(x + width).min(x1),
                            (top + (size / 16.).max(1.)).min(y + height),
                        ) {
                            pix.fill_rect(bounds, &paint, Transform::identity(), mask.as_ref())
                        }
                    }
                }
                for (index, glyph) in run.glyphs.iter().enumerate() {
                    let dx = offset + index as f32 * spacing;
                    if x + glyph.x + dx > w as f32 + size || x + glyph.x + dx + glyph.w < -size {
                        continue;
                    }
                    let g = glyph.physical((dx, 0.), 1.);
                    cache.with_pixels(
                        fonts,
                        g.cache_key,
                        glyph.color_opt.unwrap_or(base),
                        |gx, gy, c| {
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
                            let a = if let Some(mask) = &mask {
                                a * mask.data()[start / 4] as u32 / 255
                            } else {
                                a
                            };
                            if a == 0 {
                                return;
                            }
                            let prev = pix.data()[start + 3] as u32;
                            pix.data_mut()[start + 3] = (a + (prev * (255 - a) + 127) / 255) as u8;
                            for (dst, v) in pix.data_mut()[start..start + 3].iter_mut().zip([
                                c.r(),
                                c.g(),
                                c.b(),
                            ]) {
                                *dst = ((*dst as u32 * (255 - a) + v as u32 * a + 127) / 255) as u8;
                            }
                        },
                    );
                }
            }
        } else {
            let radii = op.corners.scale(scale).normalized(width, height);
            let Some(rect) = Rect::from_xywh(x, y, width, height) else {
                continue;
            };
            // Large opaque, aligned fills are the common case on desktop.
            // Bypass path construction, per-pixel shading and alpha blending.
            let inside = if radii.rounded() {
                let [tl, tr, br, bl] = radii.0;
                x + tl.max(bl) <= 0. && x + width - tr.max(br) >= w as f32
                    || y + tl.max(tr) <= 0. && y + height - bl.max(br) >= h as f32
            } else {
                true
            };
            if inside
                && alpha == 255
                && gradient.is_none()
                && mask.is_none()
                && [x, y, width, height].iter().all(|v| v.fract() == 0.)
            {
                let color = ColorU8::from_rgba(r, g, b, 255).premultiply();
                let start = (x as usize).min(w);
                let end = ((x + width) as usize).min(w);
                if start < end {
                    for row in y as usize..((y + height) as usize).min(h) {
                        pix.pixels_mut()[row * w + start..row * w + end].fill(color);
                    }
                }
                continue;
            }
            let mut brush = Paint::default();
            brush.set_color_rgba8(r, g, b, alpha);
            if let Some(shader) = gradient {
                brush.shader = shader;
            }
            if inside {
                pix.fill_rect(rect, &brush, Transform::identity(), mask.as_ref());
            } else if let Some(path) = radii.path([x, y, width, height]) {
                pix.fill_path(
                    &path,
                    &brush,
                    FillRule::Winding,
                    Transform::identity(),
                    mask.as_ref(),
                );
            }
        }
    }
}
