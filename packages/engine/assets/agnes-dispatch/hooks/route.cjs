const { readFileSync } = require('node:fs')
const dispatchMatcher = new RegExp(require('./hooks.json').hooks.PreToolUse[0].matcher)

const block = reason => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: reason,
  },
})
const tell = reason => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: reason } })

async function beforeDispatch(event, env, request = fetch) {
  const mode = env.PIXELSKY_AGNES_MODE
  if (mode !== 'force' && mode !== 'suggest') return {}
  if (event.hook_event_name !== 'PreToolUse' || !dispatchMatcher.test(event.tool_name))
    return {}
  const fallback = mode === 'force' ? block : tell
  const input = event.tool_input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fallback('Agnes: invalid dispatch input.')
  // Full-history forks inherit the main model. Don't silently discard the requested context or role.
  const isolated = input.fork_turns === undefined ? input.fork_context === false : input.fork_turns === 'none'
  if (mode === 'force' && !isolated) {
    return block(
      'Agnes strict dispatch requires an isolated agent. Use fork_turns="none" (or fork_context=false on the legacy tool); include the necessary context in the task.',
    )
  }
  const task =
    typeof input.message === 'string'
      ? input.message
      : Array.isArray(input.items)
        ? input.items
            .filter(item => item && item.type === 'text' && typeof item.text === 'string')
            .map(item => item.text)
            .join('\n')
        : ''
  if (
    !task.trim() ||
    !/^http:\/\/127\.0\.0\.1:\d+\/agnes$/.test(env.PIXELSKY_AGNES_URL ?? '') ||
    !env.PIXELSKY_AGNES_AUTH
  )
    return fallback('Agnes: the local evaluator cannot verify this task.')
  try {
    const response = await request(env.PIXELSKY_AGNES_URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(33_000),
      headers: { authorization: env.PIXELSKY_AGNES_AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({
        threadId: event.session_id,
        turnId: event.turn_id,
        task: task.slice(0, 4000),
        ...(mode === 'suggest' && typeof event.tool_use_id === 'string' ? { toolUseId: event.tool_use_id } : {}),
      }),
    })
    if (!response.ok) return fallback('Agnes: the local evaluator is unavailable.')
    const result = await response.json()
    if (typeof result.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(result.model))
      return fallback(result.reason ?? 'Agnes could not recommend an authorized model for this task.')
    if (mode === 'suggest')
      return tell(
        `Agnes recommends ${result.model} for this specific dispatch. This is a recommendation, not a confirmation that the agent used it.`,
      )
    if (typeof result.marker !== 'string' || !/^[0-9a-f-]{36}$/.test(result.marker))
      return block('Agnes: the evaluator returned an invalid dispatch receipt.')
    const tag = `[pixelsky-agnes:${result.marker}]\n`
    const updatedInput = { ...input, model: result.model }
    if (typeof input.message === 'string') updatedInput.message = tag + input.message
    else {
      const index = input.items.findIndex(item => item?.type === 'text' && typeof item.text === 'string')
      updatedInput.items = input.items.map((item, i) => (i === index ? { ...item, text: tag + item.text } : item))
    }
    if (input.model !== result.model) delete updatedInput.reasoning_effort
    if (/^(minimal|low|medium|high|xhigh|max)$/.test(result.effort ?? '')) updatedInput.reasoning_effort = result.effort
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput } }
  } catch {
    return fallback('Agnes: evaluation timed out or the local connection failed.')
  }
}

async function afterDispatch(event, env, request = fetch) {
  if (
    event.hook_event_name !== 'PostToolUse' ||
    !dispatchMatcher.test(event.tool_name) ||
    !['force', 'suggest'].includes(env.PIXELSKY_AGNES_MODE) ||
    !event.tool_use_id ||
    !/^http:\/\/127\.0\.0\.1:\d+\/agnes$/.test(env.PIXELSKY_AGNES_URL ?? '') ||
    !env.PIXELSKY_AGNES_AUTH
  ) return {}
  try {
    const response = await request(env.PIXELSKY_AGNES_URL + '/receipt', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(1_000),
      headers: { authorization: env.PIXELSKY_AGNES_AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: event.session_id, turnId: event.turn_id, toolUseId: event.tool_use_id }),
    })
    if (!response.ok) return {}
    const { receipt } = await response.json()
    if (!receipt?.model) return {}
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: 'Agnes dispatch receipt (actual child startup, not a recommendation): ' + JSON.stringify(receipt),
      },
    }
  } catch {
    return {}
  }
}

async function main() {
  let output
  try {
    const event = JSON.parse(readFileSync(0, 'utf8'))
    output = event.hook_event_name === 'PostToolUse'
      ? await afterDispatch(event, process.env)
      : await beforeDispatch(event, process.env)
  } catch {
    output = process.argv[1] !== 'receipt' && process.env.PIXELSKY_AGNES_MODE === 'force'
      ? block('Agnes could not read the dispatch.') : {}
  }
  process.stdout.write(JSON.stringify(output) + '\n')
}

if (require.main === module) void main()
module.exports = { beforeDispatch, afterDispatch, main }
