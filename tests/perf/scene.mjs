/** Made-up data for the performance test: a long conversation and the reply streamed onto it. */

const WORDS = 'greeting reader language folder module function value check result note'.split(' ')

const sentence = (seed, length = 14) =>
  `${Array.from({ length }, (_, i) => WORDS[(seed * 7 + i * 3) % WORDS.length]).join(' ')}.`

const code = (seed) =>
  [
    '```ts',
    `export function greet${seed}(name: string): string {`,
    `  const words = ['hello', 'hei', 'hej']`,
    `  return words.map((word) => \`\${word}, \${name}\`).join(' / ')`,
    '}',
    '```',
  ].join('\n')

const answer = (seed) =>
  [
    `### Step ${seed}`,
    sentence(seed, 30),
    [1, 2, 3, 4].map((n) => `- **Item ${n}**: ${sentence(seed + n)} See \`src/greet${n}.ts\`.`).join('\n'),
    code(seed),
    sentence(seed + 9, 20),
  ].join('\n\n')

const tool = (id, kind, title, diffs = []) => ({
  type: 'tool',
  id,
  title,
  kind,
  status: 'completed',
  locations: [],
  output: null,
  diffs,
})

const user = (turn, sentMs, doneMs) => ({
  type: 'user',
  text: `Made-up request ${turn}: ${sentence(turn)}`,
  attachments: [],
  sentMs,
  ...(doneMs === null ? {} : { doneMs }),
})

export const FIRST_TEXT = 'Made-up request 0:'
export const END_TEXT = 'END-OF-STREAM'

/** Six entries a turn; the last turn is still running and its reply is the one streamed. */
export function longConversation(turns = 100) {
  const entries = []
  const start = Date.now() - turns * 120_000
  for (let turn = 0; turn < turns - 1; turn++) {
    const sent = start + turn * 120_000
    entries.push(
      user(turn, sent, sent + 60_000),
      tool(`read-${turn}`, 'read', `Read src/greet${turn}.ts`),
      tool(`edit-${turn}`, 'edit', `Edit src/greet${turn}.ts`, [
        { path: `C:/demo/demo-project/src/greet${turn}.ts`, added: 3, removed: 1 },
      ]),
      { type: 'agent', text: `Looking at file ${turn} before changing it.` },
      tool(`run-${turn}`, 'execute', `Run pnpm test greet${turn}`),
      { type: 'agent', text: answer(turn) },
    )
  }
  entries.push(
    user(turns - 1, Date.now() - 30_000, null),
    tool('read-last', 'read', 'Read src/greet.ts'),
    { type: 'agent', text: 'Working on it.\n\n' },
  )
  return entries
}

/** The same conversation waiting on a command: the chat works, and no text streams. */
export function waitingConversation(turns = 100) {
  const entries = longConversation(turns)
  entries.push({ ...tool('run-last', 'execute', 'Run pnpm test greet'), status: 'running' })
  return entries
}

/** The reply in `updates` chunks, ending with `END_TEXT`. */
export function chunks(updates) {
  let text = ''
  for (let seed = 0; text.length < updates * 36; seed++) text += `${answer(seed + 500)}\n\n`
  const size = Math.ceil(text.length / (updates - 1))
  const out = Array.from({ length: updates - 1 }, (_, i) => text.slice(i * size, (i + 1) * size))
  return [...out, `\n\n${END_TEXT}`]
}
