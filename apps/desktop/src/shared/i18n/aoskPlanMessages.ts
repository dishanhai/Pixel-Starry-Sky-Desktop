export const aoskPlanMessages = {
  'aoskPlan.skip': { zh: '跳过标注【可选】的阶段', en: 'Skip a stage marked [optional]' },
  'aosk.unconfirmed': { zh: '派发结果未确认', en: 'Dispatch unconfirmed' },
  'aoskPlan.abandon': { zh: '核对并结束未确认的派发', en: 'Reconcile and close unconfirmed dispatch' },
  'aoskPlan.confirmAbandon': { zh: '确认结束此任务，不重新发送', en: 'End this task without sending again' },
  'aoskPlan.abandoned': {
    zh: '已核对原生队列与消息记录，任务已结束',
    en: 'Native queue and history checked. Task closed.',
  },
  'aoskPlan.flowRoute': {
    zh: '计划指定了执行会话的模型通道。请保留在该会话执行，或在移交前清除阶段路由。',
    en: 'This plan pins a session model channel. Use the session or clear stage routes before handoff.',
  },
  'aoskPlan.multiple': {
    zh: '多成员移交至少需要两个阶段，请先拆分计划',
    en: 'Split the plan into at least two steps for a multi-member handoff',
  },
  'aoskPlan.eligible': {
    zh: '请选择此项目的两位或更多本机成员',
    en: 'Select at least two local members of this project',
  },
  'aoskPlan.tokenLimit': {
    zh: '频道流程目前无法执行任务 Token 上限，请保留在单会话内执行',
    en: 'Channel flows cannot enforce the task token limit. Use the session route.',
  },
  'aoskPlan.started': { zh: '只能移交尚未派发的计划', en: 'Only an undispatched plan can be handed off' },
  'aoskPlan.flowSize': {
    zh: '内容超过原生流程的 9 个阶段或 20 条补充约束限制，请先调整计划',
    en: 'The native flow supports 9 steps and 20 additional instruction blocks. Edit the plan first.',
  },
  'aoskPlan.goalRest': { zh: '原始要求（续）', en: 'Original instructions (continued)' },
  'aoskPlan.channelDraft': { zh: '移交本机频道草案', en: 'Hand off a local channel draft' },
  'aoskPlan.channelPick': { zh: '选择本机频道', en: 'Select local channel' },
  'aoskPlan.flowOpen': { zh: '打开流程与验收记录', en: 'Open flow and acceptance receipts' },
  'aoskPlan.flowHint': {
    zh: '成员将在频道里看到任务要求。打开草案后可检查分工并批准开工。',
    en: 'Members can see the task instructions in the channel. Review assignments and approve the draft there.',
  },
  'aoskPlan.noChannel': {
    zh: '还没有包含本项目两位本机成员的频道',
    en: 'No local channel contains two members of this project',
  },
  'aoskPlan.title': {
    zh: '编辑后续阶段',
    en: 'Edit remaining stages',
  },
  'aoskPlan.action': {
    zh: '操作',
    en: 'Action',
  },
  'aoskPlan.stage': {
    zh: '阶段',
    en: 'Stage',
  },
  'aoskPlan.insert': {
    zh: '追加阶段',
    en: 'Add stage',
  },
  'aoskPlan.split': {
    zh: '拆分阶段',
    en: 'Split stage',
  },
  'aoskPlan.merge': {
    zh: '合并相邻阶段',
    en: 'Merge adjacent stages',
  },
  'aoskPlan.configure': {
    zh: '优先级与资源',
    en: 'Priority and resources',
  },
  'aoskPlan.alternate': {
    zh: '替代执行指令',
    en: 'Alternate instruction',
  },
  'aoskPlan.after': {
    zh: '依赖阶段',
    en: 'Prerequisite',
  },
  'aoskPlan.independent': {
    zh: '独立执行',
    en: 'Independent',
  },
  'aoskPlan.text': {
    zh: '阶段指令',
    en: 'Stage instruction',
  },
  'aoskPlan.lines': {
    zh: '每行一个阶段',
    en: 'One stage per line',
  },
  'aoskPlan.priority': {
    zh: '优先级（−9 到 9）',
    en: 'Priority (−9 to 9)',
  },
  'aoskPlan.resources': {
    zh: '涉及的资源（每行一个）',
    en: 'Affected resources (one per line)',
  },
  'aoskPlan.apply': {
    zh: '应用',
    en: 'Apply',
  },
  'aoskPlan.direct': {
    zh: '直接执行',
    en: 'Direct',
  },
  'aoskPlan.phased': {
    zh: '分阶段执行',
    en: 'Phased',
  },
  'aoskPlan.reviewed': {
    zh: '含独立审查',
    en: 'With review',
  },
  'aoskPlan.candidates': {
    zh: '候选方案',
    en: 'Plan alternatives',
  },
  'aoskPlan.turns': {
    zh: '预计轮次',
    en: 'Planned turns',
  },
  'aoskPlan.preference': {
    zh: '评估偏好',
    en: 'Evaluation preference',
  },
  'aoskPlan.balanced': {
    zh: '均衡',
    en: 'Balanced',
  },
  'aoskPlan.quality': {
    zh: '质量优先',
    en: 'Quality',
  },
  'aoskPlan.economy': {
    zh: '节省调用',
    en: 'Economy',
  },
  'aoskPlan.inputEstimate': {
    zh: '任务文本输入估算（Token）',
    en: 'Estimated task text input (tokens)',
  },
  'aoskPlan.pressure': {
    zh: '可能超预算',
    en: 'May exceed budget',
  },
  'aoskPlan.auto': {
    zh: '按评估选择',
    en: 'Use ranking',
  },
  'aoskPlan.facts': {
    zh: '任务要求与来源',
    en: 'Requirements and sources',
  },
  'aoskPlan.inferred': {
    zh: '推断',
    en: 'Inference',
  },
  'aoskPlan.user': {
    zh: '用户',
    en: 'User',
  },
} as const
