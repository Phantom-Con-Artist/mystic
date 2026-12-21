import postcss from "postcss";
import parse from "postcss-selector-parser";

// Compile selectors once. Unsupported conditions are skipped as a unit.
export function compile(source, frames = {}) {
  const rules = [];
  function walk(container, media = []) {
    for (const rule of container.nodes) {
      if (rule.type === "atrule") {
        if (rule.name === "keyframes") {
          const list = [];
          for (const stage of rule.nodes.filter((n) => n.type === "rule")) {
            const props = Object.fromEntries(
              stage.nodes
                .filter((n) => n.type === "decl")
                .map((n) => [n.prop, n.value]),
            );
            for (const s of stage.selectors)
              list.push([
                s === "from" ? 0 : s === "to" ? 1 : parseFloat(s) / 100,
                props,
              ]);
          }
          frames[rule.params] = list.sort((a, b) => a[0] - b[0]);
        }
        if (rule.name === "media" && rule.nodes) {
          const conditions = rule.params.split(/\s+and\s+/i).map((p) =>
            p
              .trim()
              .match(/^\((min|max)-(width|height):\s*([\d.]+)px\)$/i)
              ?.slice(1),
          );
          if (conditions.every(Boolean)) walk(rule, [...media, ...conditions]);
          else console.warn("Skipped media query", rule.params);
        }
        continue;
      }
      if (rule.type !== "rule") continue;
      const decls = rule.nodes
        .filter((n) => n.type === "decl")
        .map((d) => [d.prop, d.value, !!d.important]);
      for (const sel of parse().astSync(rule.selector).nodes) {
        const { parts, score, valid } = selector(sel);
        if (valid)
          rules.push({
            parts,
            score,
            decls,
            media,
            tag: parts.at(-1)[0].find((t) => t[0] === "tag")?.[1],
          });
        else console.warn("Unsupported selector", sel.toString());
      }
    }
  }
  walk(postcss.parse(source));
  return rules.sort(
    (a, b) =>
      a.score[0] - b.score[0] ||
      a.score[1] - b.score[1] ||
      a.score[2] - b.score[2],
  );
}

function selector(sel) {
  let score = [0, 0, 0],
    parts = [],
    tests = [],
    valid = true;
  for (const n of sel.nodes) {
    if (n.type === "combinator") {
      if (!["", ">", "+", "~"].includes(n.value.trim())) valid = false;
      parts.push([tests, n.value.trim()]);
      tests = [];
      continue;
    }
    if (n.type === "pseudo" && [":not", ":is", ":where"].includes(n.value)) {
      const alternatives = n.nodes.map(selector);
      if (!alternatives.length || !alternatives.every((p) => p.valid))
        valid = false;
      if (n.value !== ":where" && alternatives.length) {
        const max = alternatives
          .map((p) => p.score)
          .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
        score = score.map((v, i) => v + max[i]);
      }
      tests.push(["group", n.value, alternatives.map((p) => p.parts)]);
      continue;
    }
    if (n.type === "pseudo" && n.value === ":nth-child") {
      score[1]++;
      tests.push(["nth", n.toString().slice(11, -1).replace(/\s/g, "")]);
      continue;
    }
    if (n.type === "universal") continue;
    if (n.type === "id") score[0]++;
    else if (n.type === "tag") score[2]++;
    else if (
      ["class", "attribute"].includes(n.type) ||
      (n.type === "pseudo" &&
        [
          ":root",
          ":empty",
          ":enabled",
          ":focus-within",
          ":only-child",
          ":read-only",
          ":placeholder-shown",
          ":focus",
          ":hover",
          ":active",
          ":focus-visible",
          ":disabled",
          ":checked",
          ":required",
          ":valid",
          ":invalid",
          ":first-child",
          ":last-child",
        ].includes(n.value))
    )
      score[1]++;
    else valid = false;
    if (
      n.type === "attribute" &&
      n.operator &&
      !["=", "~=", "^=", "$=", "*=", "|="].includes(n.operator)
    )
      valid = false;
    tests.push([n.type, n.value, n.attribute, n.operator]);
  }
  parts.push([tests, ""]);
  return { parts, score, valid };
}
