<script setup lang="ts">
import { computed, ref } from 'vue'

// 仅摘录本机三终端示例报告中按传输方式、原请求 ID 汇总的成功次数。
const requests = [
  { id: '0x0100', name: '注册', tcp: 2, udp: 1 },
  { id: '0x0102', name: '鉴权', tcp: 2, udp: 1 },
  { id: '0x0002', name: '心跳', tcp: 3, udp: 1 },
  { id: '0x0200', name: '位置上报', tcp: 24, udp: 11 },
]
const filters = [
  { id: 'overall', label: '全部', path: 'statistics.overall' },
  { id: 'tcp', label: 'TCP', path: 'statistics.byTransport.tcp' },
  { id: 'udp', label: 'UDP', path: 'statistics.byTransport.udp' },
] as const
const selected = ref<(typeof filters)[number]>(filters[0])
const rows = computed(() => requests.map(item => {
  const key = selected.value.id
  return { ...item, count: key === 'overall' ? item.tcp + item.udp : item[key] }
}))
const total = computed(() => rows.value.reduce((sum, item) => sum + item.count, 0))
</script>

<template>
  <section class="breakdown" aria-label="报告中的成功交互示例">
    <div class="top">
      <strong>成功交互 · 示例报告</strong>
      <div role="group" aria-label="按传输方式查看">
        <button v-for="filter in filters" :key="filter.id" type="button"
          :aria-pressed="selected.id === filter.id" @click="selected = filter">
          {{ filter.label }}
        </button>
      </div>
    </div>
    <div aria-live="polite" aria-atomic="true">
      <div class="math">{{ rows.map(row => row.count).join(' + ') }} = <b>{{ total }} 次</b></div>
      <dl>
        <div v-for="row in rows" :key="row.id" class="request">
          <dt><span>{{ row.id }}</span> {{ row.name }}</dt>
          <dd>
            <span class="track" aria-hidden="true"><i :style="{ width: row.count / total * 100 + '%' }" /></span>
            {{ row.count }}
          </dd>
        </div>
      </dl>
      <p v-if="selected.id === 'udp'">UDP 组只有一台终端，发送了 1 次自动心跳。</p>
      <p v-else>TCP 组两台终端各自动发了 1 次心跳，尾号 1 的终端又手动发了 1 次。</p>
      <div class="path">在报告中查看 <code>{{ selected.path }}.<wbr>byMessageId</code></div>
    </div>
  </section>
</template>

<style scoped>
.breakdown {
  margin: 20px 0;
  padding: clamp(12px, 3vw, 22px);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
[role="group"] { display: flex; gap: 4px; background: var(--vp-c-bg); padding: 3px; border-radius: 9px; }
button { min-width: 52px; padding: 5px 10px; border-radius: 6px; cursor: pointer; font-weight: 600; }
button:hover { background: var(--vp-c-default-soft); }
button[aria-pressed="true"] { background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); }
button:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 1px; }
.math { margin: 18px 0; font-size: clamp(16px, 3vw, 21px); }
.math b { color: var(--vp-c-brand-1); }
dl { margin: 0; }
.request { display: grid; grid-template-columns: max-content 1fr; align-items: center; gap: 10px; margin-block: 8px; }
dt { width: 124px; }
dt span { font: 13px var(--vp-font-family-mono); color: var(--vp-c-text-2); }
dd { display: grid; grid-template-columns: 1fr 2ch; gap: 8px; align-items: center; margin: 0; text-align: right; }
.track { background: var(--vp-c-divider); border-radius: 4px; }
i { display: block; border-radius: inherit; background: var(--vp-c-indigo-1); height: 7px; }
.request:last-child i { background: var(--vp-c-brand-1); }
.breakdown p { margin: 16px 0 6px; line-height: 1.65; }
.path { color: var(--vp-c-text-2); font-size: 13px; overflow-wrap: anywhere; }
.path code { white-space: normal; }
</style>
