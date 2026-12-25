'use client';

import React from 'react';

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-inherit">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded bg-[#f3efe7] px-1.5 py-0.5 font-mono text-[12px] text-[#171614]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

export function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;

  const flushList = (key: string) => {
    if (!listItems) return;
    const Tag = listItems.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag
        key={key}
        className={`my-1.5 space-y-1 pl-5 ${listItems.ordered ? 'list-decimal' : 'list-disc'}`}
      >
        {listItems.items.map((item, idx) => (
          <li key={`${key}-${idx}`} className="leading-relaxed">
            {renderInline(item, `${key}-${idx}`)}
          </li>
        ))}
      </Tag>,
    );
    listItems = null;
  };

  lines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${i}`);
      return;
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
    const numMatch = /^\d+[.)]\s+(.+)$/.exec(line);

    if (bulletMatch) {
      if (listItems && listItems.ordered) flushList(`list-${i}`);
      if (!listItems) listItems = { ordered: false, items: [] };
      listItems.items.push(bulletMatch[1]!);
      return;
    }

    if (numMatch) {
      if (listItems && !listItems.ordered) flushList(`list-${i}`);
      if (!listItems) listItems = { ordered: true, items: [] };
      listItems.items.push(numMatch[1]!);
      return;
    }

    flushList(`list-${i}`);
    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed [&:not(:first-child)]:mt-1.5">
        {renderInline(line, `p-${i}`)}
      </p>,
    );
  });

  flushList('list-end');

  return <div className="text-sm">{blocks}</div>;
}
