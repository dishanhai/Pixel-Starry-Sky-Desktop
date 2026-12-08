import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'

/** Local metadata only: no filesystem tools, native agent spawning, or approval decisions here. */
export const TEAM_TOOL = 'pixelsky_team'
const actions = ['status', 'add', 'claim', 'release', 'submit', 'review', 'message', 'inbox', 'outbox'] as const
export const teamTool = {
  type: 'function', name: TEAM_TOOL,
  description: 'Coordinate this PixelSky team after the user enables /team on. status lists actual members and tasks; add(title,requires?:task IDs); claim/release(task); submit(task,artifact: exact text/patch or immutable revision, evidence: what to check); review(task,version: exact digest from status,verdict: pass|changes,evidence); message(to: member thread ID,text) queues a private message; inbox retrieves your messages; outbox shows queue/retrieval or native transport status. Only the author can submit; a different team member must review the current version. Use native collaboration for spawning, waking and push delivery; a queued message does not wake anyone.',
  inputSchema: { type: 'object', required: ['action'], additionalProperties: false, properties: {
    action: { type: 'string', enum: actions }, title: { type: 'string' }, requires: { type: 'array', items: { type: 'integer' } },
    task: { type: 'integer' }, artifact: { type: 'string' }, version: { type: 'string' }, evidence: { type: 'string' },
    verdict: { type: 'string', enum: ['pass', 'changes'] }, to: { type: 'string' }, text: { type: 'string' },
  } },
}

type Input = Record<string, unknown>
type Task = { id: number; title: string; dependencies: string; owner: string | null; state: string; version: string | null; artifact: string | null; evidence: string | null }
type Delivery = 'queued' | 'retrieved' | 'native-accepted' | 'native-failed' | 'native-interrupted'
const requiredText = (value: unknown, name: string, max: number) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Invalid ${name} (1–${max} characters).`)
  return value
}
const record = (value: unknown): Input => value && typeof value === 'object' && !Array.isArray(value) ? value as Input : {}
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const teamScopeKey = (cwd: string, thread: string) => digest(JSON.stringify([cwd, thread]))
const schema = `
  CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, name TEXT NOT NULL, parent TEXT);
  CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, title TEXT NOT NULL, dependencies TEXT NOT NULL, owner TEXT, state TEXT NOT NULL DEFAULT 'open', version TEXT, artifact TEXT, evidence TEXT);
  CREATE TABLE IF NOT EXISTS audits(id INTEGER PRIMARY KEY, task INTEGER, version TEXT, reviewer TEXT, verdict TEXT, evidence TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS mail(id INTEGER PRIMARY KEY, sender TEXT, recipient TEXT, text TEXT, delivery TEXT, at INTEGER);
  CREATE INDEX IF NOT EXISTS receiver ON mail(recipient, delivery, id);
  CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, result TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(enabled INTEGER);
  INSERT INTO settings SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM settings);`
export type TeamReply = { success: boolean; contentItems: { type: 'inputText'; text: string }[] }
const reply = (success: boolean, value: unknown): TeamReply => ({ success, contentItems: [{ type: 'inputText', text: JSON.stringify(value) }] })

/** One database per PixelSky session + working directory + native root thread, outside the repository.
 * SQLite's write transaction covers eligibility, receipt and mutation together, even across connections. */
export class CodexTeam {
  private db?: DatabaseSync
  constructor(private readonly file: string, readonly lead: string) {}
  private open(create = false) {
    if (this.db) return this.db
    if (!create && (this.file === ':memory:' || !existsSync(this.file))) return undefined
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined
    if (!sqlite?.DatabaseSync) throw new Error('当前运行时没有 SQLite，团队管理不可用。')
    const db = new sqlite.DatabaseSync(this.file)
    try {
      db.exec('PRAGMA busy_timeout=1500;' + schema)
      db.prepare('INSERT OR IGNORE INTO members VALUES(?, ?, NULL)').run(this.lead, '主智能体')
      this.db = db
      return db
    } catch (error) { db.close(); throw error }
  }
  close() { this.db?.close(); this.db = undefined }
  enabled() { return this.open()?.prepare('SELECT enabled FROM settings').get()?.enabled === 1 }
  toggle(on: boolean) { this.open(on)?.prepare('UPDATE settings SET enabled=?').run(on ? 1 : 0) }
  private member(id: string) { return !!this.db?.prepare('SELECT 1 FROM members WHERE id=?').get(id) }
  private task(id: unknown): Task {
    if (!Number.isSafeInteger(id)) throw new Error('Invalid task ID.')
    const row = this.db!.prepare('SELECT * FROM tasks WHERE id=?').get(id as number)
    if (!row) throw new Error('Task does not exist in this team.')
    return row as Task
  }
  private snapshot() {
    const db = this.db!
    return {
      members: db.prepare('SELECT * FROM members ORDER BY rowid').all(),
      tasks: db.prepare('SELECT id,title,dependencies,owner,state,version FROM tasks ORDER BY id DESC LIMIT 100').all()
        .map(t => ({ id: t.id, title: t.title, owner: t.owner, state: t.state, version: t.version, dependencies: JSON.parse(String(t.dependencies)) as number[] })),
      audits: db.prepare('SELECT * FROM audits ORDER BY id DESC LIMIT 12').all(),
    }
  }
  summary(detail?: string) {
    if (!this.enabled()) return '团队管理未开启。输入 /team on 启用当前本地 Codex 对话；其他对话不受影响。'
    const snap = this.snapshot()
    if (detail === 'messages') {
      const rows = this.db!.prepare('SELECT sender,recipient,delivery,text FROM mail ORDER BY id DESC LIMIT 20').all()
      return rows.length ? rows.map(m => `${m.sender} → ${m.recipient} · ${m.delivery}\n${m.text}`).join('\n\n') : '还没有可核实的队内通信。'
    }
    if (detail && /^#?\d+$/.test(detail)) {
      const id = Number(detail.replace('#', ''))
      const t = this.task(id)
      const audits = this.db!.prepare('SELECT version,reviewer,verdict,evidence FROM audits WHERE task=? ORDER BY id DESC LIMIT 20').all(id)
      return [`#${id} ${t.title} · ${t.state}`, t.version, t.artifact, t.evidence, ...audits.map(a => `${a.version} · ${a.reviewer} · ${a.verdict}: ${a.evidence}`)].filter(Boolean).join('\n')
    }
    const labels: Record<string, string> = { open: '待领取', claimed: '执行中', review: '待交叉审计', changes: '需修改', done: '审计通过' }
    const mail = this.db!.prepare('SELECT delivery, COUNT(*) AS n FROM mail GROUP BY delivery').all()
    const names = new Map(snap.members.map(m => [m.id, m.name]))
    return ['Codex 智能体团队 · ' + snap.members.map(m => m.name).join('、'),
      ...(snap.tasks.length ? snap.tasks.slice(0, 12).map(t => `#${t.id} ${labels[String(t.state)]} · ${t.title}${t.owner ? ' · ' + names.get(t.owner) : ''}`) : ['共享任务池为空。请在对话中说明要分工与交叉审计的任务。']),
      ...(mail.length ? ['通信：' + mail.map(x => `${x.delivery} ${x.n}`).join(' · ')] : []),
      ...snap.audits.slice(0, 3).map(a => `审计 #${a.task} · ${names.get(a.reviewer)} · ${a.verdict} · ${String(a.version).slice(0, 10)}`),
      '/team #编号 查看交付与审计证据；/team messages 查看真实通信；/team off 暂停。'].join('\n')
  }
  /** Actual native calls only. Never accept a model-provided sender/role or use the shared MCP URL as identity. */
  call(actor: string, callId: string, args: unknown): TeamReply {
    if (!this.enabled() || !this.member(actor)) return reply(false, { error: 'Team unavailable for this thread. In the owning conversation use /team on.' })
    const db = this.db!
    if (!callId || callId.length > 256) return reply(false, { error: 'Missing native call ID.' })
    if (record(args).action === 'status') {
      try { return reply(true, this.perform(actor, record(args))) } catch (error) { return reply(false, { error: (error as Error).message }) }
    }
    const key = JSON.stringify([actor, callId])
    db.exec('BEGIN IMMEDIATE')
    try {
      const seen = db.prepare('SELECT result FROM receipts WHERE id=?').get(key)
      if (seen) { db.exec('COMMIT'); return JSON.parse(String(seen.result)) as TeamReply }
      let result: TeamReply
      db.exec('SAVEPOINT action')
      try { result = reply(true, this.perform(actor, record(args))) }
      catch (error) { db.exec('ROLLBACK TO action'); result = reply(false, { error: (error as Error).message }) }
      db.exec('RELEASE action')
      db.prepare('INSERT INTO receipts VALUES(?,?)').run(key, JSON.stringify(result))
      db.exec('COMMIT')
      return result
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  private perform(actor: string, a: Input): unknown {
    const db = this.db!
    switch (a.action) {
      case 'status': {
        if (a.task !== undefined) {
          const t = this.task(a.task)
          return { ...t, dependencies: JSON.parse(t.dependencies), audits: db.prepare('SELECT * FROM audits WHERE task=? ORDER BY id DESC LIMIT 24').all(t.id) }
        }
        return this.snapshot()
      }
      case 'add': {
        const deps = a.requires ?? []
        if (!Array.isArray(deps) || deps.length > 16) throw new Error('Invalid dependencies.')
        for (const dep of deps) this.task(dep) // only existing tasks may be prerequisites: graph is acyclic by construction
        const title = requiredText(a.title, 'title', 180)
        return { task: Number(db.prepare('INSERT INTO tasks(title, dependencies) VALUES(?,?)').run(title, JSON.stringify([...new Set(deps)])).lastInsertRowid) }
      }
      case 'message': {
        const to = requiredText(a.to, 'recipient', 180)
        if (!this.member(to)) throw new Error('Recipient is not in this team.')
        const id = this.mail(actor, to, requiredText(a.text, 'text', 4096), 'queued')
        return { id, delivery: 'queued', wokeAgent: false }
      }
      case 'outbox': return { messages: db.prepare('SELECT id,recipient,text,delivery,at FROM mail WHERE sender=? ORDER BY id DESC LIMIT 40').all(actor) }
      case 'inbox': {
        const rows = db.prepare("SELECT id,sender,text,at FROM mail WHERE recipient=? AND delivery='queued' ORDER BY id LIMIT 24").all(actor)
        for (const row of rows) db.prepare("UPDATE mail SET delivery='retrieved' WHERE id=?").run(row.id!)
        return { retrieved: rows } // tool retrieval, not evidence that the model understood the content
      }
      case 'claim': case 'release': case 'submit': case 'review': break
      default: throw new Error('Unknown team action.')
    }
    const t = this.task(a.task)
    const blocked = () => (JSON.parse(t.dependencies) as number[]).some(id => this.task(id).state !== 'done')
    if (a.action === 'claim') {
      if (t.owner !== null || t.state !== 'open' || blocked()) throw new Error('Task is already claimed or has unfinished prerequisites.')
      db.prepare("UPDATE tasks SET owner=?, state='claimed' WHERE id=?").run(actor, t.id)
      return { task: t.id, owner: actor }
    }
    if (a.action === 'review') {
      if (!t.owner || t.owner === actor || t.state !== 'review' || a.version !== t.version || blocked()) throw new Error('Independent reviewer, current submitted version and complete prerequisites required.')
      if (a.verdict !== 'pass' && a.verdict !== 'changes') throw new Error('Invalid verdict.')
      const evidence = requiredText(a.evidence, 'review evidence', 4096)
      db.prepare('INSERT INTO audits(task,version,reviewer,verdict,evidence,at) VALUES(?,?,?,?,?,?)')
        .run(t.id, t.version, actor, a.verdict, evidence, Date.now())
      db.prepare('UPDATE tasks SET state=? WHERE id=?').run(a.verdict === 'pass' ? 'done' : 'changes', t.id)
      return { task: t.id, version: t.version, verdict: a.verdict, reviewer: actor }
    }
    if (actor !== t.owner) throw new Error('Only the task owner can release or submit it.')
    if (a.action === 'release') {
      if (t.artifact !== null) throw new Error('Cannot release a submitted artifact; the author remains accountable.')
      db.prepare("UPDATE tasks SET owner=NULL,state='open' WHERE id=?").run(t.id)
      return { task: t.id, state: 'open' }
    }
    if (blocked()) throw new Error('Unfinished prerequisites.')
    const artifact = requiredText(a.artifact, 'artifact snapshot or immutable revision', 24576)
    const evidence = requiredText(a.evidence, 'submission evidence', 4096)
    let version = t.version
    if (!version || t.artifact !== artifact || t.evidence !== evidence) {
      const prerequisites = (JSON.parse(t.dependencies) as number[]).map(id => this.task(id).version)
      version = digest(JSON.stringify([version, artifact, evidence, prerequisites]))
      db.prepare("UPDATE tasks SET artifact=?,evidence=?,version=?,state='review' WHERE id=?").run(artifact, evidence, version, t.id)
      // A stale downstream review cannot pass by replaying its old digest, even after the parent gets reapproved.
      db.prepare(`WITH RECURSIVE dep(id) AS (SELECT ? UNION SELECT t.id FROM tasks t, json_each(t.dependencies) j JOIN dep ON j.value=dep.id)
        UPDATE tasks SET state='changes',version=NULL WHERE id IN dep AND id<>? AND artifact IS NOT NULL`).run(t.id, t.id)
    }
    return { task: t.id, version, state: this.task(t.id).state }
  }
  private mail(sender: string, to: string, text: string, delivery: Delivery) {
    return Number(this.db!.prepare('INSERT INTO mail(sender,recipient,text,delivery,at) VALUES(?,?,?,?,?)')
      .run(sender, to, text.slice(0, 4096), delivery, Date.now()).lastInsertRowid)
  }
  /** Events are accepted only from a known member in THIS owning process. A target seen only in wait/send is not a member. */
  observe(thread: string, item: Input) {
    if (!this.enabled() || !this.member(thread)) return
    const id = typeof item.id === 'string' ? item.id : ''
    if (!id || id.length > 256) return
    const db = this.db!
    const targets = (Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []).filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 180)
    const tool = String(item.tool ?? '').replaceAll('_', '').toLowerCase()
    const add = (target: string, label: unknown) => db.prepare('INSERT OR IGNORE INTO members VALUES(?,?,?)')
      .run(target, typeof label === 'string' && label ? label.slice(-120) : target.slice(0, 12), thread)
    if (item.type === 'subAgentActivity' && item.kind === 'started' && item.status !== 'failed' && typeof item.agentThreadId === 'string' && item.agentThreadId && item.agentThreadId.length <= 180) {
      add(item.agentThreadId, item.agentPath); return
    }
    // Native children do not necessarily inherit dynamic tools. An explicit, standalone
    // public control message can mutate the same ledger, but never returns private inbox data.
    if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text.startsWith('PIXELSKY_TEAM ') && item.text.length <= 32768) {
      let args: Input
      try { args = record(JSON.parse(item.text.slice('PIXELSKY_TEAM '.length))) } catch { return }
      if (!['add', 'claim', 'release', 'submit', 'review'].includes(String(args.action))) return
      const answer = this.call(thread, 'public:' + id, args)
      return `团队回执 · ${thread} · ${String(args.action)}：${answer.contentItems[0]?.text}`
    }
    if (item.type !== 'collabAgentToolCall' && item.type !== 'collabToolCall') return
    if (item.senderThreadId !== thread) return
    if (tool === 'spawnagent' && item.status === 'completed') { for (const t of targets) add(t, null); return }
    if (!['sendmessage', 'sendinput', 'followuptask'].includes(tool)) return
    const state = item.status === 'completed' ? 'native-accepted' : item.status === 'failed' ? 'native-failed' : item.status === 'interrupted' ? 'native-interrupted' : null
    if (!state) return
    for (const to of new Set(targets)) {
      if (!this.member(to)) continue
      const key = JSON.stringify(['native', thread, id, to])
      db.exec('BEGIN IMMEDIATE')
      try {
        if (db.prepare('INSERT OR IGNORE INTO receipts VALUES(?,?)').run(key, 'null').changes) this.mail(thread, to, String(item.prompt ?? ''), state)
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
    }
  }
}
