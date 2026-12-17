import assert from 'node:assert/strict'
import test from 'node:test'
import { build, createLogger } from 'vite'

test('production CSS preserves Markdown and agent search highlights without minifier warnings', async () => {
  const warnings = []
  const logger = createLogger('warn')
  logger.warn = (message) => warnings.push(message)
  const result = await build({
    configFile: false,
    customLogger: logger,
    build: {
      write: false,
      rolldownOptions: {
        input: [
          'ui/ide/features/viewers/markdown/Markdown.module.css',
          'ui/ide/features/agents/Session.module.css',
        ],
      },
    },
  })
  const css = [result].flat().flatMap((bundle) => bundle.output)
    .filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
    .map((item) => item.source).join('\n')
  for (const name of ['markdown-selection-match', 'markdown-find', 'markdown-find-current', 'agent-find', 'agent-find-current']) {
    assert.ok(css.includes(`::highlight(${name})`), `Lost ::highlight(${name})`)
  }
  assert.deepEqual(warnings.filter((message) => message.includes('[lightningcss minify]')), [])
})
