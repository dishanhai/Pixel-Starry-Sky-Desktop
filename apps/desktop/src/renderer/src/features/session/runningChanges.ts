// 运行中的改动条（docs/ui/changes-bar.md）：正在跑的这一轮已经改完的文件（纯函数）
import type { CodexChangesDisplay } from '@/features/settings/codexChangesDisplay'
import type { Item } from '@pixelsky/protocol'
import type { ChangedFiles, ChangedFileGroup } from '@/data'
import { toChangedFiles } from '@/features/engine/labels'
import { isTurnUser, relativePath } from '@/features/coding/ai/turnChangesModel'
import { sameItems } from './live/changeBlocks'

/** One visual owner per turn. Other engines keep the existing status bar. */
export function splitRunningChanges(
  changes: RunningChanges | null,
  engine: string | undefined,
  display: CodexChangesDisplay,
): { pill: RunningChanges | null; bar: RunningChanges | null } {
  return engine === 'codex' && display === 'pill' ? { pill: changes, bar: null } : { pill: null, bar: changes }
}

export interface RunningChanges {
  /** 开启这一轮的用户消息 id，第一条用户消息之前的为 null */
  userItemId: string | null
  data: ChangedFiles
  root?: string
  provenance?: Record<string, { main: boolean; agents: string[]; group: string }>
  /** 算进来的改动条目：没变时沿用上次的结果 */
  edits: Extract<Item, { kind: 'file_change' }>[]
}

/** 刚改完的文件在列表里的键（分组 key + 路径，分组规则同 roundChangedFiles） */
export function latestFile({ edits, data, root, provenance }: RunningChanges): string | null {
  const edit = edits.at(-1)
  const change = edit?.changes.at(-1)
  if (!edit || !change) return null
  const file = provenance?.[changeIdentity(root ?? '', change.path)]
  if (!file) return null
  const row = data.files.find(f => changeIdentity(root ?? '', f.dir + f.name) === changeIdentity(root ?? '', change.path))
  return row ? file.group + ':' + row.dir + row.name : null
}

/**
 * 分轮、合并都和收尾的改动卡片一样（roundChangedFiles），数字对得上；只算已完成的改动。
 * prev 是上次的结果：流式输出时改动条目没变就原样返回，不重新合并、不引起重绘
 */
function changeIdentity(root: string, path: string): string {
  const normalized = (root || path).replaceAll(String.fromCharCode(92), '/')
  const windows = /^[a-z]:\//i.test(normalized) || normalized.startsWith('//')
  const relative = relativePath(root, path, windows)
  return windows ? relative.toLowerCase() : relative
}

export function runningChanges(items: readonly Item[], prev: RunningChanges | null, root = ''): RunningChanges | null {
  const start = items.findLastIndex(isTurnUser)
  const edits: RunningChanges['edits'] = []
  for (let i = start + 1; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'file_change' && item.status === 'completed') edits.push(item)
  }
  const userItemId = start < 0 ? null : items[start].id
  if (prev && prev.root === root && prev.userItemId === userItemId && sameItems(prev.edits, edits)) return prev
  const paths = new Map<string, { path: string; main: boolean; agents: Map<string, string> }>()
  const changes = edits.flatMap(edit => edit.changes.map(change => {
    const key = changeIdentity(root, change.path)
    const row = paths.get(key) ?? { path: change.path, main: false, agents: new Map() }
    if (edit.subagent) row.agents.set(edit.subagentCall ?? 'name:' + edit.subagent, edit.subagent)
    else row.main = true
    paths.set(key, row)
    return change.path === row.path ? change : { ...change, path: row.path }
  }))
  const all = toChangedFiles(changes)
  if (!all) return null
  const grouped = new Map<string, ChangedFileGroup>()
  const provenance: NonNullable<RunningChanges['provenance']> = Object.create(null)
  for (const file of all.files) {
    const key = changeIdentity(root, file.dir + file.name)
    const row = paths.get(key)!
    const agentKeys = [...row.agents.keys()]
    const group = !agentKeys.length ? 'main' : row.main || agentKeys.length > 1 ? 'mixed' : 'agent:' + agentKeys[0]
    provenance[key] = { main: row.main, agents: [...new Set(row.agents.values())], group }
    const bucket = grouped.get(group) ?? {
      key: group,
      label: group.startsWith('agent:') ? row.agents.get(agentKeys[0])! : null,
      added: 0, removed: 0, files: [],
    }
    bucket.files.push(file)
    bucket.added += file.added
    bucket.removed += file.removed
    grouped.set(group, bucket)
  }
  const groups = [...grouped.values()].sort((a, b) =>
    Number(b.key === 'main') - Number(a.key === 'main') || Number(a.key === 'mixed') - Number(b.key === 'mixed'))
  return { userItemId, data: groups.length === 1 && groups[0].key === 'main' ? all : { ...all, groups }, edits, root, provenance }
}

export function runningFileSource(changes: RunningChanges, path: string) {
  return changes.provenance?.[changeIdentity(changes.root ?? '', path)]
}
