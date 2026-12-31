<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import FrameExplorer from './FrameExplorer.vue'
import { catalog } from './messageCatalog'
import { sectionsFor } from './messageFields'
import { data as samples } from './messageSamples.data'

const tabs = ['消息结构', 'JSON 示例', 'Hex 示例', '应答关系']
const groups = [...new Set(catalog.map(m => m.group))]
const query = ref('')
const version = ref('')
const direction = ref('')
const group = ref('')
const selected = ref('0200')
const tab = ref(tabs[0])
const copyState = ref('')

onMounted(() => {
  const params = new URLSearchParams(location.search)
  const id = params.get('id')?.toUpperCase().replace(/^0X/, '')
  const edition = params.get('version')
  if (id && catalog.some(m => m.id === id)) {
    selected.value = id
    if (edition && samples[id][edition]) version.value = edition
  }
})

// 索引按版本建立。搜 IMEI 时要直接打开含该字段的 2019 版鉴权。
const entries = catalog.map(m => ({
  ...m,
  editions: ['2013', '2019', '2011'].filter(v => samples[m.id][v]).map(v => {
    const { hex, message } = samples[m.id][v]
    const sections = sectionsFor(m.id, v, hex)
    const fields = sections.flatMap(s => s.fields)
    return { version: v, sections, fields, hex, message }
  }),
}))

const matches = computed(() => {
  const keyword = query.value.trim().toLowerCase().replace(/^0x(?=[\da-f])/, '').replace(/^body\.data\./, 'body.')
  return entries.flatMap(m => {
    if ((direction.value && direction.value !== m.direction) || (group.value && group.value !== m.group)) return []
    for (const sample of m.editions) {
      if (version.value && sample.version !== version.value) continue
      const title = [m.id, m.name, m.aliases, m.group, sample.message.body.type].join(' ').toLowerCase()
      const field = keyword && sample.fields.find(f =>
        f.name.toLowerCase().includes(keyword) || f.path.toLowerCase().includes(keyword))
      if (keyword && !title.includes(keyword) && !field) continue
      const path = field ? field.path : sample.fields.find(f => f.path === 'body.latitude')?.path
        ?? sample.fields.find(f => f.path.startsWith('body.'))?.path ?? 'header.messageId'
      return [{ ...m, sample, path }]
    }
    return []
  })
})
const current = computed(() => matches.value.find(m => m.id === selected.value) ?? matches.value[0])
const example = computed(() => {
  if (!current.value) return ''
  return tab.value === 'JSON 示例' ? JSON.stringify(current.value.sample.message, null, 2) : current.value.sample.hex
})
const related = computed(() => {
  const m = current.value
  return m ? entries.filter(e => (m.reply === e.id || e.reply === m.id) && samples[e.id][m.sample.version]) : []
})

function reset(id = '0200', edition = '') {
  query.value = direction.value = group.value = ''
  version.value = edition
  selected.value = id
}

watch([example, tab], () => { copyState.value = '' })
async function copy() {
  const value = example.value
  try {
    await navigator.clipboard.writeText(value)
    if (value === example.value) copyState.value = '已复制'
  } catch {
    if (value === example.value) copyState.value = '请手动选中并复制'
  }
}
</script>

<template>
  <section class="handbook" aria-label="JT/T 808 消息手册">
    <div class="filters">
      <label class="search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
        </svg>
        <input v-model="query" type="search" aria-label="搜索消息或字段" placeholder="搜 ID、消息名或字段名" autocomplete="off" />
      </label>
      <select v-model="version" aria-label="协议版本">
        <option value="">全部版本</option>
        <option v-for="v in ['2011', '2013', '2019']" :key="v" :value="v">{{ v }} 版</option>
      </select>
      <select v-model="direction" aria-label="消息方向">
        <option value="">全部方向</option>
        <option>终端 → 平台</option><option>平台 → 终端</option>
      </select>
      <select v-model="group" aria-label="消息分类">
        <option value="">全部分类</option>
        <option v-for="g in groups" :key="g">{{ g }}</option>
      </select>
    </div>
    <div class="count">
      <span role="status">找到 {{ matches.length }} 种消息</span>
      <button type="button" @click="reset()">重置筛选</button>
    </div>
    <div v-if="!current" class="empty">没有匹配的消息。试试切到「全部版本」，或搜索「位置」「0704」「speed」。</div>
    <template v-else>
      <select class="picker" :value="current.id" aria-label="选择匹配的消息"
        @change="selected = ($event.target as HTMLSelectElement).value">
        <option v-for="m in matches" :key="m.id" :value="m.id">0x{{ m.id }} · {{ m.name }}</option>
      </select>
      <div class="results" role="group" aria-label="匹配的消息">
        <button v-for="m in matches" :key="m.id" type="button" :aria-pressed="current.id === m.id" @click="selected = m.id">
          <b>0x{{ m.id }}</b>{{ m.name }}
        </button>
      </div>
      <div class="heading">
        <strong><b>0x{{ current.id }}</b> {{ current.name }}</strong>
        <span>{{ current.direction }}</span>
        <span>{{ current.sample.version }} 版示例</span>
      </div>
      <div class="tabs" role="group" aria-label="查看消息详情">
        <button v-for="t in tabs" :key="t" type="button" :aria-pressed="tab === t" @click="tab = t">{{ t }}</button>
      </div>
      <template v-if="tab === '消息结构'">
        <div class="tip">
          <template v-if="current.sample.sections.length === 2">消息体为空。查看帧头中的流水号和消息体长度。</template>
          <template v-else-if="current.id === '0704'">点「第 1 条位置」和「第 2 条位置」，看看第二条多了哪 3 个字节。</template>
          <template v-else>点选字段，在整帧中定位对应字节。偏移从开头的 7E 算起，首字节为 0。</template>
        </div>
        <FrameExplorer :key="current.id + current.sample.version + current.path"
          :sections="current.sample.sections" :initial-path="current.path" />
      </template>
      <template v-else-if="tab === '应答关系'">
        <p>{{ current.note }}</p>
        <div class="relations">
          <span>{{ current.reply ? '对应应答' : '对应请求' }}</span>
          <button v-for="r in related" :key="r.id" type="button" @click="reset(r.id, current.sample.version)">
            <b>0x{{ r.id }}</b> {{ r.name }} ↗
          </button>
        </div>
        <div class="tip">点击可查看关联消息。各条示例独立展示编码格式，流水号和结果不一定配对。</div>
      </template>
      <template v-else>
        <div class="actions">
          <span v-if="tab === 'JSON 示例'">保存为 message.json，用 CLI 编码。</span>
          <span v-else>完整帧 · {{ example.length / 2 }} 字节 · 含转义和校验码</span>
          <button type="button" @click="copy">{{ copyState || '复制' }}</button>
        </div>
        <pre tabindex="0" :aria-label="tab">{{ example }}</pre>
        <div v-if="tab === 'JSON 示例'" class="tip"><code>./jt808-simulator codec encode --input message.json</code></div>
        <div v-else class="tip">在协议实验室新建 HEX 报文，选 {{ current.sample.version }}，粘贴后点击「解码 Hex」。</div>
        <div v-if="current.id === '0001'" class="tip">此样本只检验编码。实际回复请把应答消息 ID 和流水号换成收到的平台指令值。</div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.handbook {
  container-type: inline-size;
  margin: 20px 0;
  padding: clamp(12px, 2vw, 20px);
  border-radius: 14px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  font-size: 14px;
  line-height: 1.65;
}
.filters { display: grid; grid-template-columns: minmax(190px, 1fr) repeat(3, max-content); gap: 8px; }
.search { position: relative; }
svg { position: absolute; top: 10px; left: 10px; width: 17px; color: var(--vp-c-text-2); }
select, input {
  width: 100%; height: 37px; min-width: 0; padding: 0 8px; border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); border-radius: 8px; font: inherit;
}
input { padding-left: 34px; }
select { appearance: auto; cursor: pointer; }
button { cursor: pointer; font-weight: 500; border-radius: 6px; padding: 5px 8px; }
button:hover { background: var(--vp-c-default-soft); }
button[aria-pressed=true] { color: var(--vp-c-brand-1); background: var(--vp-c-brand-soft); }
:is(button, input, select, pre):focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: -2px; }
.count, .actions, .heading, .relations { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.count, .actions { justify-content: space-between; margin-block: 6px; color: var(--vp-c-text-2); font-size: 13px; }
.count button, .actions button { color: var(--vp-c-brand-1); }
.empty { padding: 20px 0; color: var(--vp-c-text-2); }
.picker { display: none; }
.results { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
.results button { text-align: left; padding: 3px 6px; }
b { font-family: var(--vp-font-family-mono); color: var(--vp-c-brand-1); margin-right: 6px; }
.heading { margin: 16px 0 12px; padding-top: 16px; border-top: 1px solid var(--vp-c-divider); }
.heading strong { font-size: 18px; margin-right: auto; }
.heading span { font-size: 12px; padding: 2px 8px; border-radius: 6px; color: var(--vp-c-indigo-1); background: var(--vp-c-indigo-soft); }
.heading span:last-child { color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); }
.tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; padding: 4px; border-radius: 9px; background: var(--vp-c-bg-soft); }
.tabs button { padding: 5px 2px; }
.tabs button[aria-pressed=true] { font-weight: 600; background: var(--vp-c-bg); box-shadow: var(--vp-shadow-1); }
.tip { color: var(--vp-c-text-2); margin: 12px 0; font-size: 13px; overflow-wrap: anywhere; }
.tip code { white-space: normal; }
.relations button { border: 1px solid var(--vp-c-divider); }
.handbook pre {
  padding: 14px; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.65 var(--vp-font-family-mono);
  max-height: 390px; overflow: auto; color: var(--vp-c-text-1); background: var(--vp-c-bg-soft); border-radius: 8px;
}
@container (max-width: 600px) {
  .picker { display: block; }
  .results { display: none; }
  .filters { grid-template-columns: 1fr 1.25fr 1.25fr; }
  .search { grid-column: 1/-1; }
  .heading strong { width: 100%; }
  select { font-size: 13px; padding-inline: 3px; }
}
@container (max-width: 365px) {
  .filters, .tabs { grid-template-columns: 1fr 1fr; }
  .filters select:last-child { grid-column: 1/-1; }
}
</style>
