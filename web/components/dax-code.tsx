'use client';
export function DaxCode({ code }: { code: string }) {
  const parts = code.split(
    /(--[^\r\n]*|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z_0-9]*\b)/g,
  );
  return (
    <code>
      {parts.map((part, i) => {
        const kind = /^(--|\/\/|\/\*)/.test(part)
          ? 'comment'
          : part.startsWith('"')
            ? 'string'
            : /^[[']/.test(part)
              ? 'reference'
              : /^\d/.test(part)
                ? 'number'
                : /^(VAR|RETURN|IN|NOT|TRUE|FALSE|AND|OR)$/i.test(part) ||
                    /^\s*\(/.test(parts[i + 1] ?? '')
                  ? 'keyword'
                  : '';
        return (
          <span key={i} className={kind ? 'dax-' + kind : undefined}>
            {part}
          </span>
        );
      })}
    </code>
  );
}
