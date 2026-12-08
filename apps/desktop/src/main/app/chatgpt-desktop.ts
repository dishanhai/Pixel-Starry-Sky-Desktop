import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

const AUMID = 'OpenAI.Codex_2p2nqsd0c76g0!App'
const activate = [
  "$ErrorActionPreference = 'Stop'",
  "if (-not (Get-StartApps | Where-Object AppID -eq '" + AUMID + "')) { exit 44 }",
  `Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe') -ArgumentList 'shell:AppsFolder\\${AUMID}'`,
].join('; ')

/** Activate the registered app, leaving mode selection and local permissions to ChatGPT. */
export async function openChatGptDesktop(platform = process.platform): Promise<void> {
  if (platform !== 'win32') throw new Error('This ChatGPT Desktop shortcut is available on Windows only.')
  try {
    await promisify(execFile)(
      win32.join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', activate],
      { windowsHide: true, timeout: 10_000 },
    )
  } catch (error) {
    if ((error as { code?: number }).code === 44) {
      throw new Error('未找到 ChatGPT 桌面版，请先从 Microsoft Store 安装。 / Install ChatGPT Desktop from Microsoft Store first.')
    }
    throw error
  }
}
