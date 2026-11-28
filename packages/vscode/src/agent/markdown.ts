/** HTML-escape text for a webview. */
export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** `code`, **bold** and _italic_ on one escaped line. Code spans are left alone. */
function inline(text: string): string {
  return escapeHtml(text)
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 1
        ? `<code>${part.slice(1, -1)}</code>`
        : part.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])_([^_\s][^_]*?)_(?=$|[\s).,;:])/g, "$1<em>$2</em>"),
    )
    .join("");
}

/**
 * Minimal, safe markdown for plan previews: escapes all HTML, then handles `code`, **bold**,
 * _italic_, `#` headings, paragraphs and `- ` bullets nested by two spaces.
 */
export function renderMarkdown(md: string): string {
  const out: string[] = [];
  let depth = 0; // open <ul> levels
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join("<br>")}</p>`);
    para = [];
  };
  const closeLists = (to: number) => {
    for (; depth > to; depth--) out.push("</li></ul>");
  };

  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = /^( *)[-*] (.*)$/.exec(line);
    if (bullet) {
      flushPara();
      const level = Math.min(Math.floor(bullet[1]!.length / 2) + 1, depth + 1);
      if (level > depth) {
        out.push("<ul><li>");
        depth = level;
      } else {
        closeLists(level);
        out.push("</li><li>");
      }
      out.push(inline(bullet[2]!));
      continue;
    }
    closeLists(0);
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      flushPara();
      const n = heading[1]!.length + 2; // # → h3, so it sits under the panel title
      out.push(`<h${n}>${inline(heading[2]!)}</h${n}>`);
    } else if (!line.trim()) {
      flushPara();
    } else {
      para.push(inline(line.trim()));
    }
  }
  flushPara();
  closeLists(0);
  return out.join("");
}
