import type { Task, Stage } from './types'

export function stagePrompt(task: Task, stage: Stage, stageBoundary: string): string {
  if (task.stages.length === 1 && stage.title === task.spec.goal) return task.spec.instruction
  return [task.spec.instruction, stageBoundary, stage.title, ...stage.acceptance].join('\n\n')
}
