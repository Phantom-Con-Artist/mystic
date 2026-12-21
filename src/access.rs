use accesskit::{Action, Node, NodeId, Rect, Role, Tree, TreeUpdate};
pub fn tree(items: &[crate::layout::Semantic], scale: f64) -> TreeUpdate {
    let root = NodeId(0);
    let mut window = Node::new(Role::Window);
    window.set_label("Mystic");
    let mut focus = root;
    let mut nodes = vec![];
    for item in items {
        let id = NodeId(item.id.into());
        let role = match item.kind.as_str() {
            "input" => Role::TextInput,
            "textarea" => Role::MultilineTextInput,
            "button" => Role::Button,
            "a" => Role::Link,
            "checkbox" => Role::CheckBox,
            "select" => Role::ComboBox,
            "range" => Role::Slider,
            "radio" => Role::RadioButton,
            "img" => Role::Image,
            _ => Role::Label,
        };
        let mut n = Node::new(role);
        let [x, y, w, h] = item.rect.map(|v| v as f64 * scale);
        n.set_bounds(Rect {
            x0: x,
            y0: y,
            x1: x + w,
            y1: y + h,
        });
        if role == Role::Label {
            n.set_value(item.label.clone())
        } else {
            n.set_label(item.label.clone())
        }
        if matches!(
            role,
            Role::TextInput | Role::MultilineTextInput | Role::ComboBox | Role::Slider
        ) {
            n.set_value(item.value.clone())
        }
        if matches!(role, Role::CheckBox | Role::RadioButton) {
            n.set_toggled(accesskit::Toggled::from(item.value == "on"));
        }
        if item.disabled {
            n.set_disabled()
        } else if matches!(
            role,
            Role::Link
                | Role::ComboBox
                | Role::Slider
                | Role::CheckBox
                | Role::RadioButton
                | Role::Button
                | Role::TextInput
                | Role::MultilineTextInput
        ) {
            n.add_action(Action::Focus);
            if matches!(
                role,
                Role::Button | Role::ComboBox | Role::Link | Role::CheckBox | Role::RadioButton
            ) {
                n.add_action(Action::Click)
            }
        }
        if item.focused {
            focus = id
        }
        window.push_child(id);
        nodes.push((id, n))
    }
    nodes.insert(0, (root, window));
    TreeUpdate {
        nodes,
        tree: Some(Tree::new(root)),
        focus,
    }
}
#[test]
fn accessible_control() {
    let field = crate::layout::Semantic {
        id: 12,
        kind: "input".into(),
        label: "Search".into(),
        value: "Lake".into(),
        rect: [2., 3., 100., 24.],
        focused: true,
        disabled: false,
    };
    let update = tree(&[field], 2.);
    assert_eq!(update.focus, NodeId(12));
    let n = &update.nodes[1].1;
    assert_eq!(n.role(), Role::TextInput);
    assert_eq!(n.label(), Some("Search"));
    assert_eq!(n.value(), Some("Lake"));
    assert!(n.supports_action(Action::Focus));
    assert_eq!(n.bounds().unwrap().x1, 204.);
}
