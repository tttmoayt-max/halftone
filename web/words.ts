// Turns an answer's Markdown into safe HTML, with colored code.
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Marked } from "marked";

DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); }
});
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const marked = new Marked({ gfm: true, breaks: true, renderer: {
  code: ({ text, lang }) => `<pre data-lang="${esc((lang ?? "").split(/\s/)[0])}"><code>${esc(text)}</code></pre>`,
} });

/** Coloring is slow, and while an answer arrives the same code is drawn again and again, so keep what's been done. */
const done = new Map<string, string>();
/** Colored code, as HTML. Everything in it that came from the code is escaped. */
export function color(code: string, language = ""): string {
  const id = `${language}\n${code}`, known = done.get(id);
  if (known !== undefined) return known;
  const html = code.length < 60_000 && hljs.getLanguage(language) ? hljs.highlight(code, { language, ignoreIllegals: true }).value : esc(code);
  if (done.size > 200) done.clear();
  done.set(id, html);
  return html;
}

// No forms, styles or remote pictures: an answer may include text from any website.
export function render(md: string): string {
  const safe = DOMPurify.sanitize(marked.parse(md, { async: false }), {
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "img", "svg", "video", "audio"], FORBID_ATTR: ["style", "class", "id"],
  });
  if (!safe.includes("<pre")) return safe;
  const page = document.createElement("template");
  page.innerHTML = safe;
  for (const pre of page.content.querySelectorAll("pre")) {
    const code = pre.querySelector("code"), lang = pre.dataset.lang ?? "";
    if (!code) continue;
    code.innerHTML = color((code.textContent ?? "").replace(/\n$/, ""), lang.toLowerCase());
    const box = document.createElement("div"), head = document.createElement("div"), copy = document.createElement("button");
    box.className = "code"; head.className = "code-head"; copy.className = "copy-code link"; copy.type = "button"; copy.textContent = "Copy";
    head.append(lang || "code", copy);
    pre.replaceWith(box);
    box.append(head, pre);
  }
  return page.innerHTML;
}
/** For the Copy buttons inside answers, which are plain HTML. */
export function copyCode(e: MouseEvent) {
  const b = (e.target as Element).closest?.(".copy-code");
  if (!b) return;
  void navigator.clipboard.writeText(b.closest(".code")?.querySelector("pre")?.textContent ?? "").then(() => { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1500); });
}
