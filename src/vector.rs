use resvg::usvg;
use std::{cell::RefCell, collections::HashMap};
use tiny_skia::{Pixmap, Transform};
thread_local! {static TREES:RefCell<HashMap<usize,usvg::Tree>>=RefCell::new(HashMap::new());}

pub fn render(id: usize, bytes: &[u8], w: u32, h: u32) -> Option<Pixmap> {
    if w == 0 || h == 0 || w as u64 * h as u64 > 8_388_608 {
        return None;
    }
    TREES.with_borrow_mut(|trees| {
        if trees.len() >= 128 && !trees.contains_key(&id) {
            trees.clear();
        }
        if let std::collections::hash_map::Entry::Vacant(e) = trees.entry(id) {
            let mut options = usvg::Options::default();
            options.image_href_resolver.resolve_string = Box::new(|_, _| None);
            e.insert(usvg::Tree::from_data(bytes, &options).ok()?);
        }
        let tree = trees.get(&id)?;
        let scale = Transform::from_scale(
            w as f32 / tree.size().width(),
            h as f32 / tree.size().height(),
        );
        let mut out = Pixmap::new(w, h)?;
        resvg::render(tree, scale, &mut out.as_mut());
        Some(out)
    })
}
#[test]
fn raster_at_destination() {
    let svg=br#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3" fill="red"/></svg>"#;
    for size in [8, 128] {
        let p = render(usize::MAX, svg, size, size).unwrap();
        assert_eq!(p.width(), size);
        assert_eq!(p.pixel(0, 0).unwrap().alpha(), 0);
        assert_eq!(p.pixel(size / 2, size / 2).unwrap().red(), 255)
    }
}
