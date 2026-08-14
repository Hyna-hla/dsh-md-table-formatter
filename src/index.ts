/**
 * dsh-md-table-formatter — host half.
 *
 * Two features, both built on the session surface-replace mechanism (the same
 * one compaction uses, replay-safe):
 *
 * 1. Auto-format: right after a turn ends, misaligned GFM tables in the turn's
 *    assistant replies are rewritten as surface replacements. The raw model
 *    output stays in the append-only log; the model-visible surface (and the
 *    UI) shows the aligned table.
 *
 * 2. `/clear-history`: empties the model-visible conversation into one
 *    placeholder user message while keeping the durable log intact.
 */
import Schema from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandRuntime } from '@deepseek-ai/dsh-commands'
import type { Session } from '@deepseek-ai/dsh-session'
import type { AssistantMessage } from '@deepseek-ai/dsh-llm'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import { formatContentBlocks } from './format.js'

export const name = 'dsh-md-table-formatter'

/** No hard service dependencies: the formatter works headless, the command only when a registry exists. */
export const inject = []

/** Loader-validated config schema (schemastery, bundled at build time). */
export const Config = Schema.object({
  /** Format tables after every turn. Disable to use only /clear-history. */
  autoFormat: Schema.boolean().default(true),
  /** Tables with fewer columns are left untouched. */
  minColumns: Schema.natural().min(2).default(2),
  /** Placeholder text installed by /clear-history. */
  clearMarker: Schema.string().default('（对话记录已清除）'),
})

interface ResolvedConfig {
  autoFormat: boolean
  minColumns: number
  clearMarker: string
}

/**
 * One formatting pass over a session: replace every append-origin
 * `assistant/message` surface node after the watermark whose content changed
 * under formatting. Replacement copies keep the original message identity and
 * carry `{ op: 'replace', start: seq, end: seq }` + `sourceEventSeqs: [seq]`
 * (the tool-result pruner's exact pattern). The `usage` accounting stays on
 * the original event only — the replacement omits it so usage folds never
 * double-count.
 */
function formatSession(session: Session, minColumns: number, seen: WeakMap<Session, number>): void {
  const watermark = seen.get(session) ?? -1
  let reached = watermark
  for (const seq of session.surface.nodes) {
    if (seq <= watermark) continue
    reached = seq
    const event = session.events[seq]
    if (!event || event.type !== 'assistant/message') continue
    if (event.surfaceOp !== 'append') continue // our own (or any) replacement copy
    const { message } = event.data
    const formatted = formatContentBlocks(message.content, minColumns)
    if (formatted === null) continue
    const replacement: AssistantMessage = freezeMessage({ ...message, content: formatted })
    session.append('assistant/message', {
      turn: event.data.turn,
      step: event.data.step,
      message: replacement,
    }, {
      surfaceOp: { op: 'replace', start: seq, end: seq },
      sourceEventSeqs: [seq],
    })
  }
  seen.set(session, reached)
}

/** Clear the whole model-visible surface into one placeholder message. */
function clearHistory(session: Session, marker: string): { kind: 'success' | 'error'; text: string } {
  const nodes = session.surface.nodes
  if (nodes.length === 0) return { kind: 'success', text: '当前没有可清除的对话记录。' }
  const placeholder = createUserMessage({
    content: [{ type: 'text', text: marker }],
    source: { kind: 'plugin', plugin: name, form: 'notice', summary: marker },
  })
  session.append('user/message', placeholder, {
    surfaceOp: { op: 'replace', start: nodes[0], end: nodes[nodes.length - 1] },
    sourceEventSeqs: [...nodes],
  })
  return { kind: 'success', text: `已清除 ${nodes.length} 条表面记录（原始日志仍保留，可继续对话）。` }
}

// Arrow function on purpose: cordis 4 treats a prototype-bearing function
// declaration as a class constructor.
export const apply = (ctx: Context, config?: Partial<ResolvedConfig>) => {
  const resolved = Config(config ?? {}) as ResolvedConfig

  if (resolved.autoFormat) {
    const seen = new WeakMap<Session, number>()
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'turn/end') return
      // Escape the just-committed append's acceptance boundary before writing
      // replacements; failures stay contained and logged.
      queueMicrotask(() => {
        try {
          formatSession(session, resolved.minColumns, seen)
        } catch (error) {
          console.warn(`[dsh-md-table-formatter] format pass failed: ${String(error)}`)
        }
      })
    })
  }

  const commands = ctx.get('commands') as CommandRuntime | undefined
  if (commands !== undefined) {
    ctx.effect(() => commands.register({
      name: 'clear-history',
      description: '清空模型可见的对话记录（保留会话与日志）',
      handler: (invocation: CommandInvocation) => {
        if (invocation.agent.status !== 'idle') {
          return { kind: 'error', text: '当前回合仍在进行，请等回合结束后再清除。' }
        }
        try {
          return clearHistory(invocation.agent.session, resolved.clearMarker)
        } catch (error) {
          return { kind: 'error', text: `清除失败：${String(error)}` }
        }
      },
    }), 'dsh-md-table-formatter: command registration')
  }
}
