function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function unescapeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function formatEmphasis(text: string): string {
  let out = text;
  out = out.replace(/\*\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*\*/g, '<strong><em>$1</em></strong>');
  out = out.replace(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/~~([^\s~](?:[^~\n]*?[^\s~])?)~~/g, '<del>$1</del>');
  out = out.replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, '<em>$1</em>');
  out = out.replace(/(?<![\w])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![\w])/g, '<em>$1</em>');
  return out;
}

function renderInline(raw: string): string {
  const codeSlots: string[] = [];
  let text = raw.replace(/``([\s\S]+?)``|`([^`\n]+)`/g, (_match, dbl?: string, sgl?: string) => {
    const content = dbl !== undefined ? dbl.trim() : (sgl ?? '');
    const idx = codeSlots.push(`<code>${escapeHtml(content)}</code>`) - 1;
    return `\x00C${idx}\x00`;
  });

  text = escapeHtml(text);

  const linkSlots: string[] = [];
  text = text.replace(
    /\[([^\[\]]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/g,
    (_match, label: string, rawUrl: string) => {
      const renderedLabel = formatEmphasis(label);
      const url = rawUrl.trim();
      const unescapedUrl = unescapeHtmlEntities(url);

      let html: string;
      if (/^(https?:\/\/|mailto:)/i.test(unescapedUrl)) {
        html = `<a href="${url}" target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`;
      } else if (/^file:\/\//i.test(unescapedUrl)) {
        const stripped = unescapedUrl.replace(/^file:\/\//i, '');
        let decoded = stripped;
        try {
          decoded = decodeURIComponent(stripped);
        } catch {
          decoded = stripped;
        }
        html = `<span class="md-file-ref" title="${escapeHtml(decoded)}">${renderedLabel}</span>`;
      } else {
        html = renderedLabel;
      }
      const idx = linkSlots.push(html) - 1;
      return `\x00L${idx}\x00`;
    }
  );

  text = formatEmphasis(text);

  text = text.replace(/\x00L(\d+)\x00/g, (_match, idx: string) => linkSlots[Number(idx)] ?? '');
  text = text.replace(/\x00C(\d+)\x00/g, (_match, idx: string) => codeSlots[Number(idx)] ?? '');
  return text;
}

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})([^\n]*)$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/;
const HR_RE = /^\s{0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/;
const BLOCKQUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const LIST_ITEM_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$|^\s*\|:?-{3,}:?\|\s*$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function tableAlignments(sepLine: string): Array<'left' | 'center' | 'right' | ''> {
  return splitTableRow(sepLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return '';
  });
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (LIST_ITEM_RE.test(line)) return true;
  if (line.includes('|') && idx + 1 < lines.length && TABLE_SEP_RE.test(lines[idx + 1])) return true;
  return false;
}

export function renderMarkdown(src: string): string {
  if (!src) return '';
  const cleaned = src.replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleaned.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const markerChar = marker[0];
      const markerLen = marker.length;
      const langRaw = fenceMatch[2].trim().split(/\s+/)[0] ?? '';
      const langCls = /^[a-zA-Z0-9_+-]+$/.test(langRaw) ? ` class="language-${escapeHtml(langRaw)}"` : '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeRe = new RegExp(`^\\s{0,3}${markerChar}{${markerLen},}\\s*$`);
        if (closeRe.test(lines[i])) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      out.push(`<pre><code${langCls}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // ATX heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${renderInline(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const bqLines: string[] = [];
      while (i < lines.length) {
        const m = BLOCKQUOTE_RE.exec(lines[i]);
        if (!m) break;
        bqLines.push(m[1]);
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(bqLines.join('\n'))}</blockquote>`);
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = tableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = headers
        .map((cell, cIdx) => {
          const align = aligns[cIdx] ? ` style="text-align:${aligns[cIdx]}"` : '';
          return `<th${align}>${renderInline(cell)}</th>`;
        })
        .join('');
      const tbody = rows
        .map((row) => {
          const tds = headers
            .map((_h, cIdx) => {
              const align = aligns[cIdx] ? ` style="text-align:${aligns[cIdx]}"` : '';
              return `<td${align}>${renderInline(row[cIdx] ?? '')}</td>`;
            })
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      out.push(`<table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`);
      continue;
    }

    // Lists (nested unordered, ordered, task)
    if (LIST_ITEM_RE.test(line)) {
      const stack: Array<{ tag: 'ul' | 'ol'; indent: number }> = [];
      const listHtml: string[] = [];

      while (i < lines.length) {
        const lm = LIST_ITEM_RE.exec(lines[i]);
        if (!lm) break;
        const indent = lm[1].replace(/\t/g, '  ').length;
        const marker = lm[2];
        const tag: 'ul' | 'ol' = /^\d/.test(marker) ? 'ol' : 'ul';
        const body = lm[3];

        while (stack.length > 0 && indent < stack[stack.length - 1].indent) {
          const popped = stack.pop()!;
          listHtml.push(`</li></${popped.tag}>`);
        }

        if (stack.length === 0 || indent > stack[stack.length - 1].indent) {
          listHtml.push(`<${tag}>`);
          stack.push({ tag, indent });
        } else if (stack[stack.length - 1].tag !== tag) {
          const popped = stack.pop()!;
          listHtml.push(`</li></${popped.tag}><${tag}>`);
          stack.push({ tag, indent });
        } else {
          listHtml.push('</li>');
        }

        if (tag === 'ul') {
          const tm = TASK_RE.exec(body);
          if (tm) {
            const checked = tm[1].toLowerCase() === 'x';
            const checkCls = checked ? 'md-check checked' : 'md-check';
            listHtml.push(
              `<li class="md-task"><span class="${checkCls}" aria-hidden="true">${checked ? '✓' : ''}</span><span>${renderInline(tm[2])}</span>`
            );
          } else {
            listHtml.push(`<li>${renderInline(body)}`);
          }
        } else {
          listHtml.push(`<li>${renderInline(body)}`);
        }
        i++;
      }

      while (stack.length > 0) {
        const popped = stack.pop()!;
        listHtml.push(`</li></${popped.tag}>`);
      }

      out.push(listHtml.join(''));
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines, i)) {
      paraLines.push(renderInline(lines[i]));
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join('<br>')}</p>`);
    }
  }

  return out.join('\n');
}
