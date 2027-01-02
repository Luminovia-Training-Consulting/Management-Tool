import { sanitizeHttpUrl } from '../../shared/schemas/common'

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderInlineMarkdown(raw: string): string {
  const codeSlots: string[] = []
  const withCodeTokens = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.push(`<code class="wiki-inline-code">${escapeHtml(code)}</code>`) - 1
    return `\uE000CODE${idx}\uE001`
  })
  let out = escapeHtml(withCodeTokens)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => {
    const rawUrl = url.replaceAll('&amp;', '&')
    const safeUrl = sanitizeHttpUrl(rawUrl)
    if (safeUrl) {
      return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="underline decoration-[var(--lum-primary)]/50 underline-offset-2 hover:text-[var(--lum-primary)]">${label}</a>`
    }
    if (/^\/[a-zA-Z0-9/_?=&-]*$/.test(rawUrl)) {
      return `<a href="${escapeHtml(rawUrl)}" class="underline decoration-[var(--lum-primary)]/50 underline-offset-2 hover:text-[var(--lum-primary)]">${label}</a>`
    }
    return label
  })
  return out.replace(/\uE000CODE(\d+)\uE001/g, (_m, idx: string) => codeSlots[Number(idx)] ?? '')
}

function isTableSeparatorRow(line: string): boolean {
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim())
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

/**
 * Renders safe, sanitized Wiki Markdown including headings, bullet/numbered lists,
 * fenced code blocks, inline links/formatting, and GFM tables.
 */
export function renderWikiMarkdown(source: string): string {
  const lines = source.replaceAll('\r\n', '\n').split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const rawLine = lines[i] ?? ''
    const trimmed = rawLine.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '')
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(
        `<pre class="wiki-code-block"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`,
      )
      continue
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = Math.min(4, Math.max(2, headingMatch[1]!.length + 1))
      const text = renderInlineMarkdown(headingMatch[2]!)
      blocks.push(`<h${level} class="wiki-heading wiki-h${level}">${text}</h${level}>`)
      i += 1
      continue
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1] ?? '')) {
      const headers = splitTableRow(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length) {
        const rowLine = (lines[i] ?? '').trim()
        if (!rowLine || !rowLine.includes('|')) break
        rows.push(splitTableRow(rowLine))
        i += 1
      }
      const thHtml = headers
        .map((cell) => `<th scope="col">${renderInlineMarkdown(cell)}</th>`)
        .join('')
      const trHtml = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, colIdx) => `<td>${renderInlineMarkdown(row[colIdx] ?? '')}</td>`)
              .join('')}</tr>`,
        )
        .join('')
      blocks.push(
        `<div class="lum-table-region wiki-table-wrap"><table class="wiki-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table></div>`,
      )
      continue
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        items.push(
          `<li>${renderInlineMarkdown((lines[i] ?? '').trim().replace(/^[-*]\s+/, ''))}</li>`,
        )
        i += 1
      }
      blocks.push(`<ul class="wiki-list wiki-ul">${items.join('')}</ul>`)
      continue
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push(
          `<li>${renderInlineMarkdown((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''))}</li>`,
        )
        i += 1
      }
      blocks.push(`<ol class="wiki-list wiki-ol">${items.join('')}</ol>`)
      continue
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = []
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('> ')) {
        quoteLines.push((lines[i] ?? '').trim().slice(2))
        i += 1
      }
      blocks.push(
        `<blockquote class="wiki-quote">${renderInlineMarkdown(quoteLines.join(' '))}</blockquote>`,
      )
      continue
    }

    const paraLines: string[] = []
    while (i < lines.length) {
      const next = (lines[i] ?? '').trim()
      if (
        !next ||
        next.startsWith('```') ||
        /^#{1,4}\s+/.test(next) ||
        /^[-*]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        next.startsWith('> ') ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1] ?? ''))
      ) {
        break
      }
      paraLines.push(next)
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push(`<p class="wiki-p">${renderInlineMarkdown(paraLines.join(' '))}</p>`)
    }
  }

  return blocks.join('\n')
}
