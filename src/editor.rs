// Positions share the same logical pixels and shaped runs as the text renderer.
use cosmic_text::FontSystem;
use unicode_segmentation::UnicodeSegmentation;
#[derive(Default)]
pub struct Geometry {
    rows: Vec<Vec<(usize, f32)>>,
    y: f32,
    line: f32,
}
impl Geometry {
    pub fn hit(&self, x: f32, y: f32, cmd: &str, pos: usize) -> usize {
        if self.rows.is_empty() {
            return 0;
        }
        let (r, cx) = self.locate(pos);
        let (row, goal) = match cmd {
            "up" => (r.saturating_sub(1), cx),
            "down" => (r + 1, cx),
            "home" => (r, -1e8),
            "end" => (r, 1e8),
            _ => (((y - self.y) / self.line).floor() as usize, x),
        };
        let row = &self.rows[row.min(self.rows.len() - 1)];
        row.iter()
            .min_by(|a, b| (a.1 - goal).abs().total_cmp(&(b.1 - goal).abs()))
            .map_or(0, |p| p.0)
    }
    fn locate(&self, pos: usize) -> (usize, f32) {
        self.rows
            .iter()
            .enumerate()
            .rev()
            .find_map(|(r, line)| line.iter().find(|p| p.0 == pos).map(|p| (r, p.1)))
            .unwrap_or((0, 0.))
    }
}
pub struct Field<'a> {
    pub value: &'a str,
    pub hint: &'a str,
    pub size: f32,
    pub caret: usize,
    pub anchor: usize,
    pub multi: bool,
    pub focused: bool,
    pub area: [f32; 4],
    pub offset: f32,
    pub reveal: bool,
}
pub struct View {
    pub geo: Geometry,
    pub content: [f32; 4],
    pub caret: [f32; 4],
    pub selection: Vec<[f32; 4]>,
    pub max: f32,
    pub offset: f32,
}
pub fn measure(fs: &mut FontSystem, f: Field) -> View {
    let [x, y, w, h] = f.area;
    let line = f.size * 1.5;
    let mut geo = Geometry {
        line,
        ..Default::default()
    };
    let shaped = crate::layout::shape(fs, f.value, f.size, f.multi.then_some(w.max(1.)));
    let mut starts = vec![0usize];
    for (i, _) in f.value.match_indices('\n') {
        starts.push(i + 1)
    }
    let mut boundaries: Vec<_> = f.value.grapheme_indices(true).map(|(i, _)| i).collect();
    boundaries.push(f.value.len());
    let mut width = 0f32;
    for run in shaped.layout_runs() {
        let base = starts.get(run.line_i).copied().unwrap_or(f.value.len());
        let mut row = vec![];
        for glyph in run.glyphs {
            let start = boundaries
                .partition_point(|v| *v <= base + glyph.start)
                .saturating_sub(1);
            let end = boundaries
                .partition_point(|v| *v < base + glyph.end)
                .max(start + 1)
                .min(boundaries.len() - 1);
            for index in start..=end {
                let t = (index - start) as f32 / (end - start).max(1) as f32;
                let px = glyph.x + glyph.w * if glyph.level.is_rtl() { 1. - t } else { t };
                if row.last().is_none_or(|p: &(usize, f32)| p.0 != index) {
                    row.push((index, px))
                }
            }
        }
        if row.is_empty() {
            row.push((boundaries.partition_point(|v| *v < base), 0.))
        }
        width = width.max(run.line_w);
        geo.rows.push(row)
    }
    if geo.rows.is_empty() {
        geo.rows.push(vec![(0, 0.)])
    }
    if f.value.ends_with('\n') && geo.rows.last().unwrap()[0].0 != boundaries.len() - 1 {
        geo.rows.push(vec![(boundaries.len() - 1, 0.)])
    }
    let (r, cx) = geo.locate(f.caret);
    let height = line * geo.rows.len() as f32;
    let max = (height - h).max(0.);
    let mut offset = f.offset.clamp(0., max);
    if f.reveal {
        offset = offset
            .min(r as f32 * line)
            .max((r + 1) as f32 * line - h)
            .clamp(0., max)
    }
    let left = if f.multi {
        x
    } else {
        x - (cx - w + 2.).max(0.)
    };
    let top = if f.multi {
        y - offset
    } else {
        y + (h - line) / 2.
    };
    geo.y = top;
    let (lo, hi) = (f.anchor.min(f.caret), f.anchor.max(f.caret));
    let mut selection = vec![];
    for (i, row) in geo.rows.iter_mut().enumerate() {
        for pt in row.iter_mut() {
            pt.1 += left
        }
        if f.focused && lo < hi {
            let mut l = f32::INFINITY;
            let mut right = f32::NEG_INFINITY;
            for &(idx, px) in row.iter() {
                if idx >= lo && idx <= hi {
                    l = l.min(px);
                    right = right.max(px)
                }
            }
            if right >= l && row.iter().any(|p| p.0 >= lo && p.0 < hi) {
                selection.push([l, top + i as f32 * line, (right - l).max(2.), line])
            }
        }
    }
    let content = [
        left,
        top,
        if f.multi { w } else { width.ceil().max(w) + 2. },
        if f.value.is_empty() && !f.hint.is_empty() {
            h.max(line)
        } else {
            height
        },
    ];
    View {
        geo,
        content,
        caret: [
            left + cx,
            top + r as f32 * line + f.size * 0.2,
            1.5,
            f.size * 1.1,
        ],
        selection,
        max,
        offset,
    }
}
