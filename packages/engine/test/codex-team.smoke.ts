import { createServer } from 'node:http'
import { join } from 'node:path'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { CodexProcess, object, string } from '../src/codex/process'
import { CodexTeam, TEAM_TOOL, teamTool } from '../src/codex/team'

/** No account, billable inference, real repository, or installed configuration. */
const exe = process.env.PIXELSKY_TEST_CODEX_EXE
it.skipIf(!exe)('roundtrips a member-bound dynamic tool through the real local Codex binary and a loopback Responses fixture', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'pixelsky-team-native-')), home = join(scratch, 'home'), cwd = join(scratch, 'work'), calls: Record<string, unknown>[] = []
  mkdirSync(home); mkdirSync(cwd)
  let returned = '', fault = '', n = 0, client: CodexProcess | undefined, team: CodexTeam | undefined
  const model = createServer(async (req, res) => {
    if (!req.url?.endsWith('/responses') || req.method !== 'POST') { res.writeHead(404).end(); return }
    let body = ''
    for await (const chunk of req) body += chunk.toString()
    const input = JSON.parse(body)
    const first = ++n === 1
    if (!first) returned = JSON.stringify(input.input)
    const fn = { type: 'function_call', name: TEAM_TOOL, arguments: JSON.stringify({ action: 'add', title: 'offline binary test' }), call_id: 'native-team-call', id: 'fc_1', status: 'completed' }
    const answer = { type: 'message', id: 'msg_2', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'done', annotations: [] }] }
    const item = first ? fn : answer
    const base = { id: 'resp_' + n, object: 'response', created_at: 1, model: 'gpt-5.5' }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const emit = (type: string, rest: object) => res.write('event: '+type+'\ndata: '+JSON.stringify({ type, ...rest })+'\n\n')
    emit('response.created', { response: { ...base, status: 'in_progress', output: [] } })
    emit('response.output_item.added', { output_index: 0, item: first ? { ...fn, arguments:'', status:'in_progress' } : { ...answer, content:[],status:'in_progress' } })
    emit('response.output_item.done', { output_index: 0, item })
    emit('response.completed', { response: { ...base, status: 'completed', output: [item], usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 4, total_tokens: 14 } } })
    res.end()
  })
  try {
    await new Promise<void>(r => model.listen(0, '127.0.0.1', r))
    const port = (model.address() as { port: number }).port
    writeFileSync(join(home,'config.toml'), [
      'model = "gpt-5.5"', 'model_provider = "fixture"', '[model_providers.fixture]', 'name="loopback"', 'wire_api="responses"',
      'supports_websockets=false', 'stream_max_retries=0', 'request_max_retries=0', `base_url="http://127.0.0.1:${port}/v1"`,
    ].join('\n'))
    const env = { ...process.env, CODEX_HOME:home }
    const p = new CodexProcess({ command: exe!, args: [] }, ['app-server','--listen','stdio://'],cwd,env,{
      notification: (method, args) => { if (method === 'error') fault = JSON.stringify(args) },
      request: (id, method, args) => {
        if (method !== 'item/tool/call' || args.tool !== TEAM_TOOL || !team) { p.respondError(id, 'Not authorized by this test'); return }
        calls.push(args); p.respond(id, team.call(string(args.threadId), string(args.callId), args.arguments))
      },
      exit: () => {},
    })
    client = p; await p.initialize(true)
    const started = await p.request('thread/start', { cwd, sandbox:'read-only', approvalPolicy:'never', dynamicTools:[teamTool] })
    const lead = string(object(started.thread).id); expect(lead).toBeTruthy()
    team = new CodexTeam(join(home,'private.sqlite'),lead); team.toggle(true)
    await p.request('turn/start', { threadId:lead, input:[{type:'text',text:'Local test fixture; no other tools.'}] })
    await vi.waitFor(() => { expect(fault).toBe(''); expect(calls).toHaveLength(1); expect(returned).toContain('native-team-call') }, {timeout:18_000})
    expect(calls[0]).toMatchObject({ threadId: lead, tool: TEAM_TOOL, callId:'native-team-call' })
    expect(team.summary()).toContain('offline binary test')
  } finally {
    await client?.close(); team?.close(); model.closeAllConnections(); await new Promise<void>(r => model.close(() => r()))
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) }
    catch (error) { if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error }
  }
}, 45_000)
