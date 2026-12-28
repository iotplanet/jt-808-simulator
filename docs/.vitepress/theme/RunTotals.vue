<script setup lang="ts">
import { computed, ref } from 'vue'

const projects = [
  { name: '项目 A', terminals: 2, frames: 120 },
  { name: '项目 B', terminals: 1, frames: 30 },
]
const totalTerminals = projects.reduce((n, p) => n + p.terminals, 0)
const totalFrames = projects.reduce((n, p) => n + p.frames, 0)
const active = ref(projects.map(() => true))
const running = computed(() => projects.filter((_, index) => active.value[index]))
const online = computed(() => running.value.reduce((n, p) => n + p.terminals, 0))
const sent = computed(() => running.value.reduce((n, p) => n + p.frames, 0))
</script>

<template>
  <section class="totals" aria-label="活动运行统计示例">
    <fieldset>
      <legend>勾选正在运行的项目 · 示例数据</legend>
      <label v-for="(project, index) in projects" :key="project.name">
        <input v-model="active[index]" type="checkbox" />
        <strong>{{ project.name }}</strong>
        <span>{{ project.terminals }} 台 · 已发 {{ project.frames }} 帧</span>
      </label>
    </fieldset>
    <div aria-live="polite" aria-atomic="true">
      <dl>
        <div><dt>已配置终端</dt><dd>{{ totalTerminals }} 台</dd></div>
        <div><dt>当前在线终端</dt><dd>{{ online }} 台</dd></div>
        <div><dt>活动运行发送帧</dt><dd>{{ sent }} 帧</dd></div>
      </dl>
      <div class="bar" aria-hidden="true">
        <span v-for="(project, index) in projects" :key="project.name"
          :style="{ width: active[index] ? project.frames / totalFrames * 100 + '%' : '0%' }" />
      </div>
      <small v-if="running.length === projects.length">两个项目都在运行，合计 {{ projects.map(p => p.frames).join(' + ') }} = {{ sent }} 帧。</small>
      <small v-else-if="running.length">只汇总 {{ running[0].name }}。已停止项目的帧数可在运行历史查看。</small>
      <small v-else>项目都已停止，首页显示 0 帧。两份报告仍可在各自的运行历史查看。</small>
    </div>
  </section>
</template>

<style scoped>
.totals {
  margin: 1.25rem 0;
  padding: 1rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
}
fieldset { display: flex; flex-wrap: wrap; gap: 8px; border: 0; padding: 0; margin: 0; }
legend, small, dt { color: var(--vp-c-text-2); font-size: 13px; }
legend { margin-bottom: 8px; }
label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  flex: 1 1 215px;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  cursor: pointer;
  background: var(--vp-c-bg);
}
label:first-of-type, .bar span:first-child { --tone: var(--vp-c-indigo-1); }
label:last-of-type, .bar span:last-child { --tone: var(--vp-c-purple-1); }
label:has(:checked) { border-color: var(--tone); }
label:has(:focus-visible) { outline: 2px solid var(--tone); outline-offset: 2px; }
input { appearance: auto; width: 16px; height: 16px; accent-color: var(--tone); cursor: pointer; }
dl { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 16px 0 8px; }
@media (max-width: 420px) {
  dt { font-size: 12px; }
  dl { grid-template-columns: auto auto auto; }
}
dd { font-size: 20px; font-weight: 600; margin: 4px 0; font-variant-numeric: tabular-nums; }
.bar { display: flex; height: 8px; border-radius: 4px; overflow: hidden; margin-bottom: 10px; background: var(--vp-c-divider); }
.bar span { background: var(--tone); }
</style>
