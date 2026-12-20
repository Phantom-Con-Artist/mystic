use rquickjs::{Ctx, Function};
use std::{cell::RefCell, rc::Rc};
pub fn install(ctx: &Ctx, permit: Rc<std::cell::Cell<u8>>) {
    let memory = Rc::new(RefCell::new(String::new()));
    let test = std::env::args().nth(1).as_deref() == Some("--snapshot");
    let os = Rc::new(RefCell::new(None::<arboard::Clipboard>));
    let read = permit.clone();
    let (m, c) = (memory.clone(), os.clone());
    ctx.globals()
        .set(
            "clipboardRead",
            Function::new(ctx.clone(), move || {
                if read.get() != 1 {
                    return None;
                }
                read.set(0);
                if test {
                    return Some(m.borrow().clone());
                }
                let mut slot = c.borrow_mut();
                if slot.is_none() {
                    *slot = arboard::Clipboard::new().ok()
                }
                slot.as_mut()?
                    .get_text()
                    .ok()
                    .filter(|s| s.len() <= 1024 * 1024)
            })
            .unwrap(),
        )
        .unwrap();
    ctx.globals()
        .set(
            "clipboardWrite",
            Function::new(ctx.clone(), move |text: String| {
                if permit.get() != 2 {
                    return false;
                }
                permit.set(0);
                if test {
                    *memory.borrow_mut() = text;
                    return true;
                }
                let mut slot = os.borrow_mut();
                if slot.is_none() {
                    *slot = arboard::Clipboard::new().ok()
                }
                slot.as_mut().is_some_and(|os| os.set_text(text).is_ok())
            })
            .unwrap(),
        )
        .unwrap();
}
