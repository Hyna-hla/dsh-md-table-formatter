/**
 * Pure markdown table formatter (no DSH imports — unit-testable standalone).
 *
 * Ported idea from @franlol/opencode-md-table-formatter: after the model
 * finishes, rewrite GFM-style tables so every column is padded to a uniform
 * width, honoring the separator row's alignment colons (`:---`, `---:`,
 * `:---:`). Width counts Unicode code points; wide characters (CJK, fullwidth
 * forms, Hangul) count double, so CJK tables align visually too.
 */

const ROW_LINE = /^\s*\|.*\|\s*$/
const SEPARATOR_CELL = /^:?-+:?$/
const FENCE_LINE = /^\s*```/

/** Wide code-point ranges counted as two columns. */
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/

type Alignment = 'left' | 'right' | 'center'

/** Display width of one cell: code points, wide characters count double. */
export function cellWidth(cell: string): number {
  let width = 0
  for (const char of cell) {
    width += WIDE.test(char) ? 2 : 1
  }
  return width
}

function splitCells(line: string): string[] {
  const trimmed = line.trim()
  const inner = trimmed.slice(1, -1)
  return inner.split('|').map((cell) => cell.trim())
}

function separatorAlignment(cell: string): Alignment | null {
  if (!SEPARATOR_CELL.test(cell)) return null
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  return 'left'
}

/** Whether a line is a separator row with the given cell count. */
function isSeparatorRow(line: string, columns: number): boolean {
  if (!ROW_LINE.test(line)) return false
  const cells = splitCells(line)
  return cells.length === columns && cells.every((cell) => SEPARATOR_CELL.test(cell))
}

function padCell(cell: string, width: number, alignment: Alignment): string {
  const padding = width - cellWidth(cell)
  switch (alignment) {
    case 'right':
      return ' '.repeat(padding) + cell
    case 'center': {
      const before = Math.floor(padding / 2)
      return ' '.repeat(before) + cell + ' '.repeat(padding - before)
    }
    default:
      return cell + ' '.repeat(padding)
  }
}

function renderSeparatorCell(alignment: Alignment, width: number): string {
  // GFM requires at least one dash per separator cell.
  const dashCount = Math.max(1, width)
  switch (alignment) {
    case 'center':
      return `:${'-'.repeat(Math.max(1, dashCount - 2))}:`
    case 'right':
      return `${'-'.repeat(Math.max(1, dashCount - 1))}:`
    default:
      return `:${'-'.repeat(Math.max(1, dashCount - 1))}`
  }
}

function formatTable(lines: readonly string[]): string[] | null {
  const header = splitCells(lines[0])
  const columns = header.length
  if (columns < 2) return null
  const alignments: Alignment[] = []
  for (const cell of splitCells(lines[1])) {
    const alignment = separatorAlignment(cell)
    if (alignment === null) return null
    alignments.push(alignment)
  }
  const rows = lines.slice(2).map(splitCells)
  if (!rows.every((row) => row.length === columns)) return null

  const widths = alignments.map((_, index) => {
    let width = cellWidth(header[index])
    for (const row of rows) width = Math.max(width, cellWidth(row[index]))
    return width
  })

  const renderRow = (cells: readonly string[]) =>
    `| ${cells.map((cell, index) => padCell(cell, widths[index], alignments[index])).join(' | ')} |`
  const separator = `| ${alignments.map((alignment, index) => renderSeparatorCell(alignment, widths[index])).join(' | ')} |`

  const formatted = [renderRow(header), separator, ...rows.map(renderRow)]
  const original = lines.slice(0, formatted.length)
  if (formatted.every((line, index) => line === original[index])) return null
  return formatted
}

/**
 * Align every GFM table in `text`. Lines that are not part of a table are
 * returned verbatim; line endings are preserved.
 * @param text - raw markdown text.
 * @param minColumns - tables with fewer columns are left untouched.
 * @returns the reformatted text (equal to the input when nothing changed).
 */
export function formatMarkdownTables(text: string, minColumns = 2): string {
  if (typeof text !== 'string') return text
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const output: string[] = []
  let index = 0
  let inFence = false
  while (index < lines.length) {
    const line = lines[index]
    if (FENCE_LINE.test(line)) inFence = !inFence
    const headerCells = !inFence && ROW_LINE.test(line) ? splitCells(line) : []
    if (headerCells.length < minColumns || index + 1 >= lines.length) {
      output.push(line)
      index += 1
      continue
    }
    // Probe header + separator; null means "not a table" (including an
    // already-aligned one, which needs no rewrite).
    const probe = formatTable(lines.slice(index, index + 2))
    if (probe === null) {
      output.push(line)
      index += 1
      continue
    }
    // Consume the table body: following row lines with the same cell count.
    // Stop before a row whose next line is a separator row — that row is the
    // header of a consecutive table, not this table's body.
    let end = index + 2
    while (end < lines.length && ROW_LINE.test(lines[end]) && splitCells(lines[end]).length === headerCells.length) {
      if (isSeparatorRow(lines[end + 1] ?? '', headerCells.length)) break
      end += 1
    }
    const full = formatTable(lines.slice(index, end))
    if (full === null) {
      output.push(line)
      index += 1
      continue
    }
    output.push(...full)
    index = end
  }
  return output.join(eol)
}

/**
 * Format tables inside message content blocks: text blocks are rewritten,
 * every other block passes through untouched.
 * @returns the new content array, or `null` when nothing changed.
 */
export function formatContentBlocks<T extends { type: string }>(content: readonly T[], minColumns = 2): T[] | null {
  let changed = false
  const blocks = content.map((block) => {
    const text = (block as { text?: unknown }).text
    if (block.type !== 'text' || typeof text !== 'string') return block
    const formatted = formatMarkdownTables(text, minColumns)
    if (formatted === text) return block
    changed = true
    return { ...block, text: formatted } as T
  })
  return changed ? blocks : null
}
