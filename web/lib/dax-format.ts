/** Lays out a DAX expression for reading, ignoring the original line breaks: a call or `{…}` list that doesn't
 *  fit on its line puts each argument on its own indented line, and VAR / RETURN start new lines. Only
 *  whitespace moves, plus the separator after an argument that ends in a line comment, which goes before the
 *  comment so the comment can't swallow it. Unbalanced brackets leave the expression as written. */

type Token = { text: string; kind: 'space' | 'open' | 'close' | 'comma' | 'comment' | 'word' };
type Group = { open: '(' | '{'; args: Node[][] };
type Node = Token | Group;

const TOKEN =
  /(--[^\r\n]*|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|\s+|[(){},]|[^\s(){},"'[/-]+|[/-])/g;
const INDENT = '    ';
const CLOSE = { '(': ')', '{': '}' } as const;
// Marks a line comment in the output until the layout is final: it must end its line.
const COMMENT_START = '\u0002';
const COMMENT_END = '\u0001';

const isGroup = (node: Node): node is Group => 'args' in node;

function tokenize(code: string): Token[] {
  return (code.match(TOKEN) ?? []).map((text) => ({
    text,
    kind: /^\s+$/.test(text)
      ? 'space'
      : text === '(' || text === '{'
        ? 'open'
        : text === ')' || text === '}'
          ? 'close'
          : text === ','
            ? 'comma'
            : /^(--|\/\/)/.test(text)
              ? 'comment'
              : 'word',
  }));
}

/** Nests bracketed argument lists; returns null when the brackets don't balance. */
function parse(tokens: Token[]): Node[] | null {
  const stack: { open: Group['open'] | ''; args: Node[][] }[] = [{ open: '', args: [[]] }];
  for (const token of tokens) {
    const frame = stack[stack.length - 1];
    if (token.kind === 'open') stack.push({ open: token.text as Group['open'], args: [[]] });
    else if (token.kind === 'comma' && stack.length > 1) frame.args.push([]);
    else if (token.kind === 'close') {
      if (!frame.open || CLOSE[frame.open] !== token.text) return null;
      stack.pop();
      const parent = stack[stack.length - 1].args;
      parent[parent.length - 1].push({ open: frame.open, args: frame.args });
    } else frame.args[frame.args.length - 1].push(token);
  }
  return stack.length === 1 ? stack[0].args[0] : null;
}

const isSpace = (node: Node | undefined) => !!node && !isGroup(node) && node.kind === 'space';
const trimSpaces = (nodes: Node[]) => {
  let start = 0;
  let end = nodes.length;
  while (start < end && isSpace(nodes[start])) start++;
  while (end > start && isSpace(nodes[end - 1])) end--;
  return nodes.slice(start, end);
};

/** One-line form; a line comment inside makes it multi-line, so it never counts as fitting. */
function flat(nodes: Node[]): string {
  return trimSpaces(nodes)
    .map((node) =>
      isGroup(node)
        ? `${node.open}${node.args.map((arg) => flat(arg)).join(', ')}${CLOSE[node.open]}`
        : node.kind === 'space'
          ? ' '
          : node.kind === 'comment'
            ? `${node.text}\n`
            : node.text,
    )
    .join('');
}

const isKeyword = (node: Node | undefined, word: string) => !!node && !isGroup(node) && node.text.toUpperCase() === word;
const startsLine = (node: Node | undefined) => isKeyword(node, 'VAR') || isKeyword(node, 'RETURN');
const endsWithComment = (text: string) => text.endsWith(COMMENT_END);
/** Puts a separator before any trailing line comments (all of them, when several follow each other). */
const withSeparator = (text: string, separator: string) => {
  let cut = text.length;
  while (endsWithComment(text.slice(0, cut).trimEnd())) cut = text.lastIndexOf(COMMENT_START, cut - 1);
  if (cut === text.length) return text + separator;
  const code = text.slice(0, cut).trimEnd();
  return `${code}${separator}${text.slice(code.length, cut) || ' '}${text.slice(cut)}`;
};

/** `start` is the column the first line begins at; later lines carry their own indentation. */
function render(nodes: Node[], depth: number, width: number, start = INDENT.length * depth): string {
  const items = trimSpaces(nodes);
  const pad = INDENT.repeat(depth);
  let out = '';
  for (let index = 0; index < items.length; index++) {
    const node = items[index];
    if (isGroup(node)) {
      const inline = flat([node]);
      const column = out.includes('\n') ? out.length - out.lastIndexOf('\n') - 1 : start + out.length;
      if (column + inline.length <= width && !inline.includes('\n')) {
        out += inline;
        continue;
      }
      const close = CLOSE[node.open];
      // A lone parenthesised expression only wraps what's inside it, without a level of its own.
      if (node.open === '(' && node.args.length === 1) {
        const inner = render(node.args[0], depth, width, column + 1);
        out += `(${inner}${endsWithComment(inner) ? `\n${pad}` : ''})`;
        continue;
      }
      const inner = INDENT.repeat(depth + 1);
      const args = node.args.map((arg, argIndex) => {
        const text = inner + render(arg, depth + 1, width);
        return argIndex < node.args.length - 1 ? withSeparator(text, ',') : text;
      });
      out += `${node.open}\n${args.join('\n')}\n${pad}${close}`;
      continue;
    }
    if (node.kind === 'comment') {
      out += `${out && !/\s$/.test(out) ? ' ' : ''}${COMMENT_START}${node.text}${COMMENT_END}`;
      // Anything after a line comment has to start on the next line.
      let next = index + 1;
      while (isSpace(items[next])) next++;
      if (next < items.length) {
        out += `\n${pad}`;
        index = next - 1;
      }
      continue;
    }
    if (node.kind === 'space') {
      // VAR and RETURN open their own lines; other runs of whitespace collapse to one space.
      out += startsLine(items[index + 1]) ? `\n${pad}` : ' ';
      continue;
    }
    if (startsLine(node) && out && !out.endsWith(`\n${pad}`)) out += `\n${pad}`;
    out += node.text;
    // RETURN sits alone on its line, with the returned expression indented beneath it.
    const rest = items.slice(index + 1);
    if (isKeyword(node, 'RETURN') && trimSpaces(rest).length) {
      const inner = INDENT.repeat(depth + 1);
      out += `\n${inner}${render(rest, depth + 1, width)}`;
      break;
    }
  }
  return out;
}

export function formatDax(code: string, width = 90): string {
  const trimmed = code.trim();
  const tree = parse(tokenize(trimmed));
  if (!tree) return trimmed;
  return render(tree, 0, width)
    .replaceAll(COMMENT_START, '')
    .replaceAll(COMMENT_END, '')
    .replace(/[ \t]+$/gm, '');
}
