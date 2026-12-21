//! Geometry and brushes common to CSS boxes, clip masks and hit testing.
use crate::transform::{length, BoxRect};
use std::rc::Rc;
use tiny_skia::*;

#[derive(PartialEq, Clone, Copy, Debug, Default)]
pub(crate) struct Corners(pub [f32; 4]); // clockwise from top left
impl Corners {
    pub fn normalized(self, w: f32, h: f32) -> Self {
        let [a, b, c, d] = self.0;
        let mut scale = 1f32;
        for (extent, sum) in [(w, a + b), (w, c + d), (h, a + d), (h, b + c)] {
            if sum > extent && sum > 0. {
                scale = scale.min(extent.max(0.) / sum);
            }
        }
        Self(self.0.map(|r| r * scale))
    }
    pub fn inset(self, v: f32) -> Self {
        Self(self.0.map(|r| (r - v).max(0.)))
    }
    pub fn scale(self, scale: f32) -> Self {
        Self(self.0.map(|r| r * scale))
    }
    pub fn rounded(self) -> bool {
        self.0.iter().any(|r| *r > 0.)
    }
    pub fn contains(self, [l, t, w, h]: BoxRect, x: f32, y: f32) -> bool {
        let (x, y) = (x - l, y - t);
        if x < 0. || y < 0. || x >= w || y >= h {
            return false;
        }
        for ((dx, dy), r) in [(x, y), (w - x, y), (w - x, h - y), (x, h - y)]
            .into_iter()
            .zip(self.0)
        {
            if r > 0. && dx < r && dy < r && (dx - r).powi(2) + (dy - r).powi(2) > r * r {
                return false;
            }
        }
        true
    }
    pub fn path(self, [x, y, w, h]: BoxRect) -> Option<Path> {
        let rect = Rect::from_xywh(x, y, w, h)?;
        if !self.rounded() {
            return Some(PathBuilder::from_rect(rect));
        }
        let [tl, tr, br, bl] = self.normalized(w, h).0;
        let (r, d) = (x + w, y + h);
        const K: f32 = 0.44771525;
        let mut p = PathBuilder::new();
        p.move_to(x + tl, y);
        p.line_to(r - tr, y);
        p.cubic_to(r - K * tr, y, r, y + K * tr, r, y + tr);
        p.line_to(r, d - br);
        p.cubic_to(r, d - K * br, r - K * br, d, r - br, d);
        p.line_to(x + bl, d);
        p.cubic_to(x + K * bl, d, x, d - K * bl, x, d - bl);
        p.line_to(x, y + tl);
        p.cubic_to(x, y + K * tl, x + K * tl, y, x + tl, y);
        p.close();
        p.finish()
    }
}
pub type Clips = Option<Rc<Clip>>;
#[derive(PartialEq, Debug)]
pub struct Clip {
    pub rect: BoxRect,
    pub corners: Corners,
    pub matrix: Transform,
    pub parent: Clips,
}
impl Clip {
    pub fn chain(parent: &Clips, rect: BoxRect, corners: Corners, matrix: Transform) -> Clips {
        if !corners.rounded() && (matrix.is_identity() || matrix.is_translate()) {
            return parent.clone();
        }
        Some(Rc::new(Self {
            rect,
            corners,
            matrix,
            parent: parent.clone(),
        }))
    }
    pub fn contains(&self, x: f32, y: f32) -> bool {
        let mut clip = Some(self);
        while let Some(c) = clip {
            let Some(inverse) = c.matrix.invert() else {
                return false;
            };
            let mut point = Point::from_xy(x, y);
            inverse.map_point(&mut point);
            if !c.corners.contains(c.rect, point.x, point.y) {
                return false;
            }
            clip = c.parent.as_deref();
        }
        true
    }
    pub fn apply(&self, mask: &mut Mask, scale: f32, left: f32, top: f32) {
        let mut clip = Some(self);
        while let Some(c) = clip {
            if let Some(path) = c.corners.path(c.rect) {
                let tx = c
                    .matrix
                    .post_scale(scale, scale)
                    .post_translate(-left, -top);
                mask.intersect_path(&path, FillRule::Winding, true, tx);
            } else {
                mask.data_mut().fill(0);
            }
            clip = c.parent.as_deref();
        }
    }
}

// CSS commas and whitespace only separate items outside function arguments.
pub fn split(src: &str, whitespace: bool) -> impl Iterator<Item = &str> {
    let mut depth = 0;
    src.split(move |c: char| {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        depth == 0
            && if whitespace {
                c.is_ascii_whitespace()
            } else {
                c == ','
            }
    })
    .map(str::trim)
    .filter(|s| !s.is_empty())
}
fn stops<'a>(
    items: impl Iterator<Item = &'a str>,
    distance: f32,
    opacity: f32,
) -> Option<Vec<GradientStop>> {
    let mut colors = Vec::new();
    let mut offsets = Vec::new();
    for part in items.take(256) {
        let mut words = split(part, true);
        let [r, g, b, a] = words
            .next()?
            .parse::<csscolorparser::Color>()
            .ok()?
            .to_rgba8();
        let color = Color::from_rgba8(r, g, b, (a as f32 * opacity).round() as u8);
        let mut positions = words.take(2).peekable();
        if positions.peek().is_none() {
            colors.push(color);
            offsets.push(None);
        }
        for v in positions {
            colors.push(color);
            offsets.push(Some(length(v, distance)? / distance.max(0.00001)));
        }
    }
    if offsets.len() < 2 {
        return None;
    }
    offsets[0].get_or_insert(0.);
    offsets.last_mut()?.get_or_insert(1.);
    let mut prev = 0;
    for i in 1..offsets.len() {
        if let Some(t) = offsets[i] {
            let a = offsets[prev]?;
            let b = t.max(a);
            for j in prev + 1..=i {
                offsets[j] = Some(a + (b - a) * ((j - prev) as f32 / (i - prev) as f32));
            }
            prev = i;
        }
    }
    Some(
        colors
            .into_iter()
            .zip(offsets)
            .map(|(c, t)| GradientStop::new(t.unwrap_or(0.).clamp(0., 1.), c))
            .collect(),
    )
}
fn degrees(s: &str) -> Option<f32> {
    let (value, factor) = if let Some(v) = s.strip_suffix("deg") {
        (v, 1.)
    } else if let Some(v) = s.strip_suffix("turn") {
        (v, 360.)
    } else if let Some(v) = s.strip_suffix("rad") {
        (v, 180. / std::f32::consts::PI)
    } else {
        return None;
    };
    Some(value.parse::<f32>().ok()? * factor)
}
pub fn gradient(src: &str, [x, y, w, h]: BoxRect, opacity: f32) -> Option<Shader<'static>> {
    let (kind, args) = src.split_once('(')?;
    let mut parts = split(args.strip_suffix(')')?, false).peekable();
    let head = *parts.peek()?;
    let (cx, cy) = (x + w * 0.5, y + h * 0.5);
    match kind {
        "linear-gradient" => {
            let (dx, dy) = if let Some(angle) = degrees(head) {
                parts.next();
                (angle.to_radians().sin(), -angle.to_radians().cos())
            } else if let Some(direction) = head.strip_prefix("to ") {
                parts.next();
                let mut dx = 0f32;
                let mut dy = 0f32;
                for word in direction.split_whitespace() {
                    match word {
                        "left" => dx = -h,
                        "right" => dx = h,
                        "top" => dy = -w,
                        "bottom" => dy = w,
                        _ => return None,
                    }
                }
                let len = dx.hypot(dy);
                (dx / len, dy / len)
            } else {
                (0., 1.)
            };
            let distance = w * dx.abs() + h * dy.abs();
            let (u, v) = (dx * distance * 0.5, dy * distance * 0.5);
            LinearGradient::new(
                Point::from_xy(cx - u, cy - v),
                Point::from_xy(cx + u, cy + v),
                stops(parts, distance, opacity)?,
                SpreadMode::Pad,
                Transform::identity(),
            )
        }
        "radial-gradient" => {
            let mut px = w / 2.;
            let mut py = h / 2.;
            let mut circle = false;
            let mut radius = None;
            let mut nearest = false;
            let mut side = false;
            if head.starts_with("circle")
                || head.starts_with("ellipse")
                || head.starts_with("at ")
                || head.starts_with("closest-")
                || head.starts_with("farthest-")
            {
                parts.next();
                let mut tokens = split(head, true);
                while let Some(t) = tokens.next() {
                    match t {
                        "circle" => circle = true,
                        "ellipse" => {}
                        "closest-side" => {
                            nearest = true;
                            side = true;
                        }
                        "closest-corner" => nearest = true,
                        "farthest-side" => side = true,
                        "farthest-corner" => {}
                        "at" => {
                            let coord = |s: &str, max: f32| match s {
                                "left" | "top" => Some(0.),
                                "center" => Some(max / 2.),
                                "bottom" | "right" => Some(max),
                                _ => length(s, max),
                            };
                            px = coord(tokens.next()?, w)?;
                            py = coord(tokens.next().unwrap_or("center"), h)?;
                            break;
                        }
                        s => radius = Some(length(s, w)?),
                    }
                }
            }
            let extremum = if nearest { f32::min } else { f32::max };
            let a = extremum(px.abs(), (w - px).abs());
            let b = extremum(py.abs(), (h - py).abs());
            let r = radius.unwrap_or_else(|| {
                if circle {
                    if side {
                        extremum(a, b)
                    } else {
                        a.hypot(b)
                    }
                } else if side {
                    a
                } else {
                    a * std::f32::consts::SQRT_2
                }
            });
            let sy = if circle || radius.is_some() {
                1.
            } else {
                b / a.max(0.00001)
            };
            RadialGradient::new(
                Point::zero(),
                0.,
                Point::zero(),
                r,
                stops(parts, r, opacity)?,
                SpreadMode::Pad,
                Transform::from_row(1., 0., 0., sy, x + px, y + py),
            )
        }
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn valid_nested_stops() {
        let rect = [0., 0., 256., 128.];
        assert!(gradient(
            "linear-gradient(135deg, rgba(120, 30, 70, 0.3) 10%, blue, teal 90%)",
            rect,
            1.
        )
        .is_some());
        assert!(gradient(
            "radial-gradient(circle at 30% 50%, white 10px, black)",
            rect,
            1.
        )
        .is_some());
        assert!(gradient("linear-gradient(white)", rect, 1.).is_none());
    }
    #[test]
    fn corners_shrink_and_mask() {
        let c = Corners([20., 40., 0., 0.]).normalized(30., 40.);
        assert_eq!(c.0, [10., 20., 0., 0.]);
        assert!(!c.contains([0., 0., 30., 40.], 1., 1.));
        assert!(c.contains([0., 0., 30., 40.], 8., 8.));
    }
}
