<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Section } from './messageFields'

const props = defineProps<{ sections?: Section[], initialPath?: string }>()
const example = [
  { name: '起始标识', hex: '7E', value: '帧开始', note: '从这里开始数偏移量。帧内部遇到 7E 时需要转义。' },
  { name: '消息 ID', hex: '80 01', value: '0x8001', note: '平台通用应答。要知道平台回复了哪种消息，还要看消息体中的应答消息 ID。' },
  { name: '消息体属性', hex: '00 05', value: '5 字节', note: '这条消息未加密、未分包，沿用 2011 和 2013 共用的报文头。长度只计算消息体。' },
  { name: '终端手机号', hex: '00 00 00 00 00 01', value: '000000000001', note: '每个 BCD 字节表示两位十进制数字。这里 6 个字节共 12 位，前导零也保留。' },
  { name: '平台流水号', hex: '00 2A', value: '42', note: '平台给这条应答分配的流水号。要匹配终端发出的请求，请看后面的 00 29。' },
  { name: '应答流水号', hex: '00 29', value: '41', note: '这是终端原请求的流水号。去发送记录里找流水号为 41 的位置上报。' },
  { name: '应答消息 ID', hex: '02 00', value: '0x0200', note: '平台回复的是位置上报。消息 JSON 用十进制表示这个值，显示为 512。' },
  { name: '结果', hex: '00', value: '成功', note: '结果码 0 表示平台已成功处理这条请求。' },
  { name: '校验码', hex: '84', value: '0x84', note: '从 80 01 到结果字节 00，逐字节异或得到 84。计算时使用转义前的数据，不含首尾标识。' },
  { name: '结束标识', hex: '7E', value: '帧结束', note: '最后一个字节的偏移是 19，算上首尾标识，这条报文共 20 字节。' },
]
const sections = computed<Section[]>(() => props.sections ?? [
  { name: '平台通用应答', fields: example.map(f => ({ ...f, path: '' })) },
])
const section = ref(Math.max(0, sections.value.findIndex(s => s.fields.some(f => f.path === props.initialPath))))
const fields = computed(() => sections.value[section.value].fields)
const selected = ref(props.sections ? Math.max(0, fields.value.findIndex(f => f.path === props.initialPath)) : 5)
const field = computed(() => fields.value[selected.value])
const bytes = computed(() => {
  const all = sections.value.flatMap(s => s.fields)
  const index = all.indexOf(field.value)
  return {
    before: all.slice(0, index).map(f => f.hex).join(' '),
    after: all.slice(index + 1).map(f => f.hex).join(' '),
  }
})
const offset = computed(() => {
  const start = bytes.value.before ? bytes.value.before.split(' ').length : 0
  const end = start + field.value.hex.split(' ').length - 1
  return end === start ? String(start) : start + '–' + end
})
</script>

<template>
  <section class="frame-demo" :class="{ expanded: props.sections }"
    :aria-label="props.sections ? '完整报文与字段' : '平台通用应答字节示例'">
    <template v-if="props.sections">
      <div class="wire" aria-label="已转义的完整帧">{{ bytes.before }} <mark>{{ field.hex }}</mark> {{ bytes.after }}</div>
      <div class="parts" role="group" aria-label="报文分段">
        <button v-for="(part, i) in sections" :key="part.name" type="button" :aria-pressed="section === i"
          @click="section = i; selected = 0">{{ part.name }}</button>
      </div>
    </template>
    <div class="bytes">
      <button v-for="(item, index) in fields" :key="item.name" type="button"
        :aria-pressed="selected === index" @click="selected = index">
        <b>{{ item.hex }}</b>
        <span>{{ item.name }}</span>
      </button>
    </div>
    <div class="detail" role="status" aria-atomic="true">
      <div>
        <strong>{{ field.name }} · {{ field.value }}</strong>
        <span>字节偏移 {{ offset }}</span>
      </div>
      <div v-if="field.path" class="path">{{ field.path }}</div>
      {{ field.note }}
    </div>
  </section>
</template>

<style scoped>
.frame-demo {
  container-type: inline-size;
  margin: 1.25rem 0;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  font-size: 14px;
}
.bytes { display: grid; grid-template-columns: repeat(3, 1fr) 1.8fr 1fr; gap: 6px; }
button {
  display: grid;
  padding: 6px 4px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  cursor: pointer;
}
b { font: 600 15px/24px var(--vp-font-family-mono); white-space: pre; }
span { color: var(--vp-c-text-2); font-size: 12px; }
button:hover, button[aria-pressed=true] { border-color: var(--vp-c-brand-1); }
button[aria-pressed=true] { background: var(--vp-c-brand-soft); box-shadow: inset 0 0 0 1px var(--vp-c-brand-1); }
button[aria-pressed=true] b, strong { color: var(--vp-c-brand-1); }
button:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 2px; }
.detail { border-top: 1px solid var(--vp-c-divider); margin-top: 16px; padding-top: 12px; min-height: 90px; }
.detail div { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0 8px; margin-bottom: 4px; }
strong { font-size: 16px; }
.expanded { padding: 0; border: 0; margin: 0; background: none; }
.wire { padding: 10px 12px; background: var(--vp-c-bg-soft); font: 13px/1.7 var(--vp-font-family-mono); border-radius: 8px; }
.wire mark { background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-weight: bold; box-shadow: 0 1px var(--vp-c-brand-1); }
.parts, .expanded .bytes { display: flex; flex-wrap: wrap; gap: 6px; }
.parts { margin: 12px 0; }
.parts button { font-size: 13px; padding: 3px 9px; border-radius: 18px; }
.parts button[aria-pressed=true] { color: var(--vp-c-brand-1); box-shadow: none; }
.expanded .bytes button { flex: 1 1 128px; min-width: 0; align-content: center; }
@container (max-width: 420px) { .expanded .bytes button { flex-basis: 100px; } }
.expanded .bytes b { white-space: normal; font-size: 13px; line-height: 1.5; }
.expanded .detail { overflow-wrap: anywhere; min-height: 0; }
.detail .path { font: 13px/1.6 var(--vp-font-family-mono); color: var(--vp-c-text-2); }
@container (max-width: 575px) {
  .bytes { grid-template-columns: repeat(6, 1fr); }
  button { grid-column: span 2; }
  button:nth-child(4) { grid-column: span 4; }
  button:nth-child(6), button:nth-child(7) { grid-column: span 3; }
}
@container (max-width: 270px) {
  button:nth-child(4) { grid-column: span 6; }
  button:nth-child(n+5) { grid-column: span 3; }
}
</style>
