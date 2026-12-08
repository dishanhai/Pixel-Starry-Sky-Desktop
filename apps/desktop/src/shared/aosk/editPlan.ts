import type { EditPlan, Stage } from './types'

const validTitle = (s: string) => s.trim().length > 0 && s.length <= 20_000
export function skippable(stage: Stage): boolean {
  return (
    stage.state === 'pending' &&
    !stage.attempt &&
    !stage.requireReview &&
    /(?:\[optional\]|\(optional\)|【可选】|\[可选\]|（可选）|\(可选\))/i.test(stage.title)
  )
}
const fresh = (title: string, id: string, dependsOn: string[]): Stage => ({
  id,
  title: title.trim(),
  dependsOn,
  acceptance: [title.trim()],
  state: 'pending',
  turnId: null,
  attempt: 0,
  spent: null,
  evidence: [],
})

/** Edit future work without renumbering stable evidence ids. Order is always topological. */
export function editStages(stages: Stage[], revision: number, edit: EditPlan): Stage[] {
  if (edit.op === 'insert') {
    if (!validTitle(edit.title)) return stages
    const parent = stages.find(s => s.id === edit.after)
    if (edit.after !== null && !parent) return stages
    const added = fresh(edit.title, `p${revision}-new`, parent ? [parent.id] : [])
    // This adds a leaf. An independent preparation step can be inserted with no predecessor.
    return [...stages, added]
  }
  const index = stages.findIndex(s => s.id === edit.stageId)
  const stage = stages[index]
  if (!stage) return stages
  if (edit.op === 'alternate') {
    if (stage.state !== 'failed' || !validTitle(edit.instruction)) return stages
    return stages.map(s =>
      s === stage
        ? { ...s, title: edit.instruction.trim(), state: 'pending', turnId: null, spent: null, evidence: [] }
        : s,
    )
  }
  if (stage.state !== 'pending' || stage.attempt) return stages
  if (edit.op === 'skip') {
    if (stages.length < 2 || !skippable(stage)) return stages
    return stages
      .filter(s => s !== stage)
      .map(s =>
        s.dependsOn.includes(stage.id)
          ? { ...s, dependsOn: [...new Set(s.dependsOn.flatMap(id => (id === stage.id ? stage.dependsOn : [id])))] }
          : s,
      )
  }
  if (edit.op === 'execution') {
    if (JSON.stringify(stage.execution ?? null) === JSON.stringify(edit.route)) return stages
    return stages.map(s => (s === stage ? { ...s, execution: edit.route ?? undefined } : s))
  }
  if (edit.op === 'configure') {
    if (
      !Number.isInteger(edit.priority) ||
      Math.abs(edit.priority) > 9 ||
      edit.resources.length > 100 ||
      edit.resources.some(r => !r.trim() || r.length > 1024)
    )
      return stages
    const resources = [...new Set(edit.resources.map(r => r.trim()))]
    if ((stage.priority ?? 0) === edit.priority && JSON.stringify(stage.resources ?? []) === JSON.stringify(resources))
      return stages
    return stages.map(s => (s === stage ? { ...s, priority: edit.priority, resources } : s))
  }
  if (edit.op === 'split') {
    if (edit.titles.length < 2 || edit.titles.length > 32 || !edit.titles.every(validTitle)) return stages
    const parts: Stage[] = []
    for (const title of edit.titles) {
      const id = parts.length === edit.titles.length - 1 ? stage.id : `p${revision}-part${parts.length + 1}`
      const s = fresh(title, id, parts.length ? [parts[parts.length - 1].id] : stage.dependsOn)
      parts.push({
        ...s,
        priority: stage.priority,
        resources: stage.resources,
        execution: stage.execution,
        ...(stage.requireReview && id === stage.id ? { requireReview: true } : {}),
        acceptance: id === stage.id ? [...new Set([...s.acceptance, ...stage.acceptance])] : s.acceptance,
      })
    }
    return [...stages.slice(0, index), ...parts, ...stages.slice(index + 1)]
  }
  const right = stages[index + 1]
  if (
    !right ||
    JSON.stringify(right.execution ?? null) !== JSON.stringify(stage.execution ?? null) ||
    right.id !== edit.nextId ||
    right.state !== 'pending' ||
    right.attempt ||
    right.dependsOn.length !== 1 ||
    right.dependsOn[0] !== stage.id ||
    stages.some(s => s !== right && s.dependsOn.includes(stage.id))
  )
    return stages
  const merged = {
    ...right,
    ...(stage.requireReview ? { requireReview: true } : {}),
    title: stage.title + '\n' + right.title,
    dependsOn: stage.dependsOn,
    acceptance: [...new Set([...stage.acceptance, ...right.acceptance])],
    priority: Math.max(stage.priority ?? 0, right.priority ?? 0),
    resources: [...new Set([...(stage.resources ?? []), ...(right.resources ?? [])])],
  }
  return [...stages.slice(0, index), merged, ...stages.slice(index + 2)]
}
