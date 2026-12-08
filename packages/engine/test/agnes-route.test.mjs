import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import route from '../assets/agnes-dispatch/hooks/route.cjs'

const { beforeDispatch, afterDispatch } = route
const env = mode => ({
  PIXELSKY_AGNES_MODE: mode,
  PIXELSKY_AGNES_URL: 'http://127.0.0.1:1234/agnes',
  PIXELSKY_AGNES_AUTH: 'test',
})
const event = {
  hook_event_name: 'PreToolUse',
  tool_name: 'collaboration.spawn_agent',
  session_id: 'main',
  turn_id: 'round',
  tool_input: {
    task_name: 'audit',
    message: 'Review one component',
    fork_turns: 'none',
    model: 'main-choice',
    reasoning_effort: 'max',
  },
}
const marker = 'c5af97be-8337-491c-a796-05afe8d9139a'
const ok = result => ({ ok: true, json: async () => result })

test('ordinary tools and inactive sessions never request evaluation', async () => {
  const mustNotRun = () => {
    throw new Error('unwanted evaluation')
  }
  assert.deepEqual(await beforeDispatch({ ...event, tool_name: 'apply_patch' }, env('force'), mustNotRun), {})
  assert.deepEqual(await beforeDispatch(event, {}, mustNotRun), {})
})

test('enforce rewrites only model and compatible effort using the delegated task', async () => {
  const result = await beforeDispatch(event, env('force'), async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), { threadId: 'main', turnId: 'round', task: 'Review one component' })
    return ok({ model: 'approved-worker', effort: 'low', marker })
  })
  assert.deepEqual(result.hookSpecificOutput.updatedInput, {
    ...event.tool_input,
    model: 'approved-worker',
    message: `[pixelsky-agnes:${marker}]\n${event.tool_input.message}`,
    reasoning_effort: 'low',
  })
  assert.equal(result.hookSpecificOutput.permissionDecision, 'allow')
})

test('enforce denies incompatibility and failed evaluation without guessing a worker', async () => {
  for (const bad of [
    beforeDispatch({ ...event, tool_input: { ...event.tool_input, fork_turns: 'all' } }, env('force')),
    beforeDispatch(event, env('force'), async () => ok({ reason: 'no eligible worker' })),
    beforeDispatch(event, env('force'), async () => {
      throw new Error('timeout')
    }),
  ])
    assert.equal((await bad).hookSpecificOutput.permissionDecision, 'deny')
})

test('suggest mode returns advice, not an override', async () => {
  const result = await beforeDispatch({ ...event, tool_use_id: 'call_review' }, env('suggest'), async (_url, init) => {
    assert.equal(JSON.parse(init.body).toolUseId, 'call_review')
    return ok({ model: 'approved-worker' })
  })
  assert.match(result.hookSpecificOutput.additionalContext, /approved-worker/)
  assert.equal(result.hookSpecificOutput.updatedInput, undefined)
  assert.equal(result.hookSpecificOutput.permissionDecision, undefined)
})

test('marks only the first text item and preserves structured inputs', async () => {
  const items = [
    { type: 'image', url: 'data:test' },
    { type: 'text', text: 'Task' },
    { type: 'text', text: 'More' },
  ]
  const input = { fork_context: false, items }
  const result = await beforeDispatch({ ...event, tool_input: input }, env('force'), async () =>
    ok({ model: 'approved-worker', marker }),
  )
  assert.equal(result.hookSpecificOutput.permissionDecision, 'allow')
  assert.deepEqual(result.hookSpecificOutput.updatedInput.items, [
    items[0],
    { ...items[1], text: `[pixelsky-agnes:${marker}]\nTask` },
    items[2],
  ])
  const missing = await beforeDispatch(event, env('force'), async () => ok({ model: 'approved-worker' }))
  assert.equal(missing.hookSpecificOutput.permissionDecision, 'deny')
})

test('Codex 0.172 MultiAgentV2 reaches both the registered matcher and the route', async () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../assets/agnes-dispatch/hooks/hooks.json', import.meta.url), 'utf8'),
  )
  const matcher = new RegExp(manifest.hooks.PreToolUse[0].matcher)
  const toolName = 'collaborationspawn_agent'
  for (const name of [toolName, 'collaboration.spawn_agent', 'collaboration:spawn_agent', 'spawn_agent', 'Agent'])
    assert.equal(matcher.test(name), true, name)
  for (const name of ['collaborationfollowup_task', 'unrelatedspawn_agent', 'apply_patch'])
    assert.equal(matcher.test(name), false, name)

  const dispatch = { ...event, tool_name: toolName }
  const inherited = { ...dispatch, tool_input: { message: event.tool_input.message } }
  let calls = 0
  const evaluate = async () => {
    calls++
    return ok({ model: 'approved-worker', marker })
  }
  const denied = await beforeDispatch(inherited, env('force'), evaluate)
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(calls, 0)

  const forced = await beforeDispatch(dispatch, env('force'), evaluate)
  assert.equal(forced.hookSpecificOutput.permissionDecision, 'allow')
  assert.equal(forced.hookSpecificOutput.updatedInput.model, 'approved-worker')

  const suggested = await beforeDispatch(inherited, env('suggest'), evaluate)
  assert.match(suggested.hookSpecificOutput.additionalContext, /approved-worker/)
  assert.equal(suggested.hookSpecificOutput.updatedInput, undefined)
  assert.equal(calls, 2)
})

test('successful dispatch returns actual model context to the parent without another evaluation', async () => {
  const post = { ...event, hook_event_name: 'PostToolUse', tool_use_id: 'call_spawn' }
  const receipt = { agent: 'audit', model: 'gpt-6-luna', effort: 'medium', source: 'agnes' }
  const hook = await afterDispatch(post, env('force'), async (url, init) => {
    assert.equal(url, env('force').PIXELSKY_AGNES_URL + '/receipt')
    assert.deepEqual(JSON.parse(init.body), { threadId: 'main', turnId: 'round', toolUseId: 'call_spawn' })
    return ok({ receipt })
  })
  assert.deepEqual(hook, { hookSpecificOutput: {
    hookEventName: 'PostToolUse',
    additionalContext: 'Agnes dispatch receipt (actual child startup, not a recommendation): ' + JSON.stringify(receipt),
  } })
  assert.deepEqual(await afterDispatch(post, env('force'), async () => ok({ receipt: null })), {})
  assert.deepEqual(await afterDispatch({ ...post, hook_event_name: 'PostToolUseFailure' }, env('force')), {})
})
