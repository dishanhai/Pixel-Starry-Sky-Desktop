/** Interactive approval is an additional admission check; native tool permissions still apply. */
export function sensitiveInstruction(instruction: string): string | undefined {
  return instruction
    .split(/[\n。；;]/)
    .map(s => s.trim())
    .find(
      s =>
        !/^(?:不要|禁止|不得|never\b|do not\b)/i.test(s) &&
        /强制推送|永久删除|清空生产|部署到生产|\bgit\s+push\b[^\n]*\s(?:--force(?:-with-lease)?|-f)\b|\b(?:delete|drop|truncate)\s+(?:the\s+)?(?:production|database)\b|\bdeploy\s+to\s+production\b/i.test(
          s,
        ),
    )
}
