import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/agent/markdown.js";

describe("renderMarkdown", () => {
  it("escapes HTML everywhere, including inside code", () => {
    const html = renderMarkdown('<script>alert("x")</script> and `<b>` and **<img src=x>**');
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("<code>&lt;b&gt;</code>");
    expect(html).toContain("<strong>&lt;img src=x&gt;</strong>");
  });

  it("renders bold, code and italic, but not bold inside code", () => {
    expect(renderMarkdown("Turn `a**b**` **on** (now _empty_)")).toBe(
      "<p>Turn <code>a**b**</code> <strong>on</strong> (now <em>empty</em>)</p>",
    );
    expect(renderMarkdown("snake_case_name stays")).toBe("<p>snake_case_name stays</p>");
  });

  it("nests bullets by two spaces and closes lists", () => {
    const html = renderMarkdown(["- Turn `x` on", "  - Affects: everyone", "  - Refs: none", "- Delete `y`", "", "After"].join("\n"));
    expect(html).toBe(
      "<ul><li>Turn <code>x</code> on<ul><li>Affects: everyone</li><li>Refs: none</li></ul></li><li>Delete <code>y</code></li></ul><p>After</p>",
    );
  });

  it("handles a jump of several levels without unbalanced tags", () => {
    const html = renderMarkdown("      - deep\n- top");
    expect(html.match(/<ul>/g)?.length).toBe(html.match(/<\/ul>/g)?.length);
  });

  it("renders headings and paragraphs", () => {
    expect(renderMarkdown("# Title\nline one\nline two\n\nnext")).toBe("<h3>Title</h3><p>line one<br>line two</p><p>next</p>");
  });
});
