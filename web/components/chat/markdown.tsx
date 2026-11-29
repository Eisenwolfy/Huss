import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-chat text-[0.9375rem]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children: label, href }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {label}
            </a>
          ),
        }}
      >
        {withoutSourceIds(children)}
      </ReactMarkdown>
    </div>
  );
}

export function withoutSourceIds(text: string) {
  return text.replace(/\s*[([]\s*(?:source\s+)?page:\d+(?:\s*,\s*page:\d+)*\s*[)\]]/gi, "");
}
