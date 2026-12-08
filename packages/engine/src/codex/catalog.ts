import { EFFORTS, autoImageInput, type EngineCatalog, type EngineModel, type Effort } from '@pixelsky/protocol'
import { describeError, logger } from '../log'
import { CodexProcess, array, object, string } from './process'

const log = logger('engine.codex')

async function codexModels(proc: CodexProcess): Promise<EngineModel[]> {
  const models: EngineModel[] = []
  let cursor: string | null = null
  const seen = new Set<string>()
  do {
    const page = await proc.request('model/list', { cursor, limit: 100, includeHidden: false })
    for (const raw of array(page.data)) {
      const model = object(raw),
        id = string(model.model || model.id)
      if (!id) continue
      const efforts = array(model.supportedReasoningEfforts)
        .map(e => string(object(e).reasoningEffort))
        .filter((e): e is Effort => EFFORTS.includes(e as Effort))
      // Fast：新版在 serviceTiers 里列 priority（名字叫 Fast），老版只有 additionalSpeedTiers: ['fast']
      const tiers = array(model.serviceTiers).map(t => string(object(t).id))
      const fastTier = tiers.includes('priority')
        ? 'priority'
        : array(model.additionalSpeedTiers).map(string).includes('fast')
          ? 'fast'
          : undefined
      const defaultEffort = EFFORTS.includes(model.defaultReasoningEffort as Effort)
        ? (model.defaultReasoningEffort as Effort)
        : null
      models.push({
        id,
        label: string(model.displayName) || id,
        efforts,
        defaultEffort,
        inputModalities: array(model.inputModalities ?? ['text', 'image']).map(string),
        isDefault: model.isDefault === true,
        ...(fastTier ? { fastTier } : {}),
        ...(tiers.includes('ultrafast') ? { ultrafast: true } : {}),
      })
    }
    cursor = string(page.nextCursor) || null
    if (cursor && seen.has(cursor)) throw new Error('Codex model pagination repeated')
    if (cursor) seen.add(cursor)
  } while (cursor && seen.size < 20)
  return models
}

export async function codexCatalog(proc: CodexProcess, includeLayers = false) {
  const [models, auth, config] = await Promise.all([
    codexModels(proc),
    proc.request('account/read', { refreshToken: false }).catch(error => {
      log.warn('Could not read the Codex account; its type is unknown', { error: describeError(error) })
      return null
    }),
    proc.request('config/read', { includeLayers }).catch(error => {
      // Older/custom servers can reject the layers option; effective config is still required.
      if (!includeLayers) throw error
      return proc.request('config/read', { includeLayers: false })
    }),
  ])
  const catalog: EngineCatalog = {
    outputStyles: [],
    currentOutputStyle: null,
    models,
    currentModel: string(object(config.config).model) || null,
    currentProvider: string(object(config.config).model_provider) || 'openai',
    // undefined means the RPC failed, while null means there is no signed-in account.
    authType: auth ? string(object(auth.account).type) || null : undefined,
  }
  // Quota is read separately by the host, not by model discovery or thread startup.
  return { catalog, auth, config }
}

/**
 * 当前模型能不能看图（发图片前拦不能看的）：
 * - 平台会话按平台的模型资料（autoImageInput：内置模型表、名字、Responses 协议默认能看）；线路里的模型不一定在 Codex 目录里；
 * - 其余按 Codex 的模型目录；目录里没有这个模型（本机 Codex 版本旧、自定义接口的模型）不拦，交给服务端判断
 */
export function codexModelSees(catalog: EngineCatalog | null, model: string | null, platform: boolean): boolean {
  if (platform && model) return autoImageInput(model, 'responses').images
  const found = model ? catalog?.models?.find(m => m.id === model) : undefined
  return found ? found.inputModalities.includes('image') : true
}
