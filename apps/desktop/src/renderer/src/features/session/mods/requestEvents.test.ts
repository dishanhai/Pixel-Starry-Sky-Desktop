import { describe, expect, it } from 'vitest'
import type { EngineEvent } from '@pixelsky/protocol'
import { appendNote, observedSessionEvent, requestNote, watchRequestNotes, type RequestNote } from './requestEvents'
function event(raw: unknown): EngineEvent { return raw as EngineEvent }
describe('session-scoped metadata observation', () => {
  it('does not emit private content, tools, deltas, unstructured errors or prompts', () => {
    const sentinel = 'private-secret-payload'
    for (const raw of [{type:'item_delta', delta: sentinel}, {type:'item_started',item:{kind:'assistant',text:sentinel}},
      {type:'item_completed', item:{kind:'tool',output:sentinel}}, {type:'item_completed',item:{kind:'reasoning',text:sentinel}},
      {type:'item_started',item:{kind:'user',text:sentinel}}])
      expect(requestNote(event(raw),'A',2)).toBeUndefined()
    for (const raw of [{ type:'request_retry',retry:{turnId:'A',reason:sentinel,attempt:2} },
      {type:'turn_completed',turnId:'A',outcome:'failed',error:sentinel}, {type:'item_completed',item:{kind:'notice',level:'error',id:'n',text:sentinel,detail:sentinel,error:{status:429}}}])
      expect(JSON.stringify(requestNote(event(raw),'A',2))).not.toContain(sentinel)
  })
  it('separates configured request, route receipt, usage and status without claiming final execution', () => {
    expect(requestNote(event({ type:'turn_started',turnId:'A',execution:{model:'requested'} }),null,1))
      .toEqual({ kind:'start',model:'requested',turn:'A',at:1 })
    expect(requestNote(event({type:'item_completed',item:{kind:'notice',id:'r',modelReroute:{from:'requested',to:'routed',at:3,turnId:'A'}}}),null,4))
      .toEqual({ kind:'route',turn:'A',at:3,id:'r',from:'requested',model:'routed' })
    const c = { source:'request', stale:false, model:'maybe', observedAt:5, input:0, cacheRead:null, output:3 }
    expect(requestNote(event({type:'context',context:c}),'A',9))
      .toEqual({kind:'counters',turn:'A',at:5,input:0,cached:undefined,output:3})
    for (const x of [{saved:true},{stale:true},{source:'diagnostic'}])
      expect(requestNote(event({type:'context',context:{...c,...x}}),'A',9)).toBeUndefined()
  })
  it('does not cross sessions and removes listeners on close', () => {
    let seen=0
    const off=watchRequestNotes('A',()=>seen++)
    const e=event({type:'turn_started',turnId:'turn-1'})
    observedSessionEvent('B',null,e); expect(seen).toBe(0)
    observedSessionEvent('A',null,e); expect(seen).toBe(1)
    off(); observedSessionEvent('A',null,e); expect(seen).toBe(1)
  })
  it('deduplicates structured IDs and bounds the journal at 20 without disturbing another turn', () => {
    const n: RequestNote={kind:'usage',turn:'A',at:0,id:'m'}
    let notes=appendNote([],n)
    expect(appendNote(notes,n)).toBe(notes)
    notes=appendNote(notes,{...n,turn:'B'}); expect(notes.length).toBe(2)
    for(let i=1;i<=40;i++) notes=appendNote(notes,{...n,id:'r'+i})
    expect(notes).toHaveLength(20); expect(notes[0]?.id).toBe('r21')
  })
})
