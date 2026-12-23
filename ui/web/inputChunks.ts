/** The server takes at most this much terminal input in one message. */
export const MAX_INPUT_BYTES = 512 * 1024

const utf8Bytes = (point: number): number =>
  point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4

/** `data` in pieces the server takes, never splitting a character. */
export function inputChunks(data: string, limit = MAX_INPUT_BYTES): string[] {
  // Three bytes per UTF-16 unit at most: typing never needs a second look.
  if (data.length * 3 <= limit) return [data]
  const chunks: string[] = []
  let start = 0
  let end = 0
  let size = 0
  for (const character of data) {
    const bytes = utf8Bytes(character.codePointAt(0) ?? 0)
    if (size + bytes > limit) {
      chunks.push(data.slice(start, end))
      start = end
      size = 0
    }
    end += character.length
    size += bytes
  }
  chunks.push(data.slice(start))
  return chunks
}
