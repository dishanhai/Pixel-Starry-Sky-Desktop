import type { Candidate, PlanVersion, Preference, SpecFact, Stage, Strategy, Task, TaskSpecification } from './types'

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
    acceptance: lines.filter(line => /验收|交付|\b(acceptance|deliverable)\b/i.test(line)),
  }
}

/** Preserve user-authored phase boundaries. Unstructured requests take the single-turn path. */
function headings(goal: string): string[] {
  const explicit = [
    ...new Set(
      goal
        .split(/\r?\n/)
        .filter(line => /^\s*(?:Phase\s+\d+|阶段\s*[一二三四五六七八九十\d]+)\s*[:：.、\-]/i.test(line))
        .map(line => line.trim()),
    ),
  ]
  if (explicit.length) return explicit
  // Only promote a user-authored ordered list when it contains multiple steps.
  const ordered = goal
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => /^\d{1,2}[.)、]\s*\S/.test(l))
  return ordered.length > 1 ? [...new Set(ordered)] : []
}

export function planCandidates(
  spec: TaskSpecification,
  budget: number | null = null,
  preference: Preference = 'balanced',
): Candidate[] {
  const phases = headings(spec.goal).length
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
  const phases = headings(spec.goal)
  const proposed = phases.length > 1 && strategy !== 'direct' ? phases : [spec.goal]
  const titles = proposed.filter(title => !retained.some(stage => stage.title === title))
  const stages = [...retained]
  for (const title of titles) {
    const prior = stages.at(-1)
    stages.push({
      id: `p${revision}-s${stages.length + 1}`,
      title,
      dependsOn: prior ? [prior.id] : [],
      acceptance: spec.acceptance.length ? [...spec.acceptance] : [title],
      state: 'pending',
      attempt: 0,
      turnId: null,
      evidence: [],
      spent: null,
      ...((strategy === 'reviewed' || requiresReview(spec)) && title === titles.at(-1) ? { requireReview: true } : {}),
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
