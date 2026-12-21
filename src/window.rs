use super::{FontSystem, Renderer, Scene, SwashCache, Tick, Viewport};
use std::{
    cell::RefCell,
    rc::Rc,
    time::{Duration, Instant},
};
use winit::{
    application::ApplicationHandler,
    dpi::LogicalSize,
    event::{ElementState, MouseButton, WindowEvent},
    event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
    keyboard::{Key, NamedKey},
    window::{Window, WindowId},
};

#[cfg(feature = "accessibility")]
type User = accesskit_winit::Event;
#[cfg(not(feature = "accessibility"))]
type User = ();
struct Desktop {
    title: String,
    commands: Rc<RefCell<Vec<String>>>,
    frameless: bool,
    initial: (u32, u32),
    closing: bool,
    last_drag: Option<(Instant, i32, i32)>,
    maximized: bool,

    shift: bool,
    ctrl: bool,
    semantics: crate::Semantics,
    #[cfg(feature = "accessibility")]
    proxy: winit::event_loop::EventLoopProxy<User>,
    #[cfg(feature = "accessibility")]
    adapter: Option<accesskit_winit::Adapter>,
    view: Option<(Rc<Window>, softbuffer::Surface<Rc<Window>, Rc<Window>>)>,
    tick: Box<Tick>,
    failure: Option<String>,
    fonts: Rc<RefCell<FontSystem>>,
    cache: SwashCache,
    cursor: (i32, i32),
    pending_move: bool,
    occluded: bool,
    ime_enabled: bool,
    scene: Scene,
    renderer: Renderer,
    previous: Vec<softbuffer::Rect>,
    next: Option<Instant>,
}
impl Desktop {
    fn open(&mut self, el: &ActiveEventLoop) -> Result<(), String> {
        if self.view.is_some() {
            return Ok(());
        }
        let win = Rc::new(
            el.create_window(
                Window::default_attributes()
                    .with_visible(false)
                    .with_decorations(!self.frameless)
                    .with_min_inner_size(LogicalSize::new(
                        if self.frameless { 650 } else { 240 },
                        if self.frameless { 480 } else { 180 },
                    ))
                    .with_title(&self.title)
                    .with_inner_size(LogicalSize::new(self.initial.0, self.initial.1)),
            )
            .map_err(|e| format!("Create native window: {e}"))?,
        );
        #[cfg(feature = "accessibility")]
        {
            self.adapter = Some(accesskit_winit::Adapter::with_event_loop_proxy(
                el,
                &win,
                self.proxy.clone(),
            ));
        }
        let context = softbuffer::Context::new(win.clone())
            .map_err(|e| format!("Create display surface: {e}"))?;
        let surface = softbuffer::Surface::new(&context, win.clone())
            .map_err(|e| format!("Create display surface: {e}"))?;
        self.view = Some((win.clone(), surface));
        self.update("", false);
        if !self.closing {
            win.set_visible(true);
            win.request_redraw();
        }
        Ok(())
    }

    fn update(&mut self, key: &str, click: bool) {
        let Some((win, _)) = &self.view else { return };
        let size = win.inner_size().to_logical::<u32>(win.scale_factor());
        let (x, y) = if click { self.cursor } else { (-1, -1) };
        if self.closing || size.width == 0 || size.height == 0 {
            self.next = None;
            return;
        }
        let view = Viewport {
            width: size.width as usize,
            height: size.height as usize,
            scale: win.scale_factor(),
        };
        let (scene, delay) = match (self.tick)(view, x, y, key) {
            Ok(frame) => frame,
            Err(e) => {
                self.failure = Some(e);
                self.closing = true;
                return;
            }
        };
        for cmd in self.commands.borrow_mut().drain(..) {
            match cmd.as_str() {
                "minimize" => win.set_minimized(true),
                "maximize" => win.set_maximized(!win.is_maximized()),
                "close" => self.closing = true,
                value if value.starts_with("cursor:") => {
                    use winit::window::CursorIcon;
                    win.set_cursor(match &value[7..] {
                        "pointer" => CursorIcon::Pointer,
                        "text" => CursorIcon::Text,
                        "grab" => CursorIcon::Grab,
                        "grabbing" => CursorIcon::Grabbing,
                        "crosshair" => CursorIcon::Crosshair,
                        "move" => CursorIcon::Move,
                        "not-allowed" => CursorIcon::NotAllowed,
                        "wait" => CursorIcon::Wait,
                        "ew-resize" => CursorIcon::EwResize,
                        "ns-resize" => CursorIcon::NsResize,
                        _ => CursorIcon::Default,
                    });
                }
                "drag" if click => {
                    let now = Instant::now();
                    if self.last_drag.is_some_and(|(t, a, b)| {
                        now.duration_since(t) < Duration::from_millis(420)
                            && x.abs_diff(a) < 6
                            && y.abs_diff(b) < 6
                    }) {
                        self.last_drag = None;
                        win.set_maximized(!win.is_maximized());
                    } else {
                        self.last_drag = Some((now, x, y));
                        let _ = win.drag_window();
                    }
                }
                _ => {}
            }
        }
        self.next =
            (delay < i32::MAX as u32).then(|| Instant::now() + Duration::from_millis(delay as u64));
        if let Some(scene) = scene {
            self.scene = scene;
            let state = self.semantics.borrow();
            let editing = state
                .iter()
                .any(|s| s.focused && matches!(s.kind.as_str(), "input" | "textarea"));
            if self.ime_enabled != editing {
                self.ime_enabled = editing;
                win.set_ime_allowed(editing);
            }
            if editing {
                if let Some(caret) = self.scene.iter().find(|op| op.id % 32 == 4) {
                    let [x, y, w, h] = caret.rect;
                    win.set_ime_cursor_area(
                        winit::dpi::LogicalPosition::new(x, y),
                        LogicalSize::new(w.max(1.), h.max(1.)),
                    );
                }
            }
            #[cfg(feature = "accessibility")]
            if let Some(a) = &mut self.adapter {
                a.update_if_active(|| crate::access::tree(&state, win.scale_factor()))
            }

            if !self.occluded {
                win.request_redraw();
            }
        }
    }
    fn flush_pointer(&mut self) {
        if std::mem::take(&mut self.pending_move) {
            self.update("move", true);
        }
    }
    fn present(&mut self) -> Result<(), String> {
        let Some((win, surface)) = &mut self.view else {
            return Ok(());
        };
        let s = win.inner_size();
        let (Ok(w), Ok(h)) = (s.width.try_into(), s.height.try_into()) else {
            return Ok(());
        };
        if self.occluded {
            return Ok(());
        }
        if u64::from(s.width) * u64::from(s.height) > 33_554_432 {
            return Err(format!(
                "Unsupported window surface {}x{}",
                s.width, s.height
            ));
        }
        surface
            .resize(w, h)
            .map_err(|e| format!("Resize window surface: {e}"))?;
        self.renderer.update(
            &self.scene,
            s.width as _,
            s.height as _,
            &mut self.fonts.borrow_mut(),
            &mut self.cache,
            win.scale_factor() as f32,
        );
        let pix = self
            .renderer
            .pix
            .as_ref()
            .ok_or("Window surface unavailable")?;
        let mut frame = surface
            .buffer_mut()
            .map_err(|e| format!("Obtain window buffer: {e}"))?;
        let damage = &self.renderer.damage;
        let age = frame.age();
        let full = damage.is_empty()
            || age == 0
            || age > 2
            || age == 2 && self.previous.is_empty()
            || damage.len() > 24;
        if full {
            for (dst, p) in frame.iter_mut().zip(pix.data().chunks_exact(4)) {
                *dst = u32::from_be_bytes([0, p[0], p[1], p[2]])
            }
            frame
                .present()
                .map_err(|e| format!("Present window buffer: {e}"))?;
        } else {
            for rect in damage
                .iter()
                .chain(self.previous.iter().filter(|_| age == 2))
            {
                for y in rect.y..(rect.y + rect.height.get()).min(s.height) {
                    if rect.x >= s.width {
                        continue;
                    }
                    let start = (y * s.width + rect.x) as usize;
                    let end = start + rect.width.get().min(s.width - rect.x) as usize;
                    for (dst, p) in frame[start..end]
                        .iter_mut()
                        .zip(pix.data()[start * 4..end * 4].chunks_exact(4))
                    {
                        *dst = u32::from_be_bytes([0, p[0], p[1], p[2]])
                    }
                }
            }
            frame
                .present_with_damage(damage)
                .map_err(|e| format!("Present window damage: {e}"))?;
        }
        self.previous.clone_from(damage);
        Ok(())
    }
}
impl ApplicationHandler<User> for Desktop {
    #[cfg(feature = "accessibility")]
    fn user_event(&mut self, _: &ActiveEventLoop, event: User) {
        use accesskit_winit::WindowEvent::*;
        match event.window_event {
            InitialTreeRequested => {
                if let (Some(a), Some((win, _))) = (&mut self.adapter, &self.view) {
                    a.update_if_active(|| {
                        crate::access::tree(&self.semantics.borrow(), win.scale_factor())
                    })
                }
            }
            ActionRequested(req) => {
                let action = match req.action {
                    accesskit::Action::Focus => "focus",
                    accesskit::Action::Click => "click",
                    _ => return,
                };
                self.update(&format!("action:{}:{action}", req.target.0), false)
            }
            _ => {}
        }
    }

    fn resumed(&mut self, el: &ActiveEventLoop) {
        if let Err(e) = self.open(el) {
            self.failure = Some(e);
            el.exit();
        }
    }
    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        self.flush_pointer();
        if self.closing {
            el.exit();
            return;
        }
        if self.next.is_some_and(|t| t <= Instant::now()) {
            self.update("", false)
        }
        if self.closing {
            el.exit();
            return;
        }
        el.set_control_flow(
            self.next
                .map(ControlFlow::WaitUntil)
                .unwrap_or(ControlFlow::Wait),
        )
    }
    fn window_event(&mut self, el: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        // Keep the most recent pointer position in a burst but never reorder
        // it across a press, release or wheel event.
        if !matches!(event, WindowEvent::CursorMoved { .. }) {
            self.flush_pointer();
        }
        let Some((win, _)) = &self.view else { return };
        #[cfg(feature = "accessibility")]
        if let Some(a) = &mut self.adapter {
            a.process_event(win, &event)
        }
        match event {
            WindowEvent::ModifiersChanged(m) => {
                self.shift = m.state().shift_key();
                self.ctrl = m.state().control_key() || m.state().super_key()
            }
            WindowEvent::Ime(winit::event::Ime::Commit(s)) => {
                self.update(&format!("commit:{s}"), false)
            }
            WindowEvent::Ime(winit::event::Ime::Preedit(s, _)) => {
                self.update(&format!("preedit:{s}"), false)
            }
            WindowEvent::Ime(winit::event::Ime::Disabled) => self.update("commit:", false),
            WindowEvent::Occluded(value) => {
                self.occluded = value;
                if !value {
                    win.request_redraw();
                }
                self.update(if value { "hidden" } else { "visible" }, false)
            }
            WindowEvent::MouseWheel { delta, .. } => {
                let (mut x, mut y) = match delta {
                    winit::event::MouseScrollDelta::LineDelta(u, v) => (-u * 38., -v * 38.),
                    winit::event::MouseScrollDelta::PixelDelta(p) => {
                        let delta = p.to_logical::<f32>(win.scale_factor());
                        (-delta.x, -delta.y)
                    }
                };
                if self.shift && x == 0. {
                    std::mem::swap(&mut x, &mut y);
                }
                self.update(&format!("wheel:{y},{x}"), true)
            }
            WindowEvent::CloseRequested => self.update("close-request", false),
            WindowEvent::RedrawRequested => {
                if let Err(error) = self.present() {
                    self.failure = Some(error);
                    el.exit();
                }
            }
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                win.request_redraw();
                let maximized = win.is_maximized();
                if maximized != self.maximized {
                    self.maximized = maximized;
                    self.update(if maximized { "maximized" } else { "restored" }, false)
                } else {
                    self.update("", false)
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                self.cursor = position.to_logical::<i32>(win.scale_factor()).into();
                self.pending_move = true;
            }
            WindowEvent::CursorLeft { .. } => {
                self.cursor = (-1, -1);
                self.update("move", true)
            }
            WindowEvent::MouseInput {
                state: ElementState::Released,
                button: MouseButton::Left,
                ..
            } => self.update("release", true),
            WindowEvent::Focused(active) => {
                if !active {
                    self.ctrl = false;
                    self.shift = false;
                }
                self.update(if active { "windowfocus" } else { "windowblur" }, false)
            }
            WindowEvent::MouseInput {
                state: ElementState::Pressed,
                button: MouseButton::Left,
                ..
            } => {
                if self.frameless && !win.is_maximized() {
                    use winit::window::ResizeDirection::*;
                    let (x, y) = self.cursor;
                    let s = win.inner_size().to_logical::<i32>(win.scale_factor());
                    let dir = match (x < 4, x >= s.width - 4, y < 4, y >= s.height - 4) {
                        (true, _, true, _) => Some(NorthWest),
                        (_, true, true, _) => Some(NorthEast),
                        (true, _, _, true) => Some(SouthWest),
                        (_, true, _, true) => Some(SouthEast),
                        (true, _, _, _) => Some(West),
                        (_, true, _, _) => Some(East),
                        (_, _, true, _) => Some(North),
                        (_, _, _, true) => Some(South),
                        _ => None,
                    };
                    if let Some(d) = dir {
                        let _ = win.drag_resize_window(d);
                        return;
                    }
                }
                self.update(if self.shift { "extend" } else { "" }, true)
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Released => {
                let name = match &event.logical_key {
                    Key::Character(ch) => ch.to_string(),
                    Key::Named(NamedKey::Space) => " ".to_string(),
                    Key::Named(k) => format!("{k:?}"),
                    _ => return,
                };
                self.update(&format!("keyup:{name}"), false);
            }
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                if self.ctrl {
                    if let Key::Character(ch) = &event.logical_key {
                        let key = match ch.to_lowercase().as_str() {
                            "a" => "all",
                            "c" => "copy",
                            "v" => "paste",
                            "x" => "cut",
                            "z" if self.shift => "redo",
                            "z" => "undo",
                            "y" => "redo",
                            _ => return,
                        };
                        if !event.repeat {
                            self.update(key, false)
                        }
                        return;
                    }
                }
                let code = match &event.logical_key {
                    Key::Named(NamedKey::ArrowUp) => "up",
                    Key::Named(NamedKey::ArrowDown) => "down",
                    Key::Named(NamedKey::Tab) => {
                        if self.shift {
                            "backtab"
                        } else {
                            "tab"
                        }
                    }
                    Key::Named(NamedKey::Enter) => "enter",
                    Key::Named(NamedKey::Space) => "space",
                    Key::Named(NamedKey::ArrowLeft) => "left",
                    Key::Named(NamedKey::ArrowRight) => "right",
                    Key::Named(NamedKey::Home) => "home",
                    Key::Named(NamedKey::End) => "end",
                    Key::Named(NamedKey::Escape) => "escape",
                    Key::Named(NamedKey::Backspace) => "backspace",
                    Key::Named(NamedKey::Delete) => "delete",
                    Key::Named(NamedKey::PageDown) => "pagedown",
                    Key::Named(NamedKey::PageUp) => "pageup",
                    _ => {
                        if !self.ctrl {
                            if let Some(s) = event.text {
                                if !s.chars().any(char::is_control) {
                                    self.update(&format!("text:{s}"), false)
                                }
                            }
                        }
                        return;
                    }
                };
                if self.shift && matches!(code, "left" | "right" | "up" | "down" | "home" | "end") {
                    self.update(&format!("shift:{code}"), false)
                } else {
                    self.update(code, false)
                }
            }
            _ => {}
        }
    }
}
pub fn run(
    tick: Box<Tick>,
    fonts: Rc<RefCell<FontSystem>>,
    semantics: crate::Semantics,
    commands: Rc<RefCell<Vec<String>>>,
    frameless: bool,
    initial: (u32, u32),
    title: String,
) -> Result<(), String> {
    let el = EventLoop::<User>::with_user_event()
        .build()
        .map_err(|e| e.to_string())?;
    let mut app = Desktop {
        title,
        commands,
        frameless,
        initial,
        closing: false,
        last_drag: None,
        maximized: false,
        shift: false,
        ctrl: false,
        semantics,
        #[cfg(feature = "accessibility")]
        proxy: el.create_proxy(),
        #[cfg(feature = "accessibility")]
        adapter: None,
        tick,
        failure: None,
        view: None,
        cache: SwashCache::new(),
        fonts,
        scene: Scene::default(),
        renderer: Renderer::default(),
        previous: vec![],
        cursor: (-1, -1),
        pending_move: false,
        occluded: false,
        ime_enabled: false,
        next: None,
    };
    el.run_app(&mut app).map_err(|e| e.to_string())?;
    if let Some(error) = app.failure {
        return Err(error);
    }
    Ok(())
}
