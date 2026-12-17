import { tx } from "@/platform/i18n";
import { fileHref, pathLink, type PathLink } from "./conversation";
import styles from "./Session.module.css";

// Quoted HTML, plugin output and transient Mermaid nodes cannot forge a local destination.
const links = new WeakMap<Element, PathLink>();

export function transcriptLink(target: Element): PathLink | undefined {
  const node = target.closest("[data-chat-path]");
  return node ? links.get(node) : undefined;
}

function mark(node: HTMLElement, link: PathLink, parent = false) {
  const label = parent ? tx`Reveal parent folder: ${link.path}` : tx`Open ${link.path}`;
  links.set(node, link);
  node.classList.add(styles.fileLink!);
  node.tabIndex = 0;
  node.setAttribute("role", "link");
  node.setAttribute("aria-label", label);
  node.removeAttribute("title");
  node.dataset.chatPath = "";
  node.dataset.tooltip = label;
  node.dataset.tooltipVerbatim = "";
  node.dataset.tooltipFocus = "";
}

function span(text: string, link: PathLink, parent = false) {
  const node = document.createElement("span");
  node.textContent = text;
  mark(node, link, parent);
  return node;
}

function inlineCode(code: HTMLElement, cwd: string) {
  if (code.closest("pre, a, button, [data-mermaid]") || code.childElementCount) return;
  const text = code.textContent ?? "";
  // A template is not a unique destination. Link *only* its literal parent, never a guessed child.
  const template = /[\\/]<[\w-]+>(?:[\\/]|$)/.exec(text);
  if (template) {
    const prefix = text.slice(0, template.index + 1);
    const parent = pathLink(prefix, cwd);
    if (parent) code.replaceChildren(span(prefix, parent, true), text.slice(prefix.length));
    return;
  }
  const link = pathLink(text, cwd);
  if (link) mark(code, link);
}

// Keep punctuation and quotes in the surrounding text. No URI scanning inside larger tokens.
const WORD = /(?:^|[\s(\[{])(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"'<>()[\]{}]+))/gu;

function prose(node: Text, cwd: string) {
  const text = node.data;
  if (!/[.\\/]/.test(text)) return;
  const pieces: (Node | string)[] = [];
  let end = 0;
  for (const match of text.matchAll(WORD)) {
    if (match[0].length > 4100) continue;
    const value = match[1] ?? match[2] ?? match[3]!.replace(/[.,;:!?]+$/, "");
    // Bare words like "example.com" are usually not files. A quoted or
    // inline-code name, an absolute path, or a relative directory makes intent clearer.
    if (!value) continue;
    if (match[3] && !/[\\/]/.test(value) && !/\.(?:md|txt|json|tsx?|jsx?|rs|py|mp4|png|jpg|pdf)(?:[:#]|$)/i.test(value)) continue;
    const link = pathLink(value, cwd);
    if (!link) continue;
    const start = match.index + match[0].indexOf(value);
    pieces.push(text.slice(end, start), span(value, link));
    end = start + value.length;
  }
  if (pieces.length) node.replaceWith(...pieces, text.slice(end));
}

/** Pure DOM decoration after sanitization. Don't scan or read the filesystem as text streams. */
export function markTranscriptPaths(root: HTMLElement, cwd: string) {
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = anchor.getAttribute("href")!;
    if (/^https?:/i.test(href)) continue;
    // Don't let WebKit follow local, unsupported or malformed URLs on middle-click.
    anchor.removeAttribute("href");
    const link = fileHref(href, cwd);
    if (link && !anchor.closest("pre, button, [data-mermaid]")) mark(anchor, link);
  }
  for (const code of root.querySelectorAll<HTMLElement>("code")) inlineCode(code, cwd);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && !node.parentElement?.closest("pre, code, a, button, kbd, samp, [data-mermaid]"))
      nodes.push(node);
  }
  for (const node of nodes) prose(node, cwd);
}
