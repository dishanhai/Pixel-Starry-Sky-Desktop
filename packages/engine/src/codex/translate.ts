import { posix, win32 } from 'node:path'
import type { DispatchReceipt } from './agnes-dispatch'
import { stripAgnesTag, type AgnesAttribution } from './agnes-attribution'
import { plainCodexMcpName } from '../mcp'
import { EFFORTS } from '@pixelsky/protocol'
import type {
  AgentRun,
  EngineEvent,
  FileChange,
  Item,
  ItemReview,
  ItemStatus,
  MemoryCitationEntry,
  Question,
} from '@pixelsky/protocol'
import { array, object, string, number, type Message } from './process'
import { diffAdded } from '../diff'
import { MAX_OUTPUT, clip } from '../output'
import { codexCommandParts } from './command'
import { codexTodoSteps } from './todo'
import { codexGeneratedImage, codexGenerationFailure, codexViewedImage } from './images'

function codexMemoryCitations(value: unknown): MemoryCitationEntry[] {
  return array(object(value).entries).flatMap(raw => {
    const { path, lineStart, lineEnd, note } = object(raw)
    if (
      typeof path !== 'string' ||
      !path.trim() ||
      typeof note !== 'string' ||
      typeof lineStart !== 'number' ||
      !Number.isInteger(lineStart) ||
      lineStart < 0 ||
      typeof lineEnd !== 'number' ||
      !Number.isInteger(lineEnd) ||
      lineEnd < lineStart ||
      lineEnd > 0xffffffff
    )
      return []
    return [{ path, lineStart, lineEnd, note }]
  })
}

function codexMemoryAction(server: string, tool: string): 'read' | 'write' | undefined {
  switch (server) {
    case 'magpie_memory':
    case 'magpie-memory':
      if (['memory_context', 'memory_search'].includes(tool)) return 'read'
      if (['memory_save', 'memory_forget'].includes(tool)) return 'write'
      break
    case 'memory':
      if (['open_nodes', 'read_graph', 'search_nodes'].includes(tool)) return 'read'
      if (
        [
          'add_observations',
          'create_entities',
          'create_relations',
          'delete_entities',
          'delete_observations',
          'delete_relations',
        ].includes(tool)
      )
        return 'write'
      break
  }
}

export function codexChanges(value: unknown): FileChange[] {
  return array(value)
    .map((raw): FileChange => {
      const change = object(raw)
      const kind = string(object(change.kind).type || change.kind)
      // 新建文件时 Codex 给的可能是文件原文而不是 diff：换成全是 + 的 diff，行数才对
      const original = string(change.diff)
      const diff = kind === 'add' && original && !looksLikeDiff(original) ? diffAdded(original).diff : original,
        lines = diff.split('\n')
      return {
        path: string(change.path),
        kind: kind === 'add' ? 'add' : kind === 'delete' ? 'delete' : 'update',
        diff,
        added: lines.filter(l => l.startsWith('+') && !l.startsWith('+++')).length,
        removed: lines.filter(l => l.startsWith('-') && !l.startsWith('---')).length,
      }
    })
    .filter(change => !!change.path)
}
/**
 * 新建文件的 diff 字段是不是 diff：有 @@ 段头，或者每行都以 + 开头。
 * 不能只看有没有行以 - 开头：YAML 列表、Markdown 列表的原文也会这样
 */
function looksLikeDiff(text: string): boolean {
  if (/^@@ -\d/m.test(text)) return true
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  return lines.every(l => l.startsWith('+'))
}
const REVIEW_STATUS: Record<string, ItemReview['status']> = {
  inProgress: 'reviewing',
  approved: 'approved',
  denied: 'denied',
  timedOut: 'timedOut',
  aborted: 'aborted',
}
const REVIEW_RISKS = ['low', 'medium', 'high', 'critical'] as const
/** 自动审核通知里的 review（schema 标着 UNSTABLE）：看不懂的状态不显示 */
export function codexReview(raw: unknown): ItemReview | null {
  const review = object(raw),
    status = REVIEW_STATUS[string(review.status)]
  if (!status) return null
  const risk = REVIEW_RISKS.find(r => r === review.riskLevel),
    rationale = string(review.rationale)
  return { status, ...(risk ? { risk } : {}), ...(rationale ? { rationale } : {}) }
}
const statusOf = (value: unknown, complete: boolean): ItemStatus =>
  value === 'failed'
    ? 'failed'
    : value === 'declined'
      ? 'declined'
      : value === 'interrupted'
        ? 'interrupted'
        : complete
          ? 'completed'
          : 'running'
/** Codex agentMessage 里的异步提问（request_user_input_async → AsyncUserInputQuestion[]）转成通用 Question 列表 */
export function codexAsyncQuestions(value: unknown): Question[] {
  const used = new Set<string>()
  return array(value).flatMap((raw, index): Question[] => {
    const q = object(raw)
    const base = string(q.title).trim()
    if (!base) return []
    // questionModel 按 question 文本做草稿和答案键：Codex 允许重名 title，遇到冲突时自动加序号防串题
    let question = base
    for (let n = 2; used.has(question); n++) question = `${base} (${n})`
    used.add(question)
    const opts = Array.isArray(q.options)
      ? q.options
          .map(o => string(o).trim())
          .filter(Boolean)
          .map(label => ({ label, description: '' }))
      : []
    return [
      {
        id: `aq-${index}`,
        question,
        header: '',
        multiSelect: false,
        allowOther: opts.length > 0,
        options: opts,
      },
    ]
  })
}

/** 子智能体停在 running 的标成已中断（它的进程没了，或这一轮被中止，不会再有后续）；其他状态不动 */
export const interruptedAgent = (agent: AgentRun): AgentRun =>
  agent.state === 'running' ? { ...agent, state: 'interrupted' } : agent
/** 当前 thread 的条目转换；原生用户消息由宿主负责，只用于输入确认。 */
export class CodexTranslator {
  readonly items = new Map<string, Item>()
  private reviews = new Map<string, ItemReview>()
  /** 压缩完了还没有压缩后的大小：等下一次用量更新补上（docs/ui/compaction.md） */
  private compactionSize: string | null = null
  /**
   * 上一次有动静的时间（这一轮开始、条目开始 / 结束 / 增量）。Codex 的思考条目要等模型想完才开始、紧接着就结束，
   * 真正在想的是上一次动静到它出现的这段，思考用时从这里算
   */
  private lastAt = Date.now()
  private readonly reasoningStart = new Map<string, number>()
  constructor(
    private readonly emit: (event: EngineEvent) => void,
    /** 当前上下文占用（最近一次请求），压缩开始时当「压缩前」 */
    private readonly contextTokens: () => number | null = () => null,
    /** 子智能体按线程 id 记；会话传入同一个，跨轮保留（结束常在后面的轮次才到） */
    readonly agents = new Map<string, AgentRun>(),
    private readonly cwd?: string,
    /** 关闭「允许中途向我提问」时不挂结构化 questions，只保留普通正文 */
    private readonly askQuestions = true,
    private readonly dispatchInput?: (threadId: string) => string,
  ) {}
  private agnes?: AgnesAttribution
  private readonly dispatchSuggestions = new Map<string, string>()
  private readonly dispatchMarkers = new Map<string, string>()
  private readonly agnesChildren = new Set<string>()
  private readonly taggedChildren = new Map<string, string>()
  private readonly observedChildTasks = new Set<string>()
  private readonly dispatchReads = new Map<string, number>()
  private readonly changeAgents = new Set<string>()
  private readonly childDirectories = new Map<string, string>()
  private readonly childTurns = new Map<string, string>()

  setAgnesAttribution(attribution: AgnesAttribution | undefined): void {
    this.agnes = attribution
    this.dispatchMarkers.clear()
    this.dispatchSuggestions.clear()
    this.agnesChildren.clear()
    this.taggedChildren.clear()
    this.observedChildTasks.clear()
    this.dispatchReads.clear()
  }

  registerAgnesSuggestion(toolUseId: string, model: string): void {
    this.dispatchSuggestions.set(toolUseId, model)
  }

  private dispatchSuggestionSource(toolUseId: string, actual: string): AgentRun['modelSource'] {
    const suggested = this.dispatchSuggestions.get(toolUseId)
    if (!suggested || !actual) return
    return suggested === actual ? 'agnes-match' : 'agnes-unadopted'
  }

  registerAgnesDispatch(marker: string, model: string): void {
    this.dispatchMarkers.set(marker, model)
  }

  dispatchReceipt(toolUseId: string): DispatchReceipt | null {
    const agent = [...this.agents.values()].find(agent => agent.toolUseId === 'cx-' + toolUseId)
    if (!agent?.model) return null
    // The native spawn event reports the child model, not the requested model.
    if (!this.agnesChildren.has(agent.id)) return null
    const source =
      agent.modelSource === 'agnes'
        ? 'agnes'
        : agent.modelSource === 'agnes-match'
          ? 'suggestion-match'
          : agent.modelSource === 'agnes-unadopted'
            ? 'suggestion-not-used'
            : 'codex'
    return { agent: agent.label, model: agent.model, effort: agent.effort ?? null, source }
  }

  private agnesMarker(text: string): string | undefined {
    return /^\s*\[pixelsky-agnes:([0-9a-f-]{36})\][ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  }

  private confirmAgnes(marker: string, model: string): boolean {
    if (this.dispatchMarkers.get(marker) === model && model) {
      this.dispatchMarkers.delete(marker)
      return true
    }
    return this.agnes?.marker === marker && this.agnes.model === model
  }

  /** Child-first and parent-first notifications are both possible; match on the actual resolved model. */
  observeAgnesChild(threadId: string, method: string, params: Message): void {
    if ((!this.agnes?.marker && !this.dispatchMarkers.size) || !['item/started', 'item/completed'].includes(method))
      return
    const item = object(params.item)
    if (item.type !== 'userMessage') return
    const text = string(
      array(item.content)
        .map(object)
        .find(part => part.type === 'text')?.text,
    )
    if (!text || this.observedChildTasks.has(threadId) || this.observedChildTasks.size >= 64) return
    this.observedChildTasks.add(threadId)
    const marker = this.agnesMarker(text)
    if (!marker || (marker !== this.agnes?.marker && !this.dispatchMarkers.has(marker))) return
    this.attachAgnesMarker(threadId, marker)
  }

  private attachAgnesMarker(threadId: string, marker: string): void {
    const agent = this.agents.get(threadId)
    if (agent?.model && this.agnesChildren.has(threadId)) {
      if (!this.confirmAgnes(marker, agent.model) || agent.modelSource === 'agnes') return
      this.agents.set(threadId, { ...agent, modelSource: 'agnes' })
      this.emitRuns()
    } else if (this.taggedChildren.size < 64) this.taggedChildren.set(threadId, marker)
  }

  private readAgnesMarker(threadId: string): void {
    if (!this.dispatchInput || !this.dispatchMarkers.size || !this.agnesChildren.has(threadId)) return
    if (this.agents.get(threadId)?.modelSource === 'agnes') return
    const tries = this.dispatchReads.get(threadId) ?? 0
    if (tries >= 2) return
    this.dispatchReads.set(threadId, tries + 1)
    const marker = this.agnesMarker(this.dispatchInput(threadId))
    if (marker && this.dispatchMarkers.has(marker)) this.attachAgnesMarker(threadId, marker)
  }

  /** timed：是否算思考用时。冷读的历史（子智能体记录）一次性全倒进来，算出来都是 0，不算，界面按没有用时显示 */
  item(raw: Message, complete: boolean, timed = true): void {
    const id = 'cx-' + string(raw.id),
      type = string(raw.type)
    if (type === 'subAgentActivity') return this.subagent(raw, complete)
    const status = statusOf(raw.status, complete),
      prior = this.items.get(id),
      // collab 调用有派出 / 发消息 / 等待 / 关闭几种（raw.tool），只有派出的才是子智能体的派发卡
      spawns = /^(collabAgentToolCall|collabToolCall)$/.test(type) && /^spawn_?agent$/i.test(string(raw.tool))
    const now = Date.now(),
      since = this.lastAt
    this.lastAt = now
    let item: Item | null = null
    if (type === 'agentMessage' || type === 'plan') {
      const parsed = type === 'agentMessage' && this.askQuestions ? codexAsyncQuestions(raw.questions) : []
      const questions = parsed.length ? parsed : prior?.kind === 'assistant' ? prior.questions : undefined
      const cited = type === 'agentMessage' ? codexMemoryCitations(raw.memoryCitation) : []
      const memoryCitations = cited.length ? cited : prior?.kind === 'assistant' ? prior.memoryCitations : undefined
      item = {
        kind: 'assistant',
        id,
        text: string(raw.text) || (prior?.kind === 'assistant' ? prior.text : ''),
        status,
        ...(questions?.length ? { questions } : {}),
        ...(memoryCitations?.length ? { memoryCitations } : {}),
      }
    } else if (type === 'reasoning') {
      const summary = array(raw.summary).map(string).join('\n\n')
      if (!this.reasoningStart.has(id)) this.reasoningStart.set(id, since)
      item = {
        kind: 'reasoning',
        id,
        text: summary || (prior?.kind === 'reasoning' && prior.publicSummary ? prior.text : ''),
        ...(summary || (prior?.kind === 'reasoning' && prior.publicSummary) ? { publicSummary: true as const } : {}),
        status,
        ...(status === 'running' || !timed ? {} : { durationMs: now - this.reasoningStart.get(id)! }),
      }
    } else if (type === 'commandExecution') {
      const { command, wrapper } = codexCommandParts(string(raw.command))
      item = {
        kind: 'command',
        id,
        command,
        ...(wrapper ? { wrapper } : {}),
        // description 是命令说明（悬停时显示）；Codex 没有说明，不能放工作目录
        description: null,
        ...(string(raw.cwd) ? { cwd: string(raw.cwd) } : prior?.kind === 'command' && prior.cwd ? { cwd: prior.cwd } : {}),
        output: clip(string(raw.aggregatedOutput)) || (prior?.kind === 'command' ? prior.output : ''),
        exitCode: typeof raw.exitCode === 'number' ? raw.exitCode : null,
        status,
      }
    } else if (type === 'fileChange') {
      const cwd = string(raw.cwd) || (prior?.kind === 'file_change' ? prior.cwd : undefined)
      item = { kind: 'file_change', id, changes: codexChanges(raw.changes), status, ...(cwd ? { cwd } : {}) }
    } else if (type === 'contextCompaction') {
      const before = prior?.kind === 'compaction' ? prior : null
      const startedAt = before?.startedAt ?? Date.now()
      item = {
        kind: 'compaction',
        id,
        status,
        trigger: null,
        startedAt,
        durationMs: status !== 'running' && before ? Date.now() - startedAt : null,
        preTokens: before ? before.preTokens : this.contextTokens(),
        postTokens: null,
      }
      if (status === 'completed') this.compactionSize = id
    } else if (type === 'imageGeneration') {
      // Codex 内置生图（docs/ui/image-gen.md）：图挂在条目上，标题是改写后的提示词；结果里的 base64 不当文字显示
      const before = prior?.kind === 'tool' ? prior : null
      const failure = codexGenerationFailure(raw.failure)
      const image = complete && !failure ? codexGeneratedImage(raw, id) : null
      const images = image ? [image] : (before?.images ?? [])
      // 完成了却没拿到图（只给了云端 fileId、本地文件读不到或超过上限）：写一句，不然这一行看不出图去哪了
      const saved = string(raw.savedPath)
      const missing =
        complete && !failure && !images.length
          ? saved
            ? `图片在 ${saved}，没能读出来（文件不在了或超过 10 MB）`
            : '没拿到图片（Codex 没有给本地文件）'
          : ''
      item = {
        kind: 'tool',
        id,
        tool: 'other',
        name: 'imageGeneration',
        title: string(raw.revisedPrompt) || before?.title || '',
        output: failure || missing,
        status: failure ? 'failed' : status,
        ...(images.length ? { images } : {}),
      }
    } else if (type !== 'userMessage') {
      const mcpServer = type === 'mcpToolCall' ? plainCodexMcpName(string(raw.server)) : ''
      const toolName = string(raw.tool)
      const memoryAction = codexMemoryAction(mcpServer, toolName)
      const tool =
        type === 'mcpToolCall'
          ? 'mcp'
          : type === 'webSearch'
            ? 'web'
            : /collab|subAgent/.test(type)
              ? 'task'
              : type === 'imageView'
                ? 'read'
                : 'other'
      const image =
        type === 'imageView' && complete && status === 'completed'
          ? (prior?.kind === 'tool' ? prior.images?.[0] : null) ||
            codexViewedImage(string(raw.path) || (prior?.kind === 'tool' ? prior.title : ''), id, this.cwd)
          : null
      item = {
        kind: 'tool',
        id,
        tool,
        name: type === 'mcpToolCall' ? `${mcpServer} / ${toolName}` : spawns ? 'spawn_agent' : type,
        title:
          (spawns ? stripAgnesTag(string(raw.prompt)) : string(raw.command || raw.query || raw.prompt || raw.path)) ||
          string(raw.tool || raw.name) ||
          type,
        output: clip(
          raw.error ? JSON.stringify(raw.error) : raw.result ? JSON.stringify(raw.result) : string(raw.output),
        ),
        status,
        ...(image ? { images: [image] } : {}),
        ...(memoryAction ? { memoryAction } : {}),
      }
    }
    if (!item) return
    if (type === 'collabAgentToolCall' || type === 'collabToolCall') {
      const states = object(raw.agentsStates)
      for (const agentId of array(raw.receiverThreadIds ?? (raw.newThreadId ? [raw.newThreadId] : [])).map(string)) {
        if (!agentId) continue
        const state = object(states[agentId]),
          priorAgent = this.agents.get(agentId)
        const actual = string(raw.model)
        const eligible = spawns && status !== 'failed' && !!actual
        if (spawns && status !== 'failed') this.changeAgents.add(agentId)
        if (eligible) this.agnesChildren.add(agentId)
        const marker = eligible ? (this.agnesMarker(string(raw.prompt)) ?? this.taggedChildren.get(agentId)) : undefined
        const matching = eligible && actual === this.agnes?.model
        const source =
          marker && this.confirmAgnes(marker, actual)
            ? 'agnes'
            : ((spawns ? this.dispatchSuggestionSource(string(raw.id), actual) : undefined) ??
              priorAgent?.modelSource ??
              (matching ? 'agnes-match' : undefined))
        this.agents.set(agentId, {
          id: agentId,
          label: agentId.slice(0, 8),
          type: 'Codex',
          model: (spawns ? string(raw.model) : '') || priorAgent?.model || '',
          ...(source ? { modelSource: source } : {}),
          state: string(state.status) || (complete ? 'completed' : 'running'),
          startedAt: priorAgent?.startedAt ?? Date.now(),
          durationMs: 0,
          tokens: 0,
          toolCalls: 0,
          phase: null,
          prompt: stripAgnesTag(string(raw.prompt)) || priorAgent?.prompt || '',
          result: string(state.message),
          // 只有派出调用认领子智能体；等待 / 发消息 / 关闭沿用派出时的卡片 id
          toolUseId: spawns ? id : (priorAgent?.toolUseId ?? id),
        })
      }
      this.emitRuns()
    }
    const review = this.reviews.get(id)
    if (review && 'status' in item && (item.kind === 'command' || item.kind === 'file_change' || item.kind === 'tool'))
      item = { ...item, review }
    this.items.set(id, item)
    this.emit({ type: complete ? 'item_completed' : 'item_started', item })
  }
  /** 自动审核的结果记到条目上：通知可能先于条目到，先记下，条目到了再带上 */
  review(rawId: string, review: ItemReview): void {
    const id = 'cx-' + rawId,
      item = this.items.get(id)
    this.reviews.set(id, review)
    if (item?.kind !== 'command' && item?.kind !== 'file_change' && item?.kind !== 'tool') return
    const next = { ...item, review }
    this.items.set(id, next)
    this.emit({ type: item.status === 'running' ? 'item_started' : 'item_completed', item: next })
  }
  /**
   * 新版 Codex 的子智能体（collaboration 命名空间）：started 是派出（id 就是 spawn_agent 的调用 id），
   * interacted 是发消息 / 追加任务，completed 是跑完（id 是合成的，可能在后面的轮次才到）。
   * 只有派出出卡片，其余只更新追踪。
   */
  subagent(raw: Message, complete: boolean): void {
    const agentId = string(raw.agentThreadId)
    if (!agentId) return
    const kind = string(raw.kind),
      prior = this.agents.get(agentId),
      label = string(raw.agentPath).split('/').filter(Boolean).pop() || prior?.label || agentId.slice(0, 8),
      startedAt = prior?.startedAt ?? Date.now(),
      done = kind === 'completed'
    let toolUseId = prior?.toolUseId ?? null
    if (kind === 'started') {
      if (raw.status !== 'failed') this.changeAgents.add(agentId)
      const id = 'cx-' + string(raw.id),
        item: Item = {
          kind: 'tool',
          id,
          tool: 'task',
          name: 'spawn_agent',
          title: label,
          output: '',
          status: statusOf(raw.status, complete),
        }
      toolUseId = id
      this.items.set(id, item)
      this.emit({ type: complete ? 'item_completed' : 'item_started', item })
    }
    const model = string(raw.model) || prior?.model || ''
    const reportedEffort = raw.reasoningEffort ?? raw.reasoning_effort
    const effort =
      reportedEffort === 'none'
        ? null
        : reportedEffort === 'minimal'
          ? reportedEffort
          : (EFFORTS.find(value => value === reportedEffort) ?? prior?.effort)
    const actual = string(raw.model)
    const eligible = kind === 'started' && raw.status !== 'failed' && !!actual
    if (eligible) this.agnesChildren.add(agentId)
    const marker = eligible ? this.taggedChildren.get(agentId) : undefined
    if (marker) this.taggedChildren.delete(agentId)
    const matching = eligible && actual === this.agnes?.model
    const source =
      marker && this.confirmAgnes(marker, actual)
        ? 'agnes'
        : ((eligible ? this.dispatchSuggestionSource(string(raw.id), actual) : undefined) ??
          prior?.modelSource ??
          (matching ? 'agnes-match' : undefined))
    this.agents.set(agentId, {
      id: agentId,
      label,
      type: 'Codex',
      model,
      ...(effort !== undefined ? { effort } : {}),
      ...(source ? { modelSource: source } : {}),
      state: done ? 'completed' : 'running',
      startedAt,
      durationMs: done ? Date.now() - startedAt : 0,
      tokens: prior?.tokens ?? 0,
      toolCalls: prior?.toolCalls ?? 0,
      phase: null,
      prompt: prior?.prompt ?? '',
      result: prior?.result ?? '',
      toolUseId,
    })
    this.emitRuns()
    if (eligible && complete) this.readAgnesMarker(agentId)
  }
  /** 子智能体线程自己的事件：只算工具次数和 token，不进主对话 */
  childChangeTurn(threadId: string): string | undefined {
    return this.childTurns.get(threadId)
  }
  private childOwnsChanges(threadId: string): boolean {
    return this.changeAgents.has(threadId)
  }
  childFileChange(threadId: string, raw: Message, directory?: string): void {
    if (!this.childOwnsChanges(threadId) || raw.type !== 'fileChange' || raw.status !== 'completed')
      return
    const agent = this.agents.get(threadId)
    const rawId = string(raw.id)
    if (!agent || !/^[A-Za-z0-9_.-]{1,74}$/.test(rawId) || !/^[A-Za-z0-9_-]{1,70}$/.test(threadId)) return
    const id = 'cx-child-' + threadId + ':' + rawId
    const cwd = string(raw.cwd) || directory || this.childDirectories.get(threadId)
    const prior = this.items.get(id)
    if (prior && (prior.kind !== 'file_change' || prior.cwd || !cwd)) return
    const paths = cwd?.startsWith('/') && !cwd.startsWith('//') ? posix : win32
    const changes = codexChanges(raw.changes).map(change =>
      cwd && paths.isAbsolute(cwd) && !paths.isAbsolute(change.path) ? { ...change, path: paths.resolve(cwd, change.path) } : change)
    if (!changes.length) return
    const item: Item = {
      id, kind: 'file_change', status: 'completed', changes,
      subagent: agent.label || threadId, subagentCall: agent.toolUseId ?? threadId,
      ...(cwd ? { cwd } : {}),
    }
    this.items.set(id, item)
    this.emit({ type: 'item_completed', item })
  }
  child(threadId: string, method: string, params: Message): void {
    const cwd = string(params.cwd || object(params.turn).cwd || object(params.thread).cwd)
    if (this.childOwnsChanges(threadId)) {
      if (cwd) this.childDirectories.set(threadId, cwd)
      const turn = string(params.turnId || object(params.turn).id)
      if (turn && !this.childTurns.has(threadId)) this.childTurns.set(threadId, turn)
    }
    if (method === 'item/completed') this.childFileChange(threadId, object(params.item), cwd || undefined)
    this.observeAgnesChild(threadId, method, params)
    if (method === 'item/completed' || method === 'thread/tokenUsage/updated') this.readAgnesMarker(threadId)
    const agent = this.agents.get(threadId)
    if (!agent) return
    let next = agent
    if (method === 'item/completed') {
      const type = string(object(params.item).type)
      if (!/^(agentMessage|plan|reasoning|userMessage|contextCompaction)$/.test(type))
        next = { ...agent, toolCalls: agent.toolCalls + 1 }
    } else if (method === 'thread/tokenUsage/updated') {
      const tokens = tokenCounts(object(params.tokenUsage).total).total
      if (tokens > agent.tokens) next = { ...agent, tokens }
    }
    if (next === agent) return
    this.agents.set(threadId, next)
    this.emitRuns()
  }
  private emitRuns(): void {
    this.emit({ type: 'runs', runs: { workflows: [], agents: [...this.agents.values()] } })
    this.emit({
      type: 'subagents',
      subagents: [...this.agents.values()].map(agent => ({
        id: agent.id,
        label: agent.label,
        status: agent.state,
        message: agent.result || agent.prompt,
      })),
    })
  }
  delta(method: string, params: Message): void {
    const id = 'cx-' + string(params.itemId),
      prior = this.items.get(id)
    if (!prior) {
      this.item(
        {
          id: params.itemId,
          type: method.includes('reasoning')
            ? 'reasoning'
            : method.includes('commandExecution')
              ? 'commandExecution'
              : 'agentMessage',
        },
        false,
      )
    }
    this.lastAt = Date.now()
    const item = this.items.get(id)
    if (!item) return
    const field = item.kind === 'command' || item.kind === 'tool' ? 'output' : 'text'
    const delta = string(params.delta)
    if (!delta) return
    if ('text' in item && field === 'text') this.items.set(id, { ...item, text: item.text + delta })
    else if ('output' in item) {
      // 输出超过上限就不再追加（完成时 aggregatedOutput 会按头尾截好）
      if (item.output.length >= MAX_OUTPUT) return
      this.items.set(id, { ...item, output: item.output + delta })
    }
    this.emit({ type: 'item_delta', itemId: id, field, delta })
  }
  plan(params: Message): void {
    const id = 'cx-plan-' + string(params.turnId)
    this.lastAt = Date.now()
    const prev = this.items.get(id)
    const steps = codexTodoSteps(params.plan)
    if (prev?.kind === 'todo' && JSON.stringify(prev.steps) === JSON.stringify(steps)) return
    const item: Extract<Item, { kind: 'todo' }> = { kind: 'todo', id, steps, status: 'running' }
    // 同一轮清单真的变了才算一次更新（和 Claude 合成一行时的「更新 N 次」一样）
    if (prev?.kind === 'todo') item.updates = (prev.updates ?? 1) + 1
    this.items.set(id, item)
    this.emit({ type: 'item_completed', item })
  }
  /** 用量更新：刚压缩完的那条补上压缩后的大小（比压缩前小才算，没重新计数时不改） */
  usage(contextTokens: number): void {
    const id = this.compactionSize
    const item = id ? this.items.get(id) : null
    if (!id || item?.kind !== 'compaction' || contextTokens <= 0) return
    this.compactionSize = null
    if (item.preTokens !== null && contextTokens >= item.preTokens) return
    const next = { ...item, postTokens: contextTokens }
    this.items.set(id, next)
    this.emit({ type: 'item_completed', item: next })
  }
  finish(outcome: ItemStatus): void {
    for (const item of this.items.values())
      if ('status' in item && item.status === 'running') {
        const finished =
          item.kind === 'compaction'
            ? { ...item, status: outcome, durationMs: Date.now() - item.startedAt }
            : { ...item, status: outcome }
        this.items.set(item.id, finished)
        this.emit({ type: 'item_completed', item: finished })
      }
    // 进程退出 / 这一轮被中断或失败：还在 running 的子智能体小卡片不能一直转，标成已中断（同 runs.ts 读回磁盘时）。
    // 正常结束（completed）不动：子智能体可能在主轮结束后才跑完；之后到的「跑完」事件会把状态改回 completed
    if (outcome === 'completed') return
    let changed = false
    for (const [id, agent] of this.agents) {
      const next = interruptedAgent(agent)
      if (next === agent) continue
      this.agents.set(id, next)
      changed = true
    }
    if (changed) this.emitRuns()
  }
}

export function tokenCounts(raw: unknown): {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  total: number
  cacheReported: boolean
} {
  const value = object(raw),
    cacheRead = number(value.cachedInputTokens),
    cacheWrite = number(value.cacheWriteInputTokens)
  return {
    input: Math.max(0, number(value.inputTokens) - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite,
    output: number(value.outputTokens),
    total: number(value.totalTokens),
    cacheReported:
      typeof value.cachedInputTokens === 'number' &&
      Number.isFinite(value.cachedInputTokens) &&
      value.cachedInputTokens >= 0,
  }
}
