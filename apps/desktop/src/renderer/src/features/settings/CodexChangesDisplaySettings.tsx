import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'
import { Segmented } from '@/ui'
import { SettingRow } from './SettingRow'
import { setCodexChangesDisplay, useCodexChangesDisplay } from './codexChangesDisplay'

export function CodexChangesDisplaySettings() {
  useI18n()
  const value = useCodexChangesDisplay()
  const title = tr('session.codexChanges.setting')
  return (
    <SettingRow
      title={title}
      description={tr('session.codexChanges.settingHint')}
      control={
        <Segmented
          label={title}
          options={[
            { value: 'pill', label: tr('session.codexChanges.pill') },
            { value: 'bar', label: tr('session.codexChanges.bar') },
          ]}
          value={value}
          onChange={setCodexChangesDisplay}
        />
      }
    />
  )
}
