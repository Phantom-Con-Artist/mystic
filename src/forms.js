const proto = Node.prototype;
const define = (key, get, set) =>
  Object.defineProperty(proto, key, { get, set, configurable: true });
for (const key of [
  "min",
  "max",
  "step",
  "pattern",
  "accept",
  "htmlFor",
  "minLength",
  "maxLength",
]) {
  const k = key === "htmlFor" ? "for" : key.toLowerCase();
  define(
    key,
    function () {
      return this.attrs[k] ?? "";
    },
    function (v) {
      this.setAttribute(k, v);
    },
  );
}
for (const key of [
  "multiple",
  "noValidate",
  "formNoValidate",
  "defaultSelected",
]) {
  const k = key === "defaultSelected" ? "selected" : key.toLowerCase();
  define(
    key,
    function () {
      return this.hasAttribute(k);
    },
    function (v) {
      this.toggleAttribute(k, !!v);
    },
  );
}
define("options", function () {
  return this.querySelectorAll("option");
});
define("selectedOptions", function () {
  return this.options.filter((o) => o.selected);
});
define(
  "selectedIndex",
  function () {
    return this.options.findIndex((o) => o.selected);
  },
  function (v) {
    this.options.forEach((o, i) => (o._selected = i === Number(v)));
    invalidateDOM();
  },
);
define(
  "selected",
  function () {
    if (this._selected != null) return this._selected;
    const s = this.closest("select");
    if (!s || s.multiple) return this.defaultSelected;
    const options = s.options;
    if (options.some((o) => o._selected)) return false;
    return (
      (options.findLast((o) => o.defaultSelected) ??
        options.find((o) => !o.disabled)) === this
    );
  },
  function (v) {
    const s = this.closest("select");
    if (v && s && !s.multiple) for (const o of s.options) o._selected = false;
    this._selected = !!v;
    invalidateDOM();
  },
);
const range = (n) => {
  const min = n.min === "" ? 0 : Number(n.min),
    max = Math.max(min, n.max === "" ? 100 : Number(n.max)),
    step = Number(n.step) > 0 ? Number(n.step) : 1;
  return { min, max, step };
};
function normalize(n, v) {
  const { min, max, step } = range(n);
  const num = Number.isFinite(+v) && v !== "" ? +v : (min + max) / 2;
  const snap =
    n.step === "any" ? num : min + Math.round((num - min) / step) * step;
  return String(+Math.min(max, Math.max(min, snap)).toPrecision(12));
}
const value = Object.getOwnPropertyDescriptor(proto, "value");
define(
  "value",
  function () {
    if (this.localName === "select")
      return this.selectedOptions[0]?.value ?? "";
    if (this.localName === "option")
      return this._value ?? this.attrs.value ?? this.textContent.trim();
    const v = value.get.call(this);
    return this.type === "range" ? normalize(this, v) : v;
  },
  function (v) {
    if (this.localName === "select") {
      this.selectedIndex = this.options.findIndex((o) => o.value === String(v));
      return;
    }
    value.set.call(this, this.type === "range" ? normalize(this, v) : v);
  },
);
define(
  "valueAsNumber",
  function () {
    return this.value === ""
      ? NaN
      : this.type === "date"
        ? Date.parse(this.value)
        : Number(this.value);
  },
  function (v) {
    this.value = Number.isFinite(v)
      ? this.type === "date"
        ? new Date(v).toISOString().slice(0, 10)
        : String(v)
      : "";
  },
);
define(
  "valueAsDate",
  function () {
    return this.type === "date" && Number.isFinite(this.valueAsNumber)
      ? new Date(this.valueAsNumber)
      : null;
  },
  function (v) {
    this.valueAsNumber = v?.getTime() ?? NaN;
  },
);
define("willValidate", function () {
  return (
    !this.disabled &&
    !this.readOnly &&
    ["input", "textarea", "select"].includes(this.localName) &&
    !["reset", "submit", "button", "hidden"].includes(this.type)
  );
});
function validity(n) {
  const state = { customError: !!n._error },
    v = n.value;
  if (n.required) {
    state.valueMissing =
      n.type === "radio" && n.name
        ? ![...(n.form || document).querySelectorAll("input")].some(
            (o) =>
              o.type === "radio" &&
              o.name === n.name &&
              o.checked &&
              !o.disabled,
          )
        : ["radio", "checkbox"].includes(n.type)
          ? !n.checked
          : !v;
  }
  if (v) {
    state.tooShort = n.minLength !== "" && v.length < +n.minLength;
    state.tooLong = n.maxLength !== "" && v.length > +n.maxLength;
    if (n.pattern)
      try {
        state.patternMismatch = !new RegExp(
          "^(?:" + n.pattern + ")$",
          "u",
        ).test(v);
      } catch {}
    if (n.type === "email")
      state.typeMismatch = (n.multiple ? v.split(",") : [v]).some(
        (s) => !/^\S+@[^\s@]+$/.test(s.trim()) || s.split("@").length !== 2,
      );
    if (n.type === "url") state.typeMismatch = !URL.canParse(v);
    if (["range", "number", "date"].includes(n.type)) {
      const date = n.type === "date",
        a = n.valueAsNumber;
      const min = date ? Date.parse(n.min) : +n.min,
        max = date ? Date.parse(n.max) : +n.max;
      state.badInput =
        !Number.isFinite(a) ||
        (date &&
          (!/^\d{4}-\d\d-\d\d$/.test(v) ||
            new Date(a).toISOString().slice(0, 10) !== v));
      state.rangeUnderflow = n.min !== "" && a < min;
      state.rangeOverflow = n.max !== "" && a > max;
      const diff = (a - (min || 0)) / ((+n.step || 1) * (date ? 86400000 : 1));
      state.stepMismatch =
        n.step !== "any" && Math.abs(diff - Math.round(diff)) > 1e-8;
    }
    if (n.type === "color") state.badInput = !/^#[a-f0-9]{6}$/i.test(v);
  }
  state.valid = !Object.values(state).some(Boolean);
  return state;
}
define("validity", function () {
  return validity(this);
});
define("validationMessage", function () {
  return !this.willValidate || this.validity.valid
    ? ""
    : this._error || "Please enter a valid value.";
});
function validate(n, report) {
  let first = null;
  for (const field of n.localName === "form" ? n.elements : [n]) {
    if (field.willValidate && !field.validity.valid) {
      const uncancelled = activate(field, "invalid");
      if (!first) first = { field, uncancelled };
    }
  }
  if (first && report && first.uncancelled) first.field.focus();
  return !first;
}
Object.assign(proto, {
  checkValidity() {
    return validate(this, false);
  },
  reportValidity() {
    return validate(this, true);
  },
  setCustomValidity(msg) {
    this._error = String(msg);
    invalidateControl(this);
  },
  reset() {
    if (!activate(this, "reset")) return;
    for (const field of this.elements) {
      field._value = field._checked = field.caret = field.anchor = undefined;
      field.past = [];
      field.future = [];
      if (field.localName === "select")
        for (const o of field.options) o._selected = undefined;
    }
    invalidateDOM();
  },
  stepUp(count = 1) {
    const date = this.type === "date",
      unit = date ? 86400000 : 1;
    const bound = (v, f) => (v === "" ? f : date ? Date.parse(v) : Number(v));
    const next = (this.valueAsNumber || 0) + count * (+this.step || 1) * unit;
    this.valueAsNumber = +Math.min(
      bound(this.max, Infinity),
      Math.max(bound(this.min, -Infinity), next),
    ).toPrecision(12);
  },
  stepDown(count = 1) {
    this.stepUp(-count);
  },
});
function notify(n, change = true) {
  activate(n, "input");
  if (change) activate(n, "change");
  invalidateControl(n);
}
function choose(s, option) {
  if (!option || option.disabled || s.disabled) return;
  const old = s.selectedIndex;
  option.selected = s.multiple ? !option.selected : true;
  s._expanded = false;
  s.focus();
  if (old !== s.selectedIndex || s.multiple) notify(s);
  invalidateDOM();
}
window.formClick = (n) => {
  if (n.localName === "select") {
    n._expanded = !n._expanded;
    invalidateDOM();
  }
  if (n.localName === "option") {
    const s = n.closest("select");
    if (s) choose(s, n);
  }
  if (n.type === "reset") n.form?.reset();
  if (n.localName === "input" && n.type === "submit" && n.form)
    n.form.requestSubmit(n);
  if (n.localName === "label") {
    const target = n.htmlFor
      ? document.getElementById(n.htmlFor)
      : n.querySelector("input,textarea,select");
    if (target && target !== n && !target.disabled) {
      target.focus();
      if (["radio", "checkbox"].includes(target.type)) target.click();
    }
  }
};
window.formKey = (n, key) => {
  if (!n) return false;
  const delta = { up: 1, down: -1, right: 1, left: -1 }[key];
  if (n.localName === "select") {
    if (key === "escape" && n._expanded) {
      n._expanded = false;
      invalidateDOM();
      return true;
    }
    if (delta || key === "home" || key === "end" || key.startsWith("text:")) {
      const list = n.options.filter((o) => !o.disabled),
        i = list.findIndex((o) => o.selected);
      const dir = key === "down" || key === "right" ? 1 : -1;
      choose(
        n,
        key.startsWith("text:")
          ? list.find((o) =>
              o.textContent
                .toLowerCase()
                .startsWith(key.slice(5).toLowerCase()),
            )
          : key === "home"
            ? list[0]
            : key === "end"
              ? list.at(-1)
              : list[Math.min(list.length - 1, Math.max(0, i + dir))],
      );
      return true;
    }
  }
  if (
    ((n.type === "range" && delta) ||
      (["number", "date"].includes(n.type) && ["up", "down"].includes(key))) &&
    !n.readOnly
  ) {
    const old = n.value;
    n.stepUp(delta);
    if (old !== n.value) notify(n);
    return true;
  }
  return false;
};
window.sliderMove = (b, x) => {
  const n = b.n,
    { min, max } = range(n);
  const v = normalize(
    n,
    min + ((max - min) * (x - b.x - 8)) / Math.max(1, b.w - 16),
  );
  if (v !== n.value) {
    n._value = v;
    notify(n, false);
  }
};
window.formStyle = (n, style) => {
  if (n.localName === "select") {
    style.choice =
      n.selectedOptions.map((o) => o.textContent).join(", ") || "Select";
    style.controlValue = n.value;
    style.paddingTop = "36";
    style.borderWidth ??= "1";
    style.borderColor ??= "#9cafa9";
    style.backgroundColor ??= "white";
    if (n._expanded || n.multiple) {
      style.maxHeight ??= "210";
      style.overflowY = "auto";
    }
  }
  if (n.localName === "option") {
    style.paddingLeft ??= "10";
    style.paddingTop ??= "4";
    style.paddingBottom ??= "4";
    style.backgroundColor ??= n.selected ? "#d3eae1" : "white";
  }
  if (n.type === "range") {
    const { min, max } = range(n);
    style.slider = String((+n.value - min) / (max - min || 1));
    style.controlValue = n.value;
    style.height ??= "32";
  }
  if (
    n.localName === "input" &&
    ["submit", "reset", "button"].includes(n.type)
  ) {
    style.choice = n.value || n.type;
    style.height ??= "36";
    style.backgroundColor ??= "#e2e8e5";
  }
};
