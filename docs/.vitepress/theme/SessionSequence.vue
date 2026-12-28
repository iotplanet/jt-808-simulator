<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { withBase } from 'vitepress'
import { flows, states } from './sessionFlows'
import { catalog } from './messageCatalog'

const versions = ['2013', '2019'] as const
const version = ref<(typeof versions)[number]>('2013')
const flow = ref(flows[0])
const index = ref(flow.value.steps.length - 1)
const step = computed(() => flow.value.steps[index.value])
const frame = computed(() => step.value.frame)
const wire = computed(() => frame.value?.[version.value])
const previous = computed(() => flow.value.steps[index.value - 1]?.state ?? flow.value.initial)
const copied = ref('')

function choose(id: string) {
  const next = flows.find(f => f.id === id)
  if (!next) return
  flow.value = next
  index.value = next.steps.length - 1
}

onMounted(() => {
  const params = new URLSearchParams(location.search)
  choose(params.get('flow') ?? '')
  if (params.get('version') === '2019') version.value = '2019'
})

// 应答使用消息体引用的原流水号。一次重试沿用同一请求，回看时定位到最近一次发送。
const partner = computed(() => {
  const current = frame.value
  if (!current) return -1
  const reply = current.replySerialNumber !== undefined
  const steps = flow.value.steps
  for (let i = index.value + (reply ? -1 : 1); i >= 0 && i < steps.length; i += reply ? -1 : 1) {
    const other = steps[i].frame
    if (!other) continue
    const [request, response] = reply ? [other, current] : [current, other]
    if (request.serialNumber !== response.replySerialNumber) continue
    if (response.replyMessageId !== undefined
      ? response.replyMessageId === parseInt(request.id, 16)
      : catalog.find(m => m.id === request.id)?.reply === response.id) return i
  }
  return -1
})

watch(wire, () => { copied.value = '' })
async function copy() {
  const text = wire.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    if (wire.value === text) copied.value = '已复制'
  } catch {
    if (wire.value === text) copied.value = '请手动复制'
  }
}
</script>

<template>
  <section class="sequence" aria-label="终端交互时序图">
    <div class="toolbar">
      <select :value="flow.id" aria-label="选择交互流程" @change="choose(($event.target as HTMLSelectElement).value)">
        <option v-for="f in flows" :key="f.id" :value="f.id">{{ f.title }}</option>
      </select>
      <div class="versions" role="group" aria-label="示例协议版本">
        <button v-for="v in versions" :key="v" type="button" :aria-pressed="version === v"
          @click="version = v">{{ v }}</button>
      </div>
    </div>
    <div class="hint">{{ flow.hint }}</div>
    <div class="diagram">
      <div class="actors"><span>模拟终端</span><span>测试平台</span></div>
      <div class="steps" role="group" aria-label="按时间从上到下查看步骤">
        <button v-for="(item, i) in flow.steps" :key="i" type="button"
          :class="{
            event: !item.frame, incoming: item.frame?.id.startsWith('8'),
            rejected: item.state === 'failed', matched: partner === i,
          }"
          :aria-label="(i + 1) + ' ' + (item.frame ? (item.frame.id.startsWith('8') ? '平台发给终端' : '终端发给平台') + ' 0x' + item.frame.id : '本地事件') + ' ' + item.label"
          :aria-pressed="index === i" @click="index = i">
          <span class="number">{{ i + 1 }}</span>
          <span class="caption">
            <b v-if="item.frame">0x{{ item.frame.id }}</b>
            {{ item.label }}
            <small v-if="item.frame">#{{ item.frame.serialNumber }}</small>
          </span>
          <span v-if="item.frame" class="arrow" aria-hidden="true"></span>
        </button>
      </div>
    </div>

    <div class="controls">
      <button type="button" :disabled="index === 0" @click="index--">‹ 上一步</button>
      <span>第 {{ index + 1 }} / {{ flow.steps.length }} 步</span>
      <button type="button" :disabled="index === flow.steps.length - 1" @click="index++">下一步 ›</button>
    </div>
    <div class="inspect" aria-live="polite" aria-atomic="true">
      <div class="heading">
        <strong>{{ step.label }}</strong>
        <span class="state" :class="step.state">
          <template v-if="previous !== step.state">{{ states[previous] }} → </template>{{ states[step.state] }}
        </span>
      </div>
      <div class="note">{{ step.note }}</div>
      <template v-if="frame">
        <div class="values">
          <span>帧头流水号 <b>{{ frame.serialNumber }}</b></span>
          <span v-if="frame.replySerialNumber !== undefined">应答流水号 <b>{{ frame.replySerialNumber }}</b></span>
          <span v-if="frame.replyMessageId !== undefined">应答消息 ID <b>{{ frame.replyMessageId }}</b></span>
          <span v-if="frame.result !== undefined">结果 <b :class="{ error: frame.result !== 0 }">{{ frame.result }}</b></span>
        </div>
        <div class="packet">
          <div class="heading">
            <span>{{ version }} · 0x{{ frame.id }} · 完整 Hex</span>
            <button type="button" @click="copy">{{ copied || '复制 Hex' }}</button>
          </div>
          <div class="hex">{{ wire }}</div>
        </div>
        <div class="links">
          <button v-if="partner >= 0" type="button" @click="index = partner">
            查看第 {{ partner + 1 }} 步的{{ partner < index ? '请求' : '应答' }}
          </button>
          <a :href="withBase('/protocol/messages.html?id=' + frame.id + '&version=' + version)">查 0x{{ frame.id }} 字段定义 →</a>
        </div>
      </template>
      <div v-else class="hint">这是本地事件，没有对应的 JT/T 808 报文。</div>
    </div>
  </section>
</template>

<style scoped>
.sequence {
  container-type: inline-size;
  margin: 20px 0;
  padding: clamp(12px, 2vw, 20px);
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg);
  font-size: 14px;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
}
.toolbar, .heading, .controls, .actors, .links, .values {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
}
button, select { border-radius: 7px; padding: 4px 9px; cursor: pointer; }
button:disabled { cursor: default; opacity: .45; }
button:enabled:hover { background-color: var(--vp-c-default-soft); }
:is(button, select, a):focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: -2px; }
select {
  appearance: auto; min-width: 0; flex: 1; height: 39px; padding-inline: 10px;
  border: 1px solid var(--vp-c-divider); background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); font: inherit;
}
.versions { display: flex; gap: 3px; padding: 4px; border-radius: 9px; background: var(--vp-c-bg-soft); }
.versions button { flex: 1; font-weight: 600; }
.versions button[aria-pressed=true] { background: var(--vp-c-bg); box-shadow: var(--vp-shadow-1); color: var(--vp-c-brand-1); }
.hint, .controls, .packet .heading { font-size: 13px; color: var(--vp-c-text-2); }
.hint { margin: 10px 0 14px; }
.diagram { --inset: 48px; }
.actors span { width: calc(2 * var(--inset)); border-radius: 7px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-weight: 600; padding: 5px 0; text-align: center; }
.actors span:last-child { background: var(--vp-c-indigo-soft); color: var(--vp-c-indigo-1); }
.steps { position: relative; display: grid; gap: 2px; padding-top: 6px; }
.steps::before { content: ''; position: absolute; inset: 0 var(--inset); border-inline: 1px dashed var(--vp-c-divider); pointer-events: none; }
.steps button {
  --ink: var(--vp-c-brand-1);
  --tint: var(--vp-c-brand-soft);
  position: relative; padding: 3px var(--inset) 8px;
  color: var(--ink); font-size: 14px; line-height: 23px;
}
.steps .incoming { --ink: var(--vp-c-indigo-1); --tint: var(--vp-c-indigo-soft); }
.steps .rejected { --ink: var(--vp-c-danger-1); --tint: var(--vp-c-danger-soft); }
.steps .event { --ink: var(--vp-c-warning-1); --tint: var(--vp-c-warning-soft); padding-block: 7px; }
.steps button.matched { background: var(--tint); }
.steps button[aria-pressed=true] { background: var(--tint); box-shadow: inset 0 0 0 1.5px currentColor; }
.caption { display: flex; flex-wrap: wrap; gap: 0 9px; justify-content: center; align-items: center; }
.number { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); font-size: 12px; color: var(--vp-c-text-2); }
b, small, .hex { font-family: var(--vp-font-family-mono); }
small { font-size: 12px; }
.arrow { position: relative; display: block; border-top: 1.5px solid currentColor; margin-top: 1px; }
.incoming .arrow { border-top-style: dashed; transform: rotate(180deg); }
.arrow::after { content: ''; position: absolute; right: 0; top: -5px; border: 4.5px solid transparent; border-right: none; border-left: 8px solid currentColor; }
.controls { margin: 10px 0; }
.controls button { color: var(--vp-c-text-1); background: var(--vp-c-bg-soft); }
.inspect { border-top: 1px solid var(--vp-c-divider); padding-top: 14px; }
.heading strong { font-size: 17px; }
.state, .values span { border-radius: 6px; padding: 2px 8px; font-size: 13px; color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); }
.state { color: var(--vp-c-indigo-1); background: var(--vp-c-indigo-soft); }
.online { color: var(--vp-c-brand-1); background: var(--vp-c-brand-soft); }
.failed { color: var(--vp-c-danger-1); background: var(--vp-c-danger-soft); }
.note { margin: 8px 0 10px; }
.values { justify-content: flex-start; gap: 6px; }
.values b { color: var(--vp-c-text-1); }
.values b.error { color: var(--vp-c-danger-1); }
.packet { margin: 12px 0 8px; padding: 6px 12px 10px; border-radius: 9px; background: var(--vp-c-bg-soft); }
.packet button, .links button { color: var(--vp-c-brand-1); font-weight: 500; }
.hex { overflow-wrap: anywhere; font-size: 13px; margin-top: 4px; }
.links { font-size: 13px; }
.links a:only-child { margin-left: auto; }
@container (max-width: 400px) {
  .toolbar { display: grid; grid-template-columns: minmax(0, 1fr); }
  .diagram { --inset: 33px; }
  .actors span { font-size: 13px; }
  .steps button { font-size: 13px; }
  .caption { gap: 0 5px; }
  .controls { gap: 4px; }
  .controls button { padding-inline: 5px; }
}
</style>
