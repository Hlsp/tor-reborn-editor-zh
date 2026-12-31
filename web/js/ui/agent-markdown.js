// Safe, dependency-free Markdown renderer for built-in Agent replies.
// Raw HTML is always escaped; Markdown regexes only add a fixed set of tags.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

function safeUrl(raw) {
  const url = String(raw || '').replace(/&amp;/g, '&').trim();
  if (!url) return null;
  if (/^(https?:\/\/|mailto:)/i.test(url)) return url;
  return null;
}

function formatEscaped(text) {
  let out = text;
  // Emphasis (bold before italic; underscores must not split snake_case words).
  out = out.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(?<![A-Za-z0-9_])__(?=\S)([\s\S]*?\S)__(?![A-Za-z0-9_])/g, '<strong>$1</strong>');
  out = out.replace(/(?<![A-Za-z0-9_])(?<!\*)\*(?!\s|\*)([^*\n]+?)(?<!\s|\*)\*(?!\*)/g, '<em>$1</em>');
  out = out.replace(/(?<![A-Za-z0-9_])_(?!\s)([^_\n]+?)(?<!\s)_(?![A-Za-z0-9_])/g, '<em>$1</em>');
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  return out;
}

function renderInline(raw) {
  let text = escapeHtml(raw);
  const tokens = [];
  const stash = (html) => {
    const id = tokens.length;
    tokens.push(html);
    return `\uE000T${id}\uE001`;
  };
  const restore = (value) => {
    let out = value;
    for (let pass = 0; pass < 8 && out.includes('\uE000T'); pass++) {
      out = out.replace(/\uE000T(\d+)\uE001/g, (all, index) => tokens[Number(index)] ?? all);
    }
    return out;
  };

  // Inline code first so emphasis/link syntax inside backticks stays literal.
  text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));

  // Images are converted to safe links instead of loading remote resources.
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (all, alt, url) => {
    const href = safeUrl(url);
    if (!href) return all;
    const label = restore(formatEscaped(alt || '图片')) || '图片';
    return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (all, label, url) => {
    const href = safeUrl(url);
    if (!href) return all;
    const inner = restore(formatEscaped(label)) || escapeHtml(label);
    return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`);
  });
  text = text.replace(/&lt;((?:https?:\/\/|mailto:)[^\s<&]+)&gt;/g, (all, url) => {
    const href = safeUrl(url);
    if (!href) return all;
    return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`);
  });

  text = formatEscaped(text);
  return restore(text);
}

const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w.+#-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

function splitTableRow(line) {
  let trimmed = String(line).trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') { current += '|'; i++; continue; }
    if (ch === '|') { cells.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line) {
  if (!line || !line.includes('-')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function tableAlign(cell) {
  const value = cell.replace(/\s+/g, '');
  if (value.startsWith(':') && value.endsWith(':')) return 'center';
  if (value.endsWith(':')) return 'right';
  if (value.startsWith(':')) return 'left';
  return '';
}

function startsBlock(lines, index) {
  const line = lines[index] ?? '';
  if (!line.trim()) return true;
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line)) return true;
  if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) return true;
  return false;
}

function stripIndent(line, amount) {
  let cut = 0;
  while (cut < amount && (line[cut] === ' ' || line[cut] === '\t')) cut++;
  return line.slice(cut);
}

function parseList(lines, start) {
  const first = lines[start].match(LIST_ITEM);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let current = null;
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next >= lines.length) { i = next; break; }
      const nextMatch = lines[next].match(LIST_ITEM);
      const nextIndent = nextMatch ? nextMatch[1].length : (lines[next].match(/^\s*/)?.[0].length ?? 0);
      if (nextIndent > baseIndent || (nextMatch && nextIndent === baseIndent && /\d/.test(nextMatch[2]) === ordered)) {
        if (current) current.lines.push('');
        i++;
        continue;
      }
      break;
    }
    const match = line.match(LIST_ITEM);
    if (match) {
      const indent = match[1].length;
      if (indent < baseIndent) break;
      if (indent === baseIndent) {
        if (/\d/.test(match[2]) !== ordered) break;
        current = { lines: [match[3]] };
        items.push(current);
        i++;
        continue;
      }
      if (current) {
        current.lines.push(stripIndent(line, baseIndent + 2));
        i++;
        continue;
      }
      break;
    }
    if (current) {
      const indent = line.match(/^\s*/)?.[0].length ?? 0;
      if (indent > baseIndent) {
        current.lines.push(stripIndent(line, baseIndent + 2));
        i++;
        continue;
      }
    }
    break;
  }

  const tag = ordered ? 'ol' : 'ul';
  const body = items.map((item) => {
    const content = renderMarkdown(item.lines.join('\n'));
    return `<li>${content}</li>`;
  }).join('');
  return { html: `<${tag}>${body}</${tag}>`, next: i };
}

export function renderMarkdown(source) {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1][0];
      const minLength = fence[1].length;
      const lang = (fence[2] || '').trim() || 'text';
      const code = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].match(/^\s{0,3}(```+|~~~+)\s*$/);
        if (close && close[1][0] === marker && close[1].length >= minLength) { i++; break; }
        code.push(lines[i]);
        i++;
      }
      const language = escapeHtml(lang);
      const raw = code.join('\n');
      out.push(`<div class="agent-code"><div class="agent-code-head"><span>${language}</span><button type="button" data-agent-copy-code>复制</button></div><pre><code>${escapeHtml(raw)}</code></pre></div>`);
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length) {
        const quote = lines[i].match(QUOTE);
        if (!quote) break;
        inner.push(quote[1]);
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(inner.join('\n'))}</blockquote>`);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map(tableAlign);
      const columns = headers.length;
      const alignAttr = (index) => {
        const align = aligns[index];
        return align ? ` style="text-align:${align}"` : '';
      };
      const head = headers.map((cell, index) => `<th${alignAttr(index)}>${renderInline(cell)}</th>`).join('');
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i]);
        const row = [];
        for (let c = 0; c < columns; c++) row.push(`<td${alignAttr(c)}>${renderInline(cells[c] ?? '')}</td>`);
        rows.push(`<tr>${row.join('')}</tr>`);
        i++;
      }
      out.push(`<div class="agent-table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const list = parseList(lines, i);
      out.push(list.html);
      i = list.next;
      continue;
    }

    const paragraph = [line];
    i++;
    while (i < lines.length && !startsBlock(lines, i)) {
      paragraph.push(lines[i]);
      i++;
    }
    out.push(`<p>${paragraph.map((entry) => renderInline(entry)).join('<br>')}</p>`);
  }

  return out.join('');
}
