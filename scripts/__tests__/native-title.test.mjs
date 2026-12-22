import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import ts from 'typescript'

const root = fileURLToPath(new URL('../../', import.meta.url))

/** Lines where a DOM element gets a native `title`, which the browser shows on top of the app's tooltip. */
function nativeTitles(name, text) {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found = []
  const visit = (node) => {
    let hit = false
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText()
      // A frame's title is its accessible name.
      hit = /^[a-z]/.test(tag) && tag !== 'iframe'
        && node.attributes.properties.some((item) => ts.isJsxAttribute(item) && item.name.getText() === 'title')
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      hit = ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'title' && node.left.getText() !== 'document.title'
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const [first] = node.arguments
      hit = node.expression.name.text === 'setAttribute' && !!first && ts.isStringLiteral(first) && first.text === 'title'
    }
    if (hit) found.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

test('finds every way to set a native title', () => {
  assert.deepEqual(nativeTitles('a.tsx', '<b title="x" />\n;<Dialog title="x" />\n;<iframe title="x" />'), ['a.tsx:1'])
  assert.deepEqual(nativeTitles('a.ts', 'el.title = "x"\nel.setAttribute("title", "x")\ndocument.title = "x"'), ['a.ts:1', 'a.ts:2'])
})

test('DOM elements use the app tooltip (Tooltip, tooltipAttrs, setTooltip) instead of a native title', () => {
  const found = readdirSync(join(root, 'ui'), { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && !/(^|\/)(__tests__|node_modules|dist)\/|\.test\.|bindings\.ts$/.test(file))
    .flatMap((file) => nativeTitles(`ui/${file}`, readFileSync(join(root, 'ui', file), 'utf8')))
  assert.deepEqual(found, [])
})
