import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type Inline } from "./markdown-model";

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text": return <Fragment key={i}>{node.text}</Fragment>;
      case "code": return <code key={i} className="rounded bg-muted px-1 text-[0.85em]">{node.text}</code>;
      case "strong": return <strong key={i}>{inline(node.children)}</strong>;
      case "em": return <em key={i}>{inline(node.children)}</em>;
      case "link": {
        const external = /^(https?:|mailto:)/i.test(node.href);
        return <a key={i} href={node.href} {...(external && { target: "_blank", rel: "noopener noreferrer" })}>{inline(node.children)}</a>;
      }
    }
  });
}

/** Renders policy Markdown as elements. Raw HTML stays visible as text. */
export function Markdown({ text, empty = "No policy text yet." }: { text: string; empty?: string }) {
  const blocks = parseMarkdown(text);
  if (!blocks.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return <div className="policy-markdown grid gap-2 text-sm leading-relaxed" data-policy-markdown="">
    {blocks.map((block, i) => {
      switch (block.type) {
        case "heading": {
          const Tag = (["h3", "h4", "h5", "h6"] as const)[block.level - 1];
          return <Tag key={i} className="!mb-0 !mt-2 font-semibold">{inline(block.children)}</Tag>;
        }
        case "paragraph": return <p key={i} className="!m-0">{inline(block.children)}</p>;
        case "list": {
          const List = block.ordered ? "ol" : "ul";
          return <List key={i} className={"!m-0 grid gap-1 pl-5 " + (block.ordered ? "list-decimal" : "list-disc")}>
            {block.items.map((item, j) => <li key={j}>{inline(item)}</li>)}
          </List>;
        }
        case "quote": return <blockquote key={i} className="!m-0 border-l-4 border-border pl-3 text-muted-foreground">{inline(block.children)}</blockquote>;
        case "code": return <pre key={i} className="!m-0 overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{block.text}</code></pre>;
        case "rule": return <hr key={i} className="border-border" />;
      }
    })}
  </div>;
}
