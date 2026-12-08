import type { Candidate, PlanVersion, Preference, SpecFact, Stage, Strategy, Task, TaskSpecification } from './types'

const phaseHeading =
  /^(?:(?:phase|stage)\s+\d+|阶段\s*[一二三四五六七八九十零〇\d]+|第[一二三四五六七八九十零〇\d]+阶段)(?:\s*[:：.、—–-]|\s*$)/i
const ordered = /^\d{1,2}[.)、]\s*\S/
const listEntry = /^(?:[-*+]\s+|\d{1,2}[.)、]\s*)(.+)$/
const acceptanceLabel =
  /^(?:(全局|各阶段|每阶段|通用|最终|完工|整体|global|all[- ]stages?|every[- ]stage|final)\s*)?(?:验收(?:条件|标准)?|交付(?:条件|标准|物)?|acceptance(?: criteri(?:a|on))?|deliverables?)(?:\s*[:：]\s*(.*)|\s*)$/i
const unadorned = (line: string) => line.trim().replace(/^#{1,6}\s+/, '')
export function stripAcceptanceLabel(line: string): string {
  const body = unadorned(line).replace(/^[-*+]\s+/, '')
  return acceptanceLabel.exec(body)?.[2]?.trim() ?? body
}

/** Keep each clause's original line until assigning it to its source section. */
function outline(goal: string) {
  type Scope = 'section' | 'each' | 'final'
  const phases: { title: string; line: number }[] = [],
    numbered: typeof phases = []
  const clauses: { text: string; line: number; scope: Scope }[] = []
  let list: Scope | undefined
  for (const [line, raw] of goal.split(/\r?\n/).entries()) {
    const title = raw.trim(),
      body = unadorned(title)
    if (!body) continue
    if (phaseHeading.test(body)) {
      phases.push({ title, line })
      list = undefined
      continue
    }
    const entry = listEntry.exec(body)
    const label = acceptanceLabel.exec(body.replace(/^[-*+]\s+/, ''))
    if (label) {
      const scope: Scope = /^(最终|完工|整体|final)$/i.test(label[1] ?? '') ? 'final' : label[1] ? 'each' : 'section'
      list = label[2]?.trim() ? undefined : scope
      if (list === undefined) clauses.push({ text: title, line, scope })
    } else if (list && entry) {
      clauses.push({ text: entry[1].trim(), line, scope: list })
    } else {
      list = undefined
      if (ordered.test(body)) numbered.push({ title, line })
      else if (/验收|交付|\b(?:acceptance|deliverables?)\b/i.test(body))
        clauses.push({ text: title, line, scope: 'section' })
    }
  }
  return { phases: phases.length ? phases : numbered.length > 1 ? numbered : [], clauses }
}

/** Original sections keep their gates. A new/unmatched outline defers orphaned
 * gates to final handoff, never copying them onto unrelated intermediate tasks. */
export function stageAcceptance(spec: TaskSpecification, titles: string[]): string[][] {
  if (titles.length === 1) return [spec.acceptance.length ? [...spec.acceptance] : [titles[0]]]
  const { phases, clauses } = outline(spec.goal)
  const result: string[][] = titles.map(() => [])
  const local = new Set<number>()
  const slots = new Map<string, number>()
  titles.forEach((title, i) => slots.set(title, slots.has(title) ? -1 : i))
  const last = titles.length - 1
  let section = -1
  for (const clause of clauses) {
    while (section + 1 < phases.length && phases[section + 1].line <= clause.line) section++
    if (clause.scope === 'each') {
      result.forEach(items => items.push(clause.text))
    } else {
      const title = section < 0 ? undefined : phases[section].title
      const slot =
        title && clause.scope === 'section' ? (title === titles[section] ? section : (slots.get(title) ?? -1)) : -1
      const target = slot < 0 ? last : slot
      result[target].push(clause.text)
      local.add(target)
    }
  }
  return result.map((items, i) => (local.has(i) ? items : [titles[i], ...items]))
}

export function specification(original: string): TaskSpecification {
  if (!original.trim()) throw new Error('任务目标不能为空')
  const lines = original.split(/\r?\n/).map(line => line.trim())
  const facts: SpecFact[] = []
  for (const [index, line] of lines.entries()) {
    const record = (kind: SpecFact['kind'], origin: SpecFact['origin'] = 'user') =>
      facts.push({ kind, text: line, origin, ref: `input-line:${index + 1}` })
    if (/必须|禁止|不得|不要|仅限|\b(must|never|only)\b/i.test(line)) record('hard')
    if (/优先|尽量|最好|建议|\b(prefer|ideally|should)\b/i.test(line)) record('soft')
    if (/范围|目录|仓库|仅限|\b(scope|directory|repository)\b/i.test(line)) record('scope')
    if (/交付|产物|输出|\b(deliverables?|produce|output)\b/i.test(line)) record('deliverable')
    if (/验收|验证|通过.*测试|\b(acceptance|verify|validation)\b/i.test(line)) record('acceptance')
    if (/不可逆|生产环境|永久删除|强制推送|\b(production|force.push|irreversible)\b/i.test(line))
      record('risk', 'inferred')
  }
  return {
    original,
    goal: original.trim(),
    instruction: original,
    explicit: facts.filter(f => f.kind === 'hard').map(f => f.text),
    inferred: facts.filter(f => f.origin === 'inferred').map(f => f.text),
    facts,
    risk: facts.some(f => f.kind === 'risk') ? 'elevated' : 'unknown',
    contextRefs: [],
    acceptance: outline(original).clauses.map(c => c.text),
  }
}

export function planCandidates(
  spec: TaskSpecification,
  budget: number | null = null,
  preference: Preference = 'balanced',
): Candidate[] {
  const phases = outline(spec.goal).phases.length
  const review = requiresReview(spec)
  const complex = phases > 1 || spec.goal.length >= 1200 || spec.acceptance.length >= 3 || spec.risk === 'elevated'
  const strategies: Strategy[] = ['direct']
  if (phases > 1) strategies.push('phased')
  if (complex && !review) strategies.push('reviewed')
  const weights =
    preference === 'quality' ? [0.75, 0.15, 0.1] : preference === 'economy' ? [0.2, 0.55, 0.25] : [0.56, 0.28, 0.16]
  const candidates = strategies.map((strategy): Candidate => {
    const independentReview = review || strategy === 'reviewed'
    const gates = strategy === 'direct' ? 1 : Math.max(phases, 1)
    const turns = gates + Number(independentReview)
    // Range for submitted task text only. No provider tariff, latency, hidden
    // instructions, model output or unknown future tool payload is assumed.
    const chars = Array.from(spec.instruction).length
    const estimatedInput: [number, number] = [Math.ceil(chars / 5) * turns, Math.max(1, chars * 2) * turns]
    const pressure = budget !== null && estimatedInput[1] > budget
    const independentlyVerifiable = gates + Number(independentReview)
    const boundaryCoverage = gates / Math.max(1, phases)
    const reviewValue = spec.risk === 'elevated' ? 0.32 : complex ? 0.1 : 0
    const assurance = Math.min(1, boundaryCoverage) * (1 - reviewValue) + (independentReview ? reviewValue : 0)
    const cost =
      budget !== null ? Math.min(1, budget / Math.max(1, estimatedInput[1])) / Math.sqrt(turns) : 1 / Math.sqrt(turns)
    const score = Math.round(100 * (weights[0] * assurance + weights[1] * cost + weights[2] / turns))
    return {
      strategy,
      plannedTurns: turns,
      acceptanceGates: gates,
      independentReview,
      independentlyVerifiable,
      estimatedInput,
      budgetPressure: pressure,
      score,
    }
  })
  return candidates.sort((a, b) => b.score - a.score)
}

const requiresReview = (spec: TaskSpecification) =>
  /独立(?:审查|复核|验证)|independent (?:review|verification)/i.test(spec.goal)

export function plan(
  spec: TaskSpecification,
  revision: number,
  retained: Stage[] = [],
  strategy = planCandidates(spec)[0].strategy,
): Stage[] {
  const phases = outline(spec.goal).phases.map(phase => phase.title)
  const proposed = phases.length > 1 && strategy !== 'direct' ? phases : [spec.goal]
  const acceptance = stageAcceptance(spec, proposed)
  const stages = [...retained]
  for (const [index, title] of proposed.entries()) {
    if (retained.some(stage => stage.title === title)) continue
    const prior = stages.at(-1)
    stages.push({
      id: `p${revision}-s${stages.length + 1}`,
      title,
      dependsOn: prior ? [prior.id] : [],
      acceptance: acceptance[index],
      state: 'pending',
      attempt: 0,
      turnId: null,
      evidence: [],
      spent: null,
      ...((strategy === 'reviewed' || requiresReview(spec)) && index === proposed.length - 1
        ? { requireReview: true }
        : {}),
    })
  }
  return stages
}

export function planVersion(task: Pick<Task, 'revision' | 'spec' | 'stages'>): PlanVersion {
  return {
    revision: task.revision,
    goal: task.spec.goal,
    stages: task.stages.map(({ id, title, dependsOn, acceptance, priority, resources, requireReview, execution }) => ({
      id,
      title,
      dependsOn,
      acceptance,
      priority,
      resources,
      requireReview,
      execution,
    })),
  }
}
