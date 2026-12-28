import { readFileSync } from 'node:fs'
import { sectionsFor } from './messageFields'

interface Sample {
  message: { header: { messageId: number, version: string }, body: { type: string } }
  hex: string
}

type Samples = Record<string, Record<string, Sample>>
export declare const data: Samples

// 仅发送可编码的单帧样本到浏览器，跳过故障、分包和不适用的版本。
export default {
  watch: ['../../../examples/fixtures/message-matrix.json'],
  load([file]: string[]) {
    const samples: Samples = {}
    for (const { name, input, expected } of JSON.parse(readFileSync(file, 'utf8')).fixtures) {
      if (!/^matrix-\d{4}-[\dA-F]{4}-encode$/i.test(name) || expected.kind !== 'wire') continue
      const { message } = input
      const { version, messageId } = message.header
      const id = messageId.toString(16).toUpperCase().padStart(4, '0')
      sectionsFor(id, version, expected.hex)
      samples[id] ??= {}
      samples[id][version] = { message, hex: expected.hex }
    }
    return samples
  },
}
