use crate::paint::{Clip, Clips, Corners};
use cosmic_text::{Attrs, Buffer, FontSystem, Metrics, Shaping, Wrap};
use std::collections::HashMap;
use std::rc::Rc;
pub type Props = HashMap<String, String>;
use taffy::prelude::*;

#[derive(Clone, Copy, Debug, PartialEq, Default)]
struct Face {
    bold: bool,
    italic: bool,
}
impl Face {
    fn new(weight: &str, style: &str) -> Self {
        Self {
            bold: matches!(weight, "bold" | "bolder") || number(weight).is_some_and(|v| v >= 600.),
            italic: matches!(style, "italic" | "oblique"),
        }
    }
    fn attrs(self) -> Attrs<'static> {
        Attrs::new()
            .family(cosmic_text::Family::Name("Noto Sans"))
            .weight(if self.bold {
                cosmic_text::Weight::BOLD
            } else {
                cosmic_text::Weight::NORMAL
            })
            .style(if self.italic {
                cosmic_text::Style::Italic
            } else {
                cosmic_text::Style::Normal
            })
    }
}
#[derive(Clone, PartialEq, Debug, Default)]
pub struct Typography {
    line: Option<f32>,
    absolute_line: bool,
    nowrap: bool,
    face: Face,
    pub decoration: String,
    pub spacing: f32,
    break_all: bool,
    ellipsis: bool,
    runs: Vec<(String, f32, cosmic_text::Color, Face)>,
}
impl Typography {
    pub fn canvas(font: &str) -> Self {
        let mut fmt = Self::default();
        for token in font.split_whitespace() {
            let face = Face::new(token, token);
            fmt.face.bold |= face.bold;
            fmt.face.italic |= face.italic;
        }
        fmt
    }
    fn from_props(p: &Props, size: f32) -> Self {
        let prop = |k: &str| p.get(k).map(String::as_str).unwrap_or("");
        let mut runs = Vec::new();
        while let Some(text) = p.get(&format!("run{}", runs.len())) {
            let i = runs.len();
            let ratio = p
                .get(&format!("size{i}"))
                .and_then(|v| number(v))
                .unwrap_or(size)
                / size;
            let [r, g, b, a] = p
                .get(&format!("ink{i}"))
                .and_then(|v| v.parse::<csscolorparser::Color>().ok())
                .map(|c| c.to_rgba8())
                .unwrap_or([0, 0, 0, 255]);
            runs.push((
                text.clone(),
                ratio,
                cosmic_text::Color::rgba(r, g, b, a),
                Face::new(prop(&format!("weight{i}")), prop(&format!("slant{i}"))),
            ));
        }
        let line = p
            .get("lineHeight")
            .and_then(|s| {
                if let Some(v) = s.strip_suffix("px") {
                    number(v).map(|v| v / size)
                } else if let Some(v) = s.strip_suffix('%') {
                    number(v).map(|v| v / 100.)
                } else {
                    number(s)
                }
            })
            .map(|v| v.clamp(0.1, 16.));
        Self {
            line,
            face: Face::new(prop("fontWeight"), prop("fontStyle")),
            decoration: prop("textDecoration").to_owned(),
            spacing: number(prop("letterSpacing")).unwrap_or(0.) / size,
            break_all: prop("wordBreak") == "break-all",
            ellipsis: prop("textOverflow") == "ellipsis",
            absolute_line: p.get("lineHeight").is_some_and(|s| s.ends_with("px")),
            nowrap: matches!(
                p.get("whiteSpace").map(String::as_str),
                Some("nowrap" | "pre")
            ),
            runs,
        }
    }
    pub fn layout(
        &self,
        fonts: &mut FontSystem,
        text: &str,
        size: f32,
        width: Option<f32>,
    ) -> Buffer {
        let metrics = Metrics::relative(size, self.line.unwrap_or(1.5));
        let mut b = Buffer::new(fonts, metrics);
        b.set_size(fonts, width, None);
        b.set_wrap(
            fonts,
            if self.nowrap {
                Wrap::None
            } else if self.break_all {
                Wrap::Glyph
            } else {
                Wrap::WordOrGlyph
            },
        );
        let base = self.face.attrs();
        if self.runs.is_empty() {
            b.set_text(fonts, text, base, Shaping::Advanced);
            if self.nowrap && self.ellipsis {
                if let Some(width) = width {
                    let too_long = |b: &Buffer| {
                        b.layout_runs().next().is_some_and(|run| {
                            run.line_w + run.glyphs.len() as f32 * self.spacing * size > width
                        })
                    };
                    if too_long(&b) {
                        use unicode_segmentation::UnicodeSegmentation;
                        let ends: Vec<_> = text.grapheme_indices(true).map(|(i, _)| i).collect();
                        let (mut lo, mut hi) = (0, ends.len());
                        while lo + 1 < hi {
                            let mid = (lo + hi) / 2;
                            b.set_text(
                                fonts,
                                &format!("{}…", &text[..ends[mid]]),
                                base,
                                Shaping::Advanced,
                            );
                            if too_long(&b) {
                                hi = mid
                            } else {
                                lo = mid
                            }
                        }
                        if !ends.is_empty() {
                            b.set_text(
                                fonts,
                                &format!("{}…", &text[..ends[lo]]),
                                base,
                                Shaping::Advanced,
                            )
                        }
                    }
                }
            }
        } else {
            b.set_rich_text(
                fonts,
                self.runs.iter().map(|(t, ratio, color, face)| {
                    (
                        t.as_str(),
                        face.attrs().color(*color).metrics(if self.absolute_line {
                            Metrics::new(size * ratio, metrics.line_height)
                        } else {
                            Metrics::relative(size * ratio, self.line.unwrap_or(1.5))
                        }),
                    )
                }),
                base,
                Shaping::Advanced,
            );
        }
        b
    }
}
pub fn shape(fonts: &mut FontSystem, text: &str, size: f32, width: Option<f32>) -> Buffer {
    Typography::default().layout(fonts, text, size, width)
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
    let spacing = |key| match dim(get(key)) {
        Dimension::Percent(n) => percent(n),
        _ => length(px(key)),
    };
    let margin = |key| {
        if get(key).is_empty() {
            length(0_f32)
        } else {
            inset(get(key))
        }
    };
    let mut out = Style {
        position: if matches!(get("position"), "absolute" | "fixed") {
            Position::Absolute
        } else {
            Position::Relative
        },
        inset: if get("position") == "sticky" {
            Rect::auto()
        } else {
            Rect {
                left: inset(get("left")),
                right: inset(get("right")),
                top: inset(get("top")),
                bottom: inset(get("bottom")),
            }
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
            left: spacing("paddingLeft"),
            right: spacing("paddingRight"),
            top: spacing("paddingTop"),
            bottom: spacing("paddingBottom"),
        },
        margin: Rect {
            left: margin("marginLeft"),
            right: margin("marginRight"),
            top: margin("marginTop"),
            bottom: margin("marginBottom"),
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
    if get("flexWrap") == "wrap-reverse" {
        out.flex_wrap = FlexWrap::WrapReverse
    }
    out.align_items = alignment(get("alignItems"));
    out.align_content = match get("alignContent") {
        "start" | "flex-start" => Some(AlignContent::FlexStart),
        "end" | "flex-end" => Some(AlignContent::FlexEnd),
        "space-evenly" => Some(AlignContent::SpaceEvenly),
        "space-between" => Some(AlignContent::SpaceBetween),
        "space-around" => Some(AlignContent::SpaceAround),
        "stretch" => Some(AlignContent::Stretch),
        "center" => Some(AlignContent::Center),
        _ => None,
    };
    if let Some(ratio) = number(get("aspectRatio")).filter(|r| *r > 0.) {
        out.aspect_ratio = Some(ratio)
    }
    if get("display") == "grid" {
        out.grid_auto_flow = match get("gridAutoFlow") {
            "column" => GridAutoFlow::Column,
            "column dense" | "dense column" => GridAutoFlow::ColumnDense,
            "dense" | "row dense" | "dense row" => GridAutoFlow::RowDense,
            _ => GridAutoFlow::Row,
        };
        out.grid_auto_rows = single_tracks(get("gridAutoRows"));
        out.grid_auto_columns = single_tracks(get("gridAutoColumns"));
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
type Tree = TaffyTree<(String, f32, Typography)>;

// Parse stable box state on the node update path, once. Scroll and animation
// commits should not re-parse styles or allocate property names for every node.
#[derive(Clone)]
struct Entry {
    props: Props,
    children: Vec<u32>,
    text: String,
    transform: String,
    origin: String,
    opacity: f32,
    scroll: [f32; 2],
    scroll_x: bool,
    scroll_y: bool,
    clip: bool,
    button: bool,
    pick: bool,
    field: bool,
    shadow: bool,
    rounded: bool,
    fixed: bool,
    sticky: bool,
    viewport: Option<f32>,
    z: i32,
    semantic: Option<Semantic>,
}
impl Entry {
    fn new(id: u32, props: Props, text: String, children: Vec<u32>) -> Self {
        let get = |k: &str| props.get(k).map(String::as_str).unwrap_or("");
        let has = |k: &str| props.contains_key(k);
        let semantic = props.get("role").map(|kind| Semantic {
            id,
            kind: kind.clone(),
            label: get("label").into(),
            value: props
                .get("controlValue")
                .or_else(|| props.get("toggle"))
                .or_else(|| props.get("field"))
                .cloned()
                .unwrap_or_default(),
            rect: [0.; 4],
            focused: has("focused"),
            disabled: has("disabled"),
        });
        Self {
            transform: get("transform").into(),
            origin: get("transformOrigin").into(),
            opacity: number(get("opacity")).unwrap_or(1.).clamp(0., 1.),
            scroll: [
                number(get("offsetX")).unwrap_or(0.),
                number(get("offset")).unwrap_or(0.),
            ],
            scroll_x: has("offsetX"),
            scroll_y: has("offset"),
            clip: has("offset")
                || has("offsetX")
                || ["overflow", "overflowX", "overflowY"]
                    .iter()
                    .any(|k| matches!(get(k), "hidden" | "clip")),
            button: has("button"),
            pick: text.is_empty()
                && get("pointerEvents") != "none"
                && get("visibility") != "hidden",
            field: has("field"),
            shadow: has("boxShadow"),
            rounded: has("borderRadius")
                || has("borderTopLeftRadius")
                || has("borderTopRightRadius")
                || has("borderBottomLeftRadius")
                || has("borderBottomRightRadius"),
            sticky: get("position") == "sticky",
            fixed: get("position") == "fixed",
            viewport: number(get("viewport")),
            z: get("zIndex").parse().unwrap_or_default(),
            props,
            children,
            text,
            semantic,
        }
    }
}
pub struct Engine {
    pub bounds: HashMap<u32, [f32; 4]>,
    pub editors: HashMap<u32, ([f32; 4], crate::editor::View)>,
    pub semantics: Vec<Semantic>,
    tree: Tree,
    ids: HashMap<u32, NodeId>,
    nodes: HashMap<u32, Entry>,
    layered: std::collections::HashSet<u32>,
    measurements: HashMap<(String, u32, Option<u32>), (Typography, Size<f32>)>,
    pub inverse: HashMap<u32, Rc<Clip>>,
    regions: Vec<(u32, [f32; 4])>,
    field_inverse: HashMap<u32, tiny_skia::Transform>,
}
impl Engine {
    pub fn visual(&mut self, id: u32, transform: String, opacity: f32, offset: f32, left: f32) {
        if let Some(node) = self.nodes.get_mut(&id) {
            node.transform = transform;
            node.opacity = if opacity.is_finite() {
                opacity.clamp(0., 1.)
            } else {
                1.
            };
            node.scroll = [left.max(0.), offset.max(0.)];
        }
    }
    pub fn dimensions(&self, id: u32) -> Option<[f32; 4]> {
        let l = self.tree.layout(*self.ids.get(&id)?).ok()?;
        Some([
            l.location.x,
            l.location.y,
            l.size.width,
            self.nodes[&id].viewport.unwrap_or(l.size.height),
        ])
    }
    pub fn element_at(&self, x: f32, y: f32) -> u32 {
        self.regions
            .iter()
            .rev()
            .find_map(|&(id, [l, t, w, h])| {
                (x >= l && y >= t && x < l + w && y < t + h && self.contains(id, x, y))
                    .then_some(id)
            })
            .unwrap_or_default()
    }
    pub fn field_hit(&self, id: u32, x: f32, y: f32, cmd: &str, caret: usize) -> usize {
        let mut point = tiny_skia::Point::from_xy(x, y);
        if let Some(inverse) = self.field_inverse.get(&id) {
            inverse.map_point(&mut point);
        }
        self.editors
            .get(&id)
            .map_or(caret, |g| g.1.geo.hit(point.x, point.y, cmd, caret))
    }
    pub fn contains(&self, id: u32, x: f32, y: f32) -> bool {
        self.inverse.get(&id).is_none_or(|clip| clip.contains(x, y))
    }
    // Reuse a newly mounted sibling's already parsed layout and immutable
    // paint properties. A separate Taffy node owns its text and children.
    pub fn instantiate(
        &mut self,
        key: u32,
        source: u32,
        label: String,
        text: String,
        children: Vec<u32>,
    ) -> bool {
        if self.ids.contains_key(&key) || !self.ids.contains_key(&source) {
            return false;
        }
        let original = self.ids[&source];
        let mut node = self.nodes[&source].clone();
        let style = self.tree.style(original).unwrap().clone();
        let next = if let Some((_, size, fmt)) = self.tree.get_node_context(original) {
            self.tree
                .new_leaf_with_context(style, (text.clone(), *size, fmt.clone()))
        } else {
            self.tree.new_leaf(style)
        };
        let Ok(id) = next else {
            return false;
        };
        if !children.is_empty() {
            let next: Vec<_> = children.iter().map(|k| self.ids[k]).collect();
            self.tree.set_children(id, &next).unwrap();
        }
        if let Some(semantic) = &mut node.semantic {
            semantic.id = key;
            semantic.label.clone_from(&label);
        }
        if let Some(value) = node.props.get_mut("label") {
            *value = label;
        }
        node.text = text;
        node.children = children;
        if node.z != 0 {
            self.layered.insert(key);
        }
        self.ids.insert(key, id);
        self.nodes.insert(key, node);
        true
    }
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
        if !text.is_empty() {
            let size = number(&p["fontSize"]).unwrap_or(16.);
            let fmt = Typography::from_props(&p, size);
            if tree
                .get_node_context(id)
                .is_none_or(|(t, v, f)| t != &text || *v != size || *f != fmt)
            {
                tree.set_node_context(id, Some((text.clone(), size, fmt)))
                    .unwrap();
            }
        } else if tree.get_node_context(id).is_some() {
            tree.set_node_context(id, None).unwrap();
        }
        if old.is_none_or(|node| node.children != children) {
            let ids: Vec<_> = children.iter().map(|k| self.ids[k]).collect();
            tree.set_children(id, &ids).unwrap()
        }
        let entry = Entry::new(key, p, text, children);
        if entry.z != 0 {
            self.layered.insert(key);
        } else {
            self.layered.remove(&key);
        }
        self.nodes.insert(key, entry);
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
                self.layered.remove(&k);
                self.editors.remove(&k);
            }
        }
        let root = self.ids[&key];
        let mut st = tree.style(root).unwrap().clone();
        if st.size.width != length(width) {
            st.size.width = length(width);
            tree.set_style(root, st).unwrap()
        }
        if tree.dirty(root).unwrap_or(true) {
            tree.compute_layout_with_measure(
                root,
                Size {
                    width: AvailableSpace::Definite(width),
                    height: AvailableSpace::MaxContent,
                },
                |known, available, _, context, _| {
                    let Some((text, size, fmt)) = context else {
                        return Size::ZERO;
                    };
                    let w = known.width.or(match available.width {
                        AvailableSpace::Definite(w) => Some(w),
                        AvailableSpace::MinContent => Some(1.),
                        _ => None,
                    });
                    // Flex and grid may measure identical labels several times
                    // at identical widths. Never cache a large document or input.
                    let key = if text.len() <= 512 && fmt.runs.is_empty() {
                        Some((text.clone(), size.to_bits(), w.map(f32::to_bits)))
                    } else {
                        None
                    };
                    if let Some((cached, m)) = key.as_ref().and_then(|k| self.measurements.get(k)) {
                        if cached == fmt {
                            return Size {
                                width: known.width.unwrap_or(m.width),
                                height: known.height.unwrap_or(m.height),
                            };
                        }
                    }
                    let b = fmt.layout(fonts, text, *size, w);
                    let mut measured = Size::<f32>::ZERO;
                    for run in b.layout_runs() {
                        measured.width = measured.width.max(
                            (run.line_w + run.glyphs.len() as f32 * fmt.spacing * *size).ceil(),
                        );
                        measured.height += run.line_height
                    }
                    measured.height = measured.height.ceil();
                    if let Some(k) = key {
                        if self.measurements.len() >= 4096 {
                            self.measurements.clear();
                        }
                        self.measurements.insert(k, (fmt.clone(), measured));
                    }
                    Size {
                        width: known.width.unwrap_or(measured.width),
                        height: known.height.unwrap_or(measured.height.ceil()),
                    }
                },
            )
            .unwrap();
        }
        let mut ops = Vec::new();
        let mut hits = Vec::new();

        self.semantics.clear();
        self.bounds.clear();

        let mut thumbs = vec![];

        self.inverse.clear();
        self.field_inverse.clear();
        self.regions.clear();
        let viewport = [
            0.,
            0.,
            width,
            self.nodes[&key]
                .viewport
                .unwrap_or_else(|| tree.layout(root).unwrap().size.height),
        ];
        let mut stack = vec![(
            key,
            0.,
            0.,
            None,
            1f32,
            tiny_skia::Transform::identity(),
            viewport,
            None::<Rc<Vec<(u32, f32)>>>,
            None::<Rc<Clip>>,
        )];
        while let Some((id, x, y, clip, opacity, parent, port, mut groups, masks)) = stack.pop() {
            let node = &self.nodes[&id];
            let p = &node.props;
            let text = node.text.as_str();
            let get = |k: &str| p.get(k).map(String::as_str).unwrap_or("");
            let px = |k: &str| number(get(k)).unwrap_or(0.);
            let l = tree.layout(self.ids[&id]).unwrap();
            let (mut x, mut y, w, h) = (
                x + l.location.x,
                y + l.location.y,
                l.size.width,
                l.size.height,
            );
            let fixed = node.fixed && parent.is_identity();
            let clip = if fixed { Some(viewport) } else { clip };
            if node.sticky || fixed {
                let port = if fixed { viewport } else { port };
                let pos = |a: &str, b: &str, start: f32, extent: f32, size: f32, v: f32| {
                    if let Some(n) = crate::transform::length(get(a), extent) {
                        if fixed {
                            start + n
                        } else {
                            v.max(start + n)
                        }
                    } else if let Some(n) = crate::transform::length(get(b), extent) {
                        let end = start + extent - size - n;
                        if fixed {
                            end
                        } else {
                            v.min(end)
                        }
                    } else if fixed {
                        start
                    } else {
                        v
                    }
                };
                x = pos("left", "right", port[0], port[2], w, x);
                y = pos("top", "bottom", port[1], port[3], h, y);
            }
            let rect = [x, y, w, h];
            let tx = crate::transform::compose(parent, rect, &node.transform, &node.origin);
            let mapped = !tx.is_identity() && !tx.is_translate();
            let bounds = |r| crate::transform::bounds(tx, r);
            let masks: Clips = if fixed { None } else { masks };
            // Isolate partially transparent stacking contexts so overlapping
            // descendants do not double-blend the parent into the background.
            let grouped = node.opacity > 0.
                && node.opacity < 1.
                && opacity > 0.
                && (!node.children.is_empty()
                    || node.field
                    || node.shadow
                    || p.contains_key("borderWidth")
                    || p.contains_key("image"))
                && groups.as_ref().is_none_or(|g| g.len() < 16);
            let opacity = if grouped {
                let mut path = groups.as_deref().cloned().unwrap_or_default();
                path.push((id, node.opacity));
                groups = Some(Rc::new(path));
                opacity
            } else {
                opacity * node.opacity
            };
            let view = [x, y, w, node.viewport.unwrap_or(h)];
            let screen = bounds(view);
            self.bounds.insert(id, screen);

            let visible = intersect(screen, clip);
            if let Some(sem) = &node.semantic {
                self.semantics.push(Semantic {
                    rect: visible,
                    ..sem.clone()
                });
            }
            let corners = if node.rounded {
                let dim = w.min(view[3]).max(0.);
                let radius = |s: &str| crate::transform::length(s, dim).unwrap_or(0.).max(0.);
                let fallback = radius(get("borderRadius"));
                Corners(
                    [
                        "borderTopLeftRadius",
                        "borderTopRightRadius",
                        "borderBottomRightRadius",
                        "borderBottomLeftRadius",
                    ]
                    .map(|k| p.get(k).map_or(fallback, |s| radius(s))),
                )
                .normalized(w, view[3])
            } else {
                Corners::default()
            };
            let hit_visible = node.pick && visible[2] > 0. && visible[3] > 0.;
            if hit_visible {
                self.regions.push((id, visible));
            }
            if node.field && mapped {
                if let Some(inverse) = tx.invert() {
                    self.field_inverse.insert(id, inverse);
                }
            }
            let shaped = (mapped || corners.rounded()) && (node.clip || hit_visible || node.field);
            let own_mask = if shaped {
                Clip::chain(&masks, view, corners, tx)
            } else {
                masks.clone()
            };
            let clipped_hit = own_mask.is_some() && (hit_visible || node.scroll_x || node.scroll_y);
            if clipped_hit {
                self.inverse.insert(id, own_mask.as_ref().unwrap().clone());
            }
            let child_masks = if node.clip {
                own_mask.clone()
            } else {
                masks.clone()
            };
            let mut offset = [0.; 2];
            let child_clip = if node.clip { Some(visible) } else { clip };
            let mut hit = |max: f32, scroll: f32, max_x: f32, scroll_x: f32| {
                hits.extend([
                    id as f64,
                    visible[0] as f64,
                    visible[1] as f64,
                    visible[2] as f64,
                    visible[3] as f64,
                    max as f64,
                    scroll as f64,
                    screen[1] as f64,
                    screen[3] as f64,
                    max_x as f64,
                    scroll_x as f64,
                    screen[0] as f64,
                    screen[2] as f64,
                    clipped_hit as u8 as f64,
                ]);
            };
            if node.scroll_x || node.scroll_y {
                let mut extent = [0f32; 2];
                for child in &node.children {
                    if self.nodes[child].fixed {
                        continue;
                    }
                    let c = tree.layout(self.ids[child]).unwrap();
                    extent[0] = extent[0].max(c.location.x + c.size.width + c.margin.right);
                    extent[1] = extent[1].max(c.location.y + c.size.height + c.margin.bottom);
                }
                let max = [
                    if node.scroll_x {
                        (extent[0] + l.padding.right + l.border.right - w).max(0.)
                    } else {
                        0.
                    },
                    if node.scroll_y {
                        (extent[1] + l.padding.bottom + l.border.bottom - view[3]).max(0.)
                    } else {
                        0.
                    },
                ];
                for axis in 0..2 {
                    offset[axis] = node.scroll[axis].clamp(0., max[axis]);
                    let size = view[axis + 2];
                    if max[axis] <= 0. || size <= 12. {
                        continue;
                    }
                    let thumb = (size * size / (max[axis] + size)).max(12.);
                    let shift = offset[axis] / max[axis] * (size - thumb);
                    let r = if axis == 1 {
                        [x + w - 5., y + shift, 4., thumb]
                    } else {
                        [x + shift, y + view[3] - 5., thumb, 4.]
                    };
                    thumbs.push(crate::Op {
                        id: id as u64 * 32 + 30 + axis as u64,
                        mapping: mapped.then_some((r, tx)),
                        corners: Corners([2.; 4]),
                        masks: child_masks.clone(),
                        groups: groups.clone(),
                        rect: bounds(r),
                        fill: "#53665d88".into(),
                        opacity,
                        metric: 2.,
                        clip: child_clip,
                        text: String::new(),
                        align: None,
                        typography: Default::default(),
                    });
                }
                hit(max[1], offset[1], max[0], offset[0])
            }
            if node.button && ((visible[2] > 0. && visible[3] > 0.) || p.contains_key("focused")) {
                hit(-1., 0., 0., 0.);
            }
            let child_port = if node.scroll_x || node.scroll_y {
                view
            } else {
                port
            };
            let start = stack.len();
            for child in node.children.iter().rev() {
                stack.push((
                    *child,
                    x - offset[0],
                    y - offset[1],
                    child_clip,
                    opacity,
                    tx,
                    child_port,
                    groups.clone(),
                    child_masks.clone(),
                ));
            }
            if !self.layered.is_empty() && node.children.len() > 1 {
                stack[start..].sort_by_key(|v| std::cmp::Reverse(self.nodes[&v.0].z));
            }
            // Keep geometry, semantics and keyboard targets for offscreen nodes.
            // Don't construct thousands of paint operations the clip will discard.
            if !node.field
                && (opacity <= 0. || (visible[2] <= 0. || visible[3] <= 0.) && !node.shadow)
            {
                continue;
            }
            let border = px("borderWidth").max(0.);
            let mut push = |part: u64,
                            rect: [f32; 4],
                            fill: &str,
                            text: &str,
                            metric: f32,
                            clip: Option<[f32; 4]>| {
                if !fill.is_empty() {
                    ops.push(crate::Op {
                        id: id as u64 * 32 + part,
                        typography: tree
                            .get_node_context(self.ids[&id])
                            .map(|v| v.2.clone())
                            .unwrap_or_default(),
                        align: match get("textAlign") {
                            "center" => Some(cosmic_text::Align::Center),
                            "right" | "end" => Some(cosmic_text::Align::Right),
                            "justify" => Some(cosmic_text::Align::Justified),
                            _ => None,
                        },
                        mapping: mapped.then_some((rect, tx)),
                        masks: if matches!(part, 2..=4 | 6 | 7) {
                            own_mask.clone()
                        } else {
                            masks.clone()
                        },
                        groups: groups.clone(),
                        corners: if !text.is_empty() {
                            Corners::default()
                        } else {
                            match part {
                                0 => corners,
                                1 => corners.inset(border),
                                _ => Corners([metric; 4]),
                            }
                        },
                        rect: bounds(rect),
                        fill: fill.into(),
                        text: text.into(),
                        metric,
                        clip,
                        opacity,
                    })
                }
            };
            let r = corners.0[0];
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
            if p.contains_key("choice") {
                let height = h.min(36.);
                push(
                    23,
                    [
                        x + 10.,
                        y + (height - px("fontSize") * 1.5) * 0.5,
                        (w - 34.).max(1.),
                        height,
                    ],
                    get("color"),
                    get("choice"),
                    px("fontSize"),
                    Some(visible),
                );
                if get("role") == "select" {
                    push(
                        24,
                        [x + w - 21., y + 5., 20., 26.],
                        get("color"),
                        "v",
                        16.,
                        Some(visible),
                    )
                }
            }
            if p.contains_key("slider") {
                let pos = (w - 16.).max(0.) * px("slider").clamp(0., 1.);
                let accent = if get("accentColor").is_empty() {
                    "#186451"
                } else {
                    get("accentColor")
                };
                push(
                    23,
                    [x + 8., y + h / 2. - 2., w - 16., 4.],
                    "#ccd7d2",
                    "",
                    2.,
                    clip,
                );
                push(24, [x + 8., y + h / 2. - 2., pos, 4.], accent, "", 2., clip);
                push(
                    25,
                    [x + pos, y + h / 2. - 8., 16., 16.],
                    accent,
                    "",
                    8.,
                    clip,
                )
            }
            if get("toggle") == "on" {
                push(
                    22,
                    [x + w * 0.26, y + h * 0.26, w * 0.48, h * 0.48],
                    "#ffffff",
                    "",
                    r.min(5.),
                    clip,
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
                let field = Some(intersect(bounds(area), clip));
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
                    if p.contains_key("preedit") {
                        push(
                            6,
                            [r[0], r[1] + r[3] - 2., r[2], 1.5],
                            get("color"),
                            "",
                            0.,
                            field,
                        );
                    } else {
                        push(6, r, "#a9d4ff", "", 0., field);
                    }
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
                if p.contains_key("focused")
                    && (caret == px("anchor") as usize || p.contains_key("preedit"))
                {
                    push(4, view.caret, get("color"), "", 0., field)
                }
                if multi {
                    hit(view.max, view.offset, 0., 0.);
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
        }
        ops.extend(thumbs);
        (ops, hits)
    }
}
impl Default for Engine {
    fn default() -> Self {
        Self {
            bounds: HashMap::new(),
            semantics: vec![],
            editors: HashMap::new(),
            tree: Tree::new(),
            ids: HashMap::new(),
            nodes: HashMap::new(),
            layered: Default::default(),
            measurements: HashMap::new(),
            inverse: HashMap::new(),
            regions: Vec::new(),
            field_inverse: HashMap::new(),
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
        "baseline" => Some(AlignItems::Baseline),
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
fn single_tracks(s: &str) -> Vec<NonRepeatedTrackSizingFunction> {
    plain_tracks(s)
        .into_iter()
        .filter_map(|t| match t {
            TrackSizingFunction::Single(v) => Some(v),
            _ => None,
        })
        .collect()
}
fn tracks(s: &str) -> Vec<TrackSizingFunction> {
    for (prefix, kind) in [
        ("repeat(auto-fill,", GridTrackRepetition::AutoFill),
        ("repeat(auto-fit,", GridTrackRepetition::AutoFit),
    ] {
        if let Some(list) = s.strip_prefix(prefix).and_then(|v| v.strip_suffix(')')) {
            let tracks = single_tracks(list);
            if !tracks.is_empty() {
                return vec![TrackSizingFunction::Repeat(kind, tracks)];
            }
        }
    }
    plain_tracks(s)
}
fn plain_tracks(s: &str) -> Vec<TrackSizingFunction> {
    s.split_whitespace()
        .take(256)
        .map(|t| {
            if t == "min-content" {
                return min_content();
            }
            if t == "max-content" {
                return max_content();
            }
            if let Some(n) = t
                .strip_prefix("fit-content(")
                .and_then(|v| v.strip_suffix(')'))
                .and_then(number)
            {
                return fit_content(length(n));
            }
            if let Some((a, b)) = t
                .strip_prefix("minmax(")
                .and_then(|t| t.strip_suffix(')'))
                .and_then(|s| s.split_once(','))
            {
                let min = match a {
                    "min-content" => min_content(),
                    "max-content" => max_content(),
                    _ => number(a).map(length).unwrap_or(auto()),
                };
                let max = if let Some(k) = b.strip_suffix("fr").and_then(number) {
                    fr(k)
                } else {
                    match b {
                        "min-content" => min_content(),
                        "max-content" => max_content(),
                        _ => number(b).map(length).unwrap_or(auto()),
                    }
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
