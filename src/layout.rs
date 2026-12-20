use cosmic_text::{Attrs, Buffer, FontSystem, Metrics, Shaping, Wrap};
use std::collections::HashMap;
pub type Props = HashMap<String, String>;
use taffy::prelude::*;

pub fn shape(fonts: &mut FontSystem, text: &str, size: f32, width: Option<f32>) -> Buffer {
    let mut b = Buffer::new(fonts, Metrics::relative(size, 1.5));
    b.set_size(fonts, width, None);
    b.set_wrap(fonts, Wrap::WordOrGlyph);
    b.set_text(
        fonts,
        text,
        Attrs::new().family(cosmic_text::Family::Name("Noto Sans")),
        Shaping::Advanced,
    );
    b
}
fn number(v: &str) -> Option<f32> {
    v.trim_end_matches("px")
        .parse::<f32>()
        .ok()
        .filter(|v| v.is_finite())
}
fn dim(v: &str) -> Dimension {
    if let Some(p) = v.strip_suffix('%').and_then(number) {
        percent(p / 100.)
    } else {
        number(v).map(length).unwrap_or(auto())
    }
}
fn inset(v: &str) -> LengthPercentageAuto {
    match dim(v) {
        Dimension::Length(n) => length(n),
        Dimension::Percent(n) => percent(n),
        _ => auto(),
    }
}
fn style(props: &Props) -> Style {
    let get = |k: &str| props.get(k).map(String::as_str).unwrap_or("");
    let row = get("flexDirection") == "row"
        || (get("display") == "flex" && get("flexDirection").is_empty());
    let expand = get("rowChild") == "1" && get("width").is_empty() && get("flexGrow").is_empty();
    let px = |k: &str| number(get(k)).unwrap_or(0.);
    let mut out = Style {
        position: if get("position") == "absolute" {
            Position::Absolute
        } else {
            Position::Relative
        },
        inset: Rect {
            left: inset(get("left")),
            right: inset(get("right")),
            top: inset(get("top")),
            bottom: inset(get("bottom")),
        },
        border: length(px("borderWidth").max(0.)),

        size: Size {
            width: dim(get("width")),
            height: dim(get("height")),
        },
        min_size: Size {
            width: dim(get("minWidth")),
            height: dim(get("minHeight")),
        },
        max_size: Size {
            width: dim(get("maxWidth")),
            height: dim(get("maxHeight")),
        },
        flex_direction: if row {
            FlexDirection::Row
        } else {
            FlexDirection::Column
        },
        flex_wrap: if get("flexWrap") == "wrap" {
            FlexWrap::Wrap
        } else {
            FlexWrap::NoWrap
        },
        flex_grow: number(get("flexGrow")).unwrap_or(if expand { 1. } else { 0. }),
        flex_basis: if expand {
            length(0_f32)
        } else {
            dim(get("flexBasis"))
        },
        flex_shrink: number(get("flexShrink")).unwrap_or(1.),
        padding: Rect {
            left: length(px("paddingLeft")),
            right: length(px("paddingRight")),
            top: length(px("paddingTop")),
            bottom: length(px("paddingBottom")),
        },
        margin: Rect {
            left: length(px("marginLeft")),
            right: length(px("marginRight")),
            top: length(px("marginTop")),
            bottom: length(px("marginBottom")),
        },
        gap: length(number(get("gap")).unwrap_or(0.)),
        align_items: match get("alignItems") {
            "center" => Some(AlignItems::Center),
            "flex-start" => Some(AlignItems::FlexStart),
            "flex-end" => Some(AlignItems::FlexEnd),
            _ => None,
        },
        justify_content: match get("justifyContent") {
            "center" => Some(JustifyContent::Center),
            "space-between" => Some(JustifyContent::SpaceBetween),
            "space-around" => Some(JustifyContent::SpaceAround),
            "flex-end" => Some(JustifyContent::FlexEnd),
            _ => None,
        },
        ..Default::default()
    };
    out.gap.width = length(number(get("columnGap")).unwrap_or(px("gap")));
    out.gap.height = length(number(get("rowGap")).unwrap_or(px("gap")));
    if get("display") == "grid" {
        out.display = Display::Grid;
        out.grid_template_columns = tracks(get("gridTemplateColumns"));
        out.grid_template_rows = tracks(get("gridTemplateRows"));
    }
    out.grid_column = placement(get("gridColumn"));
    out.grid_row = placement(get("gridRow"));
    out.align_self = alignment(get("alignSelf"));
    out.justify_items = alignment(get("justifyItems"));
    out.justify_self = alignment(get("justifySelf"));
    if let Some((a, b)) = get("aspectRatio").split_once('/') {
        if let (Some(a), Some(b)) = (number(a.trim()), number(b.trim())) {
            if a > 0. && b > 0. {
                out.aspect_ratio = Some(a / b)
            }
        }
    }
    if get("flexDirection") == "row-reverse" {
        out.flex_direction = FlexDirection::RowReverse
    }
    if get("flexDirection") == "column-reverse" {
        out.flex_direction = FlexDirection::ColumnReverse
    }
    if get("justifyContent") == "space-evenly" {
        out.justify_content = Some(JustifyContent::SpaceEvenly)
    }
    if get("boxSizing") == "content-box" {
        out.box_sizing = BoxSizing::ContentBox
    }
    out
}
type Tree = TaffyTree<(String, f32)>;

pub struct Engine {
    pub editors: HashMap<u32, ([f32; 4], crate::editor::View)>,
    pub semantics: Vec<Semantic>,
    tree: Tree,
    ids: HashMap<u32, NodeId>,
    nodes: HashMap<u32, (Props, String, Vec<u32>)>,
}
impl Engine {
    pub fn update(&mut self, key: u32, p: Props, text: String, children: Vec<u32>) {
        self.editors.remove(&key);
        let st = style(&p);
        let tree = &mut self.tree;
        let id = *self
            .ids
            .entry(key)
            .or_insert_with(|| tree.new_leaf(st.clone()).unwrap());
        let old = self.nodes.get(&key);
        if tree.style(id).unwrap() != &st {
            tree.set_style(id, st).unwrap()
        }
        if !text.is_empty()
            && old
                .is_none_or(|(prev, t, _)| t != &text || prev.get("fontSize") != p.get("fontSize"))
        {
            tree.set_node_context(
                id,
                Some((text.clone(), number(&p["fontSize"]).unwrap_or(16.))),
            )
            .unwrap()
        }
        if old.is_none_or(|(_, _, c)| c != &children) {
            let ids: Vec<_> = children.iter().map(|k| self.ids[k]).collect();
            tree.set_children(id, &ids).unwrap()
        }
        self.nodes.insert(key, (p, text, children));
    }
    pub fn commit(
        &mut self,
        fonts: &mut FontSystem,
        key: u32,
        width: f32,
        stale: Vec<u32>,
    ) -> (Vec<crate::Op>, Vec<f64>) {
        let tree = &mut self.tree;
        for k in stale {
            if let Some(id) = self.ids.remove(&k) {
                tree.remove(id).unwrap();
                self.nodes.remove(&k);
                self.editors.remove(&k);
            }
        }
        let root = self.ids[&key];
        let mut st = tree.style(root).unwrap().clone();
        if st.size.width != length(width) {
            st.size.width = length(width);
            tree.set_style(root, st).unwrap()
        }
        tree.compute_layout_with_measure(
            root,
            Size {
                width: AvailableSpace::Definite(width),
                height: AvailableSpace::MaxContent,
            },
            |known, available, _, context, _| {
                let Some((text, size)) = context else {
                    return Size::ZERO;
                };
                let w = known.width.or(match available.width {
                    AvailableSpace::Definite(w) => Some(w),
                    AvailableSpace::MinContent => Some(1.),
                    _ => None,
                });
                let b = shape(fonts, text, *size, w);
                let mut measured = Size::<f32>::ZERO;
                for run in b.layout_runs() {
                    measured.width = measured.width.max(run.line_w.ceil());
                    measured.height += run.line_height
                }
                Size {
                    width: known.width.unwrap_or(measured.width),
                    height: known.height.unwrap_or(measured.height.ceil()),
                }
            },
        )
        .unwrap();

        let mut ops = Vec::new();
        let mut hits = Vec::new();

        self.semantics.clear();

        let mut thumbs = vec![];
        let mut stack = vec![(key, 0., 0., None, 1f32)];
        while let Some((id, x, y, clip, opacity)) = stack.pop() {
            let (p, text, children) = &self.nodes[&id];
            let get = |k: &str| p.get(k).map(String::as_str).unwrap_or("");
            let px = |k: &str| number(get(k)).unwrap_or(0.);
            let l = tree.layout(self.ids[&id]).unwrap();
            let (x, y, w, h) = (
                x + l.location.x + px("shiftX"),
                y + l.location.y + px("shiftY"),
                l.size.width,
                l.size.height,
            );
            let rect = [x, y, w, h];
            let opacity = opacity * number(get("opacity")).unwrap_or(1.).clamp(0., 1.);
            let view = [x, y, w, number(get("viewport")).unwrap_or(h)];
            let visible = intersect(view, clip);
            if p.contains_key("role") {
                self.semantics.push(Semantic {
                    id,
                    rect: visible,
                    kind: get("role").into(),
                    label: get("label").into(),
                    value: get("field").into(),
                    focused: p.contains_key("focused"),
                    disabled: p.contains_key("disabled"),
                });
            }
            let mut offset = 0.;
            let mut child_clip = clip;
            if p.contains_key("offset")
                || get("overflow") == "hidden"
                || get("overflowY") == "hidden"
            {
                child_clip = Some(visible)
            }
            let mut hit = |max: f32, offset: f32| {
                hits.extend([
                    id as f64,
                    visible[0] as f64,
                    visible[1] as f64,
                    visible[2] as f64,
                    visible[3] as f64,
                    max as f64,
                    offset as f64,
                    y as f64,
                    h as f64,
                ])
            };
            if p.contains_key("offset") {
                let bottom = children
                    .iter()
                    .map(|k| {
                        let c = tree.layout(self.ids[k]).unwrap();
                        c.location.y + c.size.height
                    })
                    .fold(0f32, f32::max);
                let max = (bottom + px("paddingBottom") - view[3]).max(0.);
                offset = px("offset").clamp(0., max);
                if max > 0. && view[3] > 12. {
                    let th = (view[3] * view[3] / (max + view[3])).max(12.);
                    thumbs.push(crate::Op {
                        id: id as u64 * 32 + 31,
                        rect: [x + w - 4., y + offset / max * (view[3] - th), 3., th],
                        fill: "#53665d88".into(),
                        opacity,
                        metric: 1.5,
                        clip: child_clip,
                        text: String::new(),
                        align: None,
                    })
                }
                hit(max, offset)
            }
            if p.contains_key("button") {
                hit(-1., 0.)
            }
            let mut push = |part: u64,
                            rect: [f32; 4],
                            fill: &str,
                            text: &str,
                            metric: f32,
                            clip: Option<[f32; 4]>| {
                if !fill.is_empty() {
                    ops.push(crate::Op {
                        id: id as u64 * 32 + part,
                        align: match get("textAlign") {
                            "center" => Some(cosmic_text::Align::Center),
                            "right" => Some(cosmic_text::Align::Right),
                            _ => None,
                        },
                        rect,
                        fill: fill.into(),
                        text: text.into(),
                        metric,
                        clip,
                        opacity,
                    })
                }
            };
            let r = px("borderRadius");
            let border = px("borderWidth").max(0.);
            // Approximate one outer shadow with concentric translucent contours.
            let shadow: Vec<_> = get("boxShadow").split_whitespace().collect();
            if shadow.len() >= 4 {
                if let (Some(dx), Some(dy), Some(blur), Ok(color)) = (
                    number(shadow[0]),
                    number(shadow[1]),
                    number(shadow[2]),
                    shadow[3..].join(" ").parse::<csscolorparser::Color>(),
                ) {
                    let [red, green, blue, alpha] = color.to_rgba8();
                    let count = if blur <= 0. { 1 } else { 12 };
                    let a = ((1. - (1. - alpha as f32 / 255.).powf(1. / count as f32)) * 255.)
                        .round() as u8;
                    let tint = format!("#{red:02x}{green:02x}{blue:02x}{a:02x}");
                    for i in 0..count {
                        let spread = blur.clamp(0., 96.) * ((i as f32 + 0.5) / count as f32 - 0.5);
                        push(
                            8 + i,
                            [
                                x + dx - spread,
                                y + dy - spread,
                                w + spread * 2.,
                                h + spread * 2.,
                            ],
                            &tint,
                            "",
                            (r + spread).max(0.),
                            clip,
                        )
                    }
                }
            }
            if border > 0. {
                push(0, rect, get("borderColor"), "", r, clip)
            }
            if text.is_empty() {
                push(
                    1,
                    [x + border, y + border, w - 2. * border, h - 2. * border],
                    get("backgroundColor"),
                    "",
                    (r - border).max(0.),
                    clip,
                )
            } else {
                push(1, rect, get("color"), text, px("fontSize"), clip)
            }
            if p.contains_key("image") {
                let (iw, ih) = (px("intrinsicWidth"), px("intrinsicHeight"));
                let (mut bw, mut bh) = (w, h);
                if iw > 0. && ih > 0. && matches!(get("objectFit"), "cover" | "contain") {
                    let ratio = if get("objectFit") == "cover" {
                        (w / iw).max(h / ih)
                    } else {
                        (w / iw).min(h / ih)
                    };
                    bw = ratio * iw;
                    bh = ratio * ih;
                }
                push(
                    2,
                    [x + (w - bw) / 2., y + (h - bh) / 2., bw, bh],
                    get("image"),
                    "",
                    0.,
                    Some(visible),
                )
            }
            if p.contains_key("field") {
                let size = px("fontSize");
                let multi = get("multi") == "1";
                let pad = px("paddingLeft").max(8.);
                let py = if multi { px("paddingTop").max(6.) } else { 0. };
                let area = [
                    x + pad,
                    y + py,
                    (w - pad * 2.).max(1.),
                    (h - 2. * py).max(1.),
                ];
                let field = Some(intersect(area, clip));
                let value = get("field");
                let caret = px("caret") as usize;
                if !self.editors.get(&id).is_some_and(|(a, _)| *a == area) {
                    let view = crate::editor::measure(
                        fonts,
                        crate::editor::Field {
                            value,
                            hint: get("hint"),
                            size,
                            caret,
                            anchor: px("anchor") as usize,
                            multi,
                            focused: p.contains_key("focused"),
                            area,
                            offset: px("editorOffset"),
                            reveal: p.contains_key("follow"),
                        },
                    );
                    self.editors.insert(id, (area, view));
                }
                let view = &self.editors[&id].1;
                for &r in &view.selection {
                    push(6, r, "#a9d4ff", "", 0., field)
                }
                push(
                    3,
                    view.content,
                    if value.is_empty() {
                        "#69777b"
                    } else {
                        get("color")
                    },
                    if value.is_empty() { get("hint") } else { value },
                    size,
                    field,
                );
                if p.contains_key("focused") && caret == px("anchor") as usize {
                    push(4, view.caret, get("color"), "", 0., field)
                }
                if multi {
                    hit(view.max, view.offset);
                    if view.max > 0. && h > 12. {
                        let th = (h * h / (view.max + h)).max(12.);
                        push(
                            7,
                            [x + w - 5., y + view.offset / view.max * (h - th), 4., th],
                            "#52685c99",
                            "",
                            2.,
                            clip,
                        )
                    }
                }
            }
            if p.contains_key("focused") && !p.contains_key("field") {
                push(5, [x, y, w, 3.], "#fb923c", "", 0., clip)
            }
            let mut children = children.clone();
            children.sort_by_key(|id| {
                self.nodes[id]
                    .0
                    .get("zIndex")
                    .and_then(|s| s.parse::<i32>().ok())
                    .unwrap_or(0)
            });
            for child in children.iter().rev() {
                stack.push((*child, x, y - offset, child_clip, opacity))
            }
        }
        ops.extend(thumbs);
        (ops, hits)
    }
}
impl Default for Engine {
    fn default() -> Self {
        Self {
            semantics: vec![],
            editors: HashMap::new(),
            tree: Tree::new(),
            ids: HashMap::new(),
            nodes: HashMap::new(),
        }
    }
}
#[test]
fn grid_tracks_and_wrapping() {
    let mut db = cosmic_text::fontdb::Database::new();
    db.load_font_data(include_bytes!("../NotoSans-Regular.ttf").to_vec());
    let mut fonts = FontSystem::new_with_locale_and_db("en-US".into(), db);
    let mut e = Engine::default();
    let props = |pairs: &[(&str, &str)]| {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect::<Props>()
    };
    let text = props(&[("fontSize", "16"), ("color", "black")]);
    e.update(
        1,
        text.clone(),
        "One two three four five six seven eight nine".into(),
        vec![],
    );
    for key in [2, 3] {
        e.update(
            key,
            props(&[("backgroundColor", "red"), ("height", "20")]),
            String::new(),
            vec![],
        )
    }
    e.update(
        0,
        props(&[
            ("display", "grid"),
            ("gridTemplateColumns", "80px 1fr"),
            ("gap", "10"),
        ]),
        String::new(),
        vec![1, 2, 3],
    );
    let (ops, _) = e.commit(&mut fonts, 0, 300., vec![]);
    assert_eq!(ops[0].rect[2], 80.);
    assert_eq!(ops[1].rect[0], 90.);
    assert_eq!(ops[1].rect[2], 210.);
    assert!(ops[0].rect[3] > 24.);
    assert_eq!(ops[2].rect[1], ops[0].rect[3] + 10.);
    let id = e.ids[&1];
    e.update(1, text, "A".into(), vec![]);
    let (ops, _) = e.commit(&mut fonts, 0, 300., vec![]);
    assert_eq!(id, e.ids[&1]);
    assert_eq!(ops[2].rect[1], 34.);
}

#[derive(Clone, Debug, PartialEq)]
pub struct Semantic {
    pub id: u32,
    pub kind: String,
    pub label: String,
    pub value: String,
    pub rect: [f32; 4],
    pub focused: bool,
    pub disabled: bool,
}
fn intersect(a: [f32; 4], clip: Option<[f32; 4]>) -> [f32; 4] {
    let Some(b) = clip else { return a };
    let x = a[0].max(b[0]);
    let y = a[1].max(b[1]);
    [
        x,
        y,
        ((a[0] + a[2]).min(b[0] + b[2]) - x).max(0.),
        ((a[1] + a[3]).min(b[1] + b[3]) - y).max(0.),
    ]
}

fn alignment(s: &str) -> Option<AlignItems> {
    match s {
        "center" => Some(AlignItems::Center),
        "start" | "flex-start" => Some(AlignItems::Start),
        "end" | "flex-end" => Some(AlignItems::End),
        "stretch" => Some(AlignItems::Stretch),
        _ => None,
    }
}
fn placement(s: &str) -> Line<GridPlacement> {
    fn parse(s: &str) -> GridPlacement {
        if let Some(n) = s
            .trim()
            .strip_prefix("span ")
            .and_then(|v| v.parse::<u16>().ok())
            .filter(|n| *n > 0 && *n <= 256)
        {
            span(n)
        } else if let Some(n) = s
            .trim()
            .parse::<i16>()
            .ok()
            .filter(|n| *n != 0 && n.unsigned_abs() <= 256)
        {
            line(n)
        } else {
            auto()
        }
    }
    let (start, end) = s.split_once('/').unwrap_or((s, ""));
    Line {
        start: parse(start),
        end: parse(end),
    }
}
fn tracks(s: &str) -> Vec<TrackSizingFunction> {
    s.split_whitespace()
        .take(256)
        .map(|t| {
            if let Some((a, b)) = t
                .strip_prefix("minmax(")
                .and_then(|t| t.strip_suffix(')'))
                .and_then(|s| s.split_once(','))
            {
                let min = number(a).map(length).unwrap_or(auto());
                let max = if let Some(k) = b.strip_suffix("fr").and_then(number) {
                    fr(k)
                } else {
                    number(b).map(length).unwrap_or(auto())
                };
                minmax(min, max)
            } else if let Some(v) = t.strip_suffix("fr").and_then(number) {
                flex(v)
            } else if let Some(v) = t.strip_suffix('%').and_then(number) {
                percent(v / 100.)
            } else {
                number(t).map(length).unwrap_or(auto())
            }
        })
        .collect()
}
