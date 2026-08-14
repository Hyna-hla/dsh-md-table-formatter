/**
 * Self-tests for the pure table formatter. Run after `pnpm build`:
 *   node tests/format.test.mjs
 */
import assert from 'node:assert/strict'
import { cellWidth, formatMarkdownTables } from '../lib/format.js'

// 1. Basic misaligned table
{
  const input = '| Name | Age |\n|---|---|\n| Alice | 30 |\n| Bob | 5 |'
  const output = formatMarkdownTables(input)
  assert.equal(
    output,
    '| Name  | Age |\n| :---- | :-- |\n| Alice | 30  |\n| Bob   | 5   |',
  )
}

// 2. Already aligned table is returned unchanged
{
  const input = '| Name  | Age |\n| :---- | :-- |\n| Alice | 30  |'
  assert.equal(formatMarkdownTables(input), input)
}

// 3. Alignment colons: right and center
{
  const input = '| a | b | c |\n|:--|--:|:-:|\n| 1 | 2 | 3 |'
  assert.equal(
    formatMarkdownTables(input),
    '| a | b | c |\n| :- | -: | :-: |\n| 1 | 2 | 3 |',
  )
}

// 4. CJK wide characters count double
{
  const input = '| 名称 | 数量 |\n|---|---|\n| 苹果 | 3 |'
  const output = formatMarkdownTables(input)
  assert.equal(output, '| 名称 | 数量 |\n| :--- | :--- |\n| 苹果 | 3    |')
  assert.equal(cellWidth('苹果'), 4)
  assert.equal(cellWidth('ab'), 2)
}

// 5. Non-table lines pass through verbatim
{
  const input = '# 标题\n\n普通段落 | 不是表格\n\n| a | b |\n|---|---|\n| 1 | 2 |'
  const output = formatMarkdownTables(input)
  assert.equal(
    output,
    '# 标题\n\n普通段落 | 不是表格\n\n| a | b |\n| :- | :- |\n| 1 | 2 |',
  )
}

// 6. Fenced code blocks are left untouched
{
  const input = '```\n| a | b |\n|---|---|\n| 1 | 2 |\n```'
  assert.equal(formatMarkdownTables(input), input)
}

// 7. Consecutive tables do not eat each other
{
  const input = '| a | b |\n|---|---|\n| 1 | 2 |\n| c | d |\n|---|---|\n| 3 | 4 |'
  const output = formatMarkdownTables(input)
  assert.equal(output, '| a | b |\n| :- | :- |\n| 1 | 2 |\n| c | d |\n| :- | :- |\n| 3 | 4 |')
}

// 8. minColumns below threshold leaves the table alone
{
  const input = '| a | b |\n|---|---|\n| 1 | 2 |'
  assert.equal(formatMarkdownTables(input, 3), input)
}

// 9. CRLF line endings are preserved
{
  const input = '| a | b |\r\n|---|---|\r\n| 1 | 2 |'
  assert.equal(formatMarkdownTables(input), '| a | b |\r\n| :- | :- |\r\n| 1 | 2 |')
}

// 10. A body row with a different cell count breaks the table run
{
  const input = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 |\n| 4 | 5 |\n| x | y |\n|---|---|\n| 9 | 8 |'
  const output = formatMarkdownTables(input)
  assert.equal(
    output,
    '| a | b |\n| :- | :- |\n| 1 | 2 |\n| 3 |\n| 4 | 5 |\n| x | y |\n| :- | :- |\n| 9 | 8 |',
  )
}

console.log('format.test.mjs: all 10 checks passed')
