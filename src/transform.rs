//! Geometry shared by the display list, DOM measurements and pointer tests.
//! CSS transform functions multiply in source order. Layout coordinates are
//! logical pixels. The physical pixel scale is applied only by the renderer.
use tiny_skia::{Point, Transform};

pub type BoxRect = [f32; 4];

pub fn bounds(tx: Transform, rect: BoxRect) -> BoxRect {
    let [x, y, w, h] = rect;
    if tx.is_identity() || tx.is_translate() {
        return [x + tx.tx, y + tx.ty, w, h];
    }
    let mut points = [
        Point::from_xy(x, y),
        Point::from_xy(x + w, y),
        Point::from_xy(x, y + h),
        Point::from_xy(x + w, y + h),
    ];
    tx.map_points(&mut points);
    tiny_skia::Rect::from_points(&points)
        .map(|r| [r.x(), r.y(), r.width(), r.height()])
        .unwrap_or_default()
}
fn number(value: &str) -> Option<f32> {
    value.parse::<f32>().ok().filter(|v| v.is_finite())
}
pub fn length(value: &str, reference: f32) -> Option<f32> {
    if let Some(v) = value.strip_suffix('%') {
        return Some(number(v)? * reference / 100.);
    }
    number(value.strip_suffix("px").unwrap_or(value))
}
fn angle(v: &str) -> Option<f32> {
    for (unit, factor) in [
        ("deg", 1.),
        ("grad", 0.9),
        ("rad", 180. / std::f32::consts::PI),
        ("turn", 360.),
    ] {
        if let Some(n) = v.strip_suffix(unit) {
            return Some(number(n)? * factor);
        }
    }
    number(v)
}
fn parse(mut src: &str, w: f32, h: f32) -> Option<Transform> {
    let mut matrix = Transform::identity();
    while !src.trim_start().is_empty() {
        let (name, rest) = src.trim_start().split_once('(')?;
        let (values, rest) = rest.split_once(')')?;
        src = rest;
        let mut values = values
            .split(|c: char| c == ',' || c.is_ascii_whitespace())
            .filter(|s| !s.is_empty());
        let a = values.next()?;
        let b = values.next();
        let op = match name {
            "translate" | "translate3d" => {
                if name == "translate3d" && length(values.next()?, 0.)? != 0. {
                    return None;
                }
                Transform::from_translate(length(a, w)?, length(b.unwrap_or("0"), h)?)
            }
            "translateX" => Transform::from_translate(length(a, w)?, 0.),
            "translateY" => Transform::from_translate(0., length(a, h)?),
            "rotate" | "rotateZ" => Transform::from_rotate(angle(a)?),
            "scale" | "scale3d" => {
                if name == "scale3d" && number(values.next()?)? != 1. {
                    return None;
                }
                Transform::from_scale(length(a, 1.)?, length(b.unwrap_or(a), 1.)?)
            }
            "scaleX" => Transform::from_scale(length(a, 1.)?, 1.),
            "scaleY" => Transform::from_scale(1., length(a, 1.)?),
            "skew" | "skewX" | "skewY" => {
                let tan = |s| angle(s).map(|v| v.to_radians().tan());
                let (sx, sy) = if name == "skewY" {
                    (0., tan(a)?)
                } else {
                    (tan(a)?, tan(b.unwrap_or("0"))?)
                };
                Transform::from_row(1., sy, sx, 1., 0., 0.)
            }
            "matrix" => Transform::from_row(
                number(a)?,
                number(b?)?,
                number(values.next()?)?,
                number(values.next()?)?,
                number(values.next()?)?,
                number(values.next()?)?,
            ),
            _ => return None,
        };
        if values.next().is_some() {
            return None;
        }
        matrix = matrix.pre_concat(op);
    }
    matrix.is_finite().then_some(matrix)
}

pub fn matrix(src: &str, w: f32, h: f32) -> Transform {
    parse(src, w, h).unwrap_or_default()
}

pub fn compose(parent: Transform, rect: BoxRect, source: &str, origin: &str) -> Transform {
    if source.is_empty() || source == "none" {
        return parent;
    }
    let [x, y, w, h] = rect;
    let local = matrix(source, w, h);
    if local.is_identity() || local.is_translate() {
        return parent.pre_concat(local);
    }
    let mut origin = origin.split_whitespace();
    let mut a = origin.next().unwrap_or("center");
    let mut b = origin.next().unwrap_or("center");
    if matches!(a, "top" | "bottom") || matches!(b, "left" | "right") {
        std::mem::swap(&mut a, &mut b);
    }
    let pivot = |s: &str, dim: f32| match s {
        "left" | "top" => 0.,
        "right" | "bottom" => dim,
        _ => length(s, dim).unwrap_or(dim * 0.5),
    };
    let (ox, oy) = (x + pivot(a, w), y + pivot(b, h));
    parent
        .pre_translate(ox, oy)
        .pre_concat(local)
        .pre_translate(-ox, -oy)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transforms_preserve_css_order() {
        let rect = [0., 0., 80., 40.];
        let map = |s| bounds(compose(Transform::identity(), rect, s, "top left"), rect);
        assert_eq!(map("scale(2) translateX(10px)"), [20., 0., 160., 80.]);
        assert_eq!(map("translate(12.5%, 50%) scale(2)"), [10., 20., 160., 80.]);
        assert_eq!(map("matrix(-1,0,0,1,100,0)"), [20., 0., 80., 40.]);
        assert!((map("skewX(45deg)")[2] - 120.).abs() < 0.001);
        assert_eq!(map("scale(NaN)"), rect);
        assert_eq!(map("scale(2) invalid(123)"), rect);
        let r = bounds(
            compose(Transform::identity(), rect, "rotate(.25turn)", "top"),
            rect,
        );
        for (a, b) in r.into_iter().zip([0., -40., 40., 80.]) {
            assert!((a - b).abs() < 0.001, "{r:?}");
        }
    }
}
