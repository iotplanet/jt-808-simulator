<script setup lang="ts">
import { computed, ref } from 'vue'

const version = ref('2013')
const start = ref('000000000001')
const count = ref('2')
const width = computed(() => version.value === '2019' ? 20 : 12)

const allocation = computed(() => {
  if (!/^[0-9]+$/.test(start.value)) return { error: 'start', message: '起始号码请填写数字，保留需要的前导零。' }
  if (start.value.length > width.value) return { error: 'start', message: version.value + ' 版的号码最多 ' + width.value + ' 位。' }
  const size = Number(count.value)
  if (!/^[0-9]+$/.test(count.value) || size < 1 || size > 100) {
    return { error: 'count', message: '本示例可试算 1 到 100 台，请填写整数。' }
  }

  const first = BigInt(start.value)
  const last = (first + BigInt(size - 1)).toString()
  if (last.length > width.value) return { error: 'count', message: '结束号码超出 ' + width.value + ' 位，请减少数量或调低起始号码。' }

  const indices = size <= 5 ? Array.from({ length: size }, (_, i) => i) : [0, 1, size - 1]
  const rows = indices.map(i => {
    const phone = (first + BigInt(i)).toString().padStart(start.value.length, '0')
    return { index: i + 1, phone, encoded: phone.padStart(width.value, '0') }
  })
  return { rows, end: rows[rows.length - 1].phone, size }
})
</script>

<template>
  <section class="range-demo" aria-label="单组号段试算">
    <div class="fields">
      <label>协议版本
        <select v-model="version">
          <option v-for="v in ['2011', '2013', '2019']" :key="v">{{ v }}</option>
        </select>
      </label>
      <label>起始号码
        <input v-model="start" type="text" inputmode="numeric" autocomplete="off"
          :aria-invalid="allocation.error === 'start'" />
      </label>
      <label>终端数量
        <input v-model="count" type="text" inputmode="numeric" autocomplete="off"
          :aria-invalid="allocation.error === 'count'" />
      </label>
    </div>
    <div role="status" aria-atomic="true">
      <div v-if="allocation.error" class="error">{{ allocation.message }}</div>
      <div v-else class="result">
        <span>结束号码</span>
        <strong>{{ allocation.end }}</strong>
        <span>共 {{ allocation.size }} 台</span>
      </div>
    </div>
    <div v-if="allocation.rows" class="preview">
      <div class="heading">
        <span>终端</span><span>分配号码</span><span>报文头 · {{ width }} 位</span>
      </div>
      <template v-for="row in allocation.rows" :key="row.index">
        <small v-if="row.index > 5">省略中间 {{ row.index - 3 }} 台</small>
        <div class="row">
          <span>第 {{ row.index }} 台</span>
          <span><small>分配</small>{{ row.phone }}</span>
          <span><small>报文头</small>{{ row.encoded }}</span>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.range-demo {
  container-type: inline-size;
  margin: 1.25rem 0;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  font-size: 14px;
}
.fields, .row, .heading { display: grid; align-items: center; gap: 10px; }
.fields { grid-template-columns: 1fr 2fr 1fr; }
label, .heading, small, .row span:first-child { color: var(--vp-c-text-2); font-size: 13px; }
label { min-width: 0; }
input, select {
  display: block;
  width: 100%;
  margin-top: 4px;
  padding: 6px 8px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 7px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font: 14px/24px var(--vp-font-family-mono);
  height: 38px;
}
select { appearance: auto; cursor: pointer; }
:is(input, select):focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 1px; }
input[aria-invalid=true] { border-color: var(--vp-c-danger-1); }
.error { color: var(--vp-c-danger-1); margin-top: 16px; }
.result { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin: 16px 0; }
.result strong { color: var(--vp-c-brand-1); font: 600 16px var(--vp-font-family-mono); overflow-wrap: anywhere; }
.result span:last-child { margin-left: auto; }
.row, .heading { grid-template-columns: 76px 1fr 1fr; padding: 6px 0; }
.row { border-top: 1px solid var(--vp-c-divider); }
.row span + span { font-family: var(--vp-font-family-mono); }
.row span:last-child { color: var(--vp-c-indigo-1); }
.preview > small { display: block; padding: 4px 0; text-align: center; }
.row small { display: none; }
@container (max-width: 490px) {
  .fields { grid-template-columns: 1fr 1fr; }
  label:nth-child(2) { grid-area: 2 / 1 / 3 / 3; }
  .heading { display: none; }
  .row { grid-template-columns: auto 1fr; gap: 0 8px; font-size: 13px; }
  .row span:first-child { grid-row: 1 / 3; }
  .row span + span { display: flex; align-items: center; justify-content: space-between; overflow-wrap: anywhere; }
  .row small { display: inline; flex-shrink: 0; font: 12px var(--vp-font-family-base); }
}
@container (max-width: 290px) {
  .row { display: block; }
}
</style>
