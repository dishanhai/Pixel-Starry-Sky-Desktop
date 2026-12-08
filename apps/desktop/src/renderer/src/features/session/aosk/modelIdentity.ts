import { tr } from '@/i18n/core'

export function aoskModelLabel(receipt: { model?: string; requestedModel?: string; reportedModel?: string | null }) {
  if (receipt.reportedModel === undefined && (receipt.model === 'L0' || receipt.model === 'AOSK')) return receipt.model
  const reported = receipt.reportedModel || tr('aoskRoute.modelUnknown')
  return receipt.requestedModel && receipt.requestedModel !== receipt.reportedModel
    ? `${reported} · ${tr('aoskRoute.requestedModel', { model: receipt.requestedModel })}`
    : reported
}
