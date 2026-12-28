// The code editor, which is CodeMirror. It is in a shadow root, because the page's policy allows no style that a script adds to the page.
import { indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { linter, lintGutter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";

/** Marks the first place where the code can't be read. */
const mistakes = linter((view) => {
  const found = [];
  syntaxTree(view.state).iterate({
    enter({ type, from, to }) {
      if (found.length) return false;
      if (type.isError) found.push({ from: Math.min(from, Math.max(0, view.state.doc.length - 1)), to: Math.max(to, Math.min(from + 1, view.state.doc.length)), severity: "error", message: "The code can't be read from here on" });
    },
  });
  return found;
});
const script = () => ({ name: "JavaScript", with: [javascript(), mistakes, lintGutter()] });
const KINDS = {
  js: script,
  mjs: script,
  html: () => ({ name: "HTML", with: [html()] }),
  svg: () => ({ name: "SVG", with: [html()] }),
  css: () => ({ name: "CSS", with: [css(), mistakes, lintGutter()] }),
  json: () => ({ name: "JSON", with: [json(), linter(jsonParseLinter()), lintGutter()] }),
  md: () => ({ name: "Markdown", with: [markdown()] }),
};
const kindOf = (path) => (KINDS[path.split(".").pop().toLowerCase()] ?? (() => ({ name: "Text", with: [] })))();

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.tagName, t.heading], color: "var(--indigo)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue, t.link, t.url], color: "var(--string)" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: "var(--number)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.attributeName, t.definition(t.propertyName)], color: "var(--madder)" },
  { tag: [t.comment, t.meta], color: "var(--faint)" },
  { tag: t.heading, fontWeight: "bold" },
  { tag: t.invalid, color: "var(--madder)" },
]);
const look = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--cloth)", color: "var(--ink)", fontSize: "var(--code-size, 14px)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace', lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--ink)", padding: "8px 0" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-gutters": { backgroundColor: "var(--cloth)", color: "var(--faint)", border: "0" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--line-here)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "var(--selection)" },
  ".cm-searchMatch": { backgroundColor: "var(--found)" },
  ".cm-panels, .cm-tooltip": { backgroundColor: "var(--side)", color: "var(--ink)", borderColor: "var(--line)" },
  ".cm-textfield, .cm-button": { backgroundColor: "var(--cloth)", backgroundImage: "none", color: "var(--ink)", border: "1px solid var(--faint)", borderRadius: "4px", fontSize: "14px" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--indigo)", color: "var(--on-indigo)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--side)", color: "var(--faint)", borderColor: "var(--line)" },
});

/** The one part that differs. So the cursor and the undo steps of the rest stay. */
function difference(before, after) {
  let from = 0,
    end = 0;
  const most = Math.min(before.length, after.length);
  while (from < most && before[from] === after[from]) from++;
  while (end < most - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

/** `changed(path, text)` hears what someone types, and `moved({ line, column, kind })` where they are. */
export function makeEditor(place, { changed, moved, canEdit }) {
  const root = place.attachShadow({ mode: "open" }),
    scrolled = new Map(),
    states = new Map(); // path -> how the editor was left: the text, the cursor and what can be undone.
  let path = null,
    taking = false;
  const view = new EditorView({ parent: root, root });
  view.dom.hidden = true;
  const stateFor = (at, text) => {
    const { name, with: extensions } = kindOf(at);
    return EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        syntaxHighlighting(colours),
        look,
        extensions,
        EditorState.readOnly.of(!canEdit(at)),
        EditorView.contentAttributes.of({ "aria-label": at }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !taking) changed(path, update.state.doc.toString());
          if (update.docChanged || update.selectionSet) tell(name);
        }),
      ],
    });
  };
  const tell = (kind) => {
    const { head } = view.state.selection.main,
      line = view.state.doc.lineAt(head);
    moved({ line: line.number, column: head - line.from + 1, kind });
  };
  return {
    /** Shows a file. With null, it shows none. */
    show(next, text) {
      if (next === path && next !== null) return;
      if (path !== null && states.has(path)) {
        states.set(path, view.state);
        scrolled.set(path, view.scrollSnapshot());
      }
      path = next;
      view.dom.hidden = next === null;
      if (next === null) return;
      if (!states.has(next)) states.set(next, stateFor(next, text));
      view.setState(states.get(next));
      view.scrollDOM.scrollTo(0, 0); // Or it stays where the file before was.
      if (scrolled.has(next)) view.dispatch({ effects: scrolled.get(next) });
      tell(kindOf(next).name);
    },
    /** Another text for a file, which nobody typed here. */
    put(at, text) {
      const state = at === path ? view.state : states.get(at);
      if (!state || state.doc.toString() === text) return;
      const changes = { changes: difference(state.doc.toString(), text) };
      scrolled.delete(at);
      if (at !== path) return void states.set(at, state.update(changes).state);
      taking = true;
      view.dispatch(changes);
      taking = false;
    },
    forget(at) {
      states.delete(at);
      scrolled.delete(at);
      if (at === path) this.show(null);
    },
    focus() {
      const { scrollLeft, scrollTop } = view.scrollDOM;
      view.focus(); // CodeMirror goes back to where it last heard a scroll, which can be in the file before.
      view.scrollDOM.scrollTo(scrollLeft, scrollTop);
    },
  };
}
