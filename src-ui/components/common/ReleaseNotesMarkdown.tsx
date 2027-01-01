// ============================================================================
// File: ReleaseNotesMarkdown.tsx
// Description: Safe, zero-dependency React Markdown subset renderer for
//              in-app release notes (headings, bullets, bold, inline code)
//              with zero raw HTML injection surface.
// ============================================================================

import React from "react";

interface ReleaseNotesMarkdownProps {
  content: string;
}

type BlockNode =
  | { type: "heading"; text: string }
  | { type: "list"; items: string[] }
  | { type: "paragraph"; text: string };

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`)/g;

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN_RE);
  return parts.filter(Boolean).map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong
          key={idx}
          className="font-semibold text-zinc-900 dark:text-zinc-100"
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-zinc-200/75 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseBlocks(raw: string): BlockNode[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let listItems: string[] = [];
  let paragraphLines: string[] = [];

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: "list", items: listItems });
      listItems = [];
    }
  };

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({ type: "paragraph", text: paragraphLines.join(" ") });
      paragraphLines = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      flushParagraph();
      continue;
    }

    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      flushList();
      flushParagraph();
      blocks.push({ type: "heading", text: headingMatch[1].trim() });
      continue;
    }

    const bulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushList();
  flushParagraph();
  return blocks;
}

// ----------------------------------------------------------------------------
// 1. ReleaseNotesMarkdown
// - Renders curated release notes Markdown into spaced, accessible JSX blocks.
// ----------------------------------------------------------------------------
export const ReleaseNotesMarkdown: React.FC<ReleaseNotesMarkdownProps> = ({ content }) => {
  const blocks = parseBlocks(content);
  if (blocks.length === 0) return null;

  return (
    <div className="flex flex-col gap-3 text-xs text-zinc-700 dark:text-zinc-300 leading-[1.65]">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          return (
            <h4
              key={idx}
              className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 pt-1 first:pt-0 -mb-1"
            >
              {renderInline(block.text)}
            </h4>
          );
        }

        if (block.type === "list") {
          return (
            <ul key={idx} className="flex flex-col gap-2">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-zinc-400 dark:bg-zinc-500 shrink-0 mt-[7px]"
                  />
                  <span className="min-w-0 flex-1 break-words">{renderInline(item)}</span>
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={idx} className="break-words">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
};
