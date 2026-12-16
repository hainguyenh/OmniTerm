/** Only complete, unambiguous single-line commands displayed at a known prompt.
 * Never infer intent from a script, arbitrary output, partial tokens, or command history. */
export function isStopCommand(line: string): boolean {
  return /^\s*(?:PS [^>\r\n]*>|[A-Za-z]:\\[^>\r\n]*>|\S*[$#%]|[❯›➜λ])\s*(?:(?:exit|logout|stop|\/stop|\/exit|\/quit)|(?:kill|stop-process)\s+(?:-id\s+)?\d+|(?:npm|pnpm|yarn)\s+(?:run\s+)?stop|docker\s+stop\s+[\w.-]+)\s*$/i.test(line)
    && !/[\r\n]/.test(line)
}
