import { posix } from 'node:path'
import { defineConfig, type DefaultTheme } from 'vitepress'
import { defineTeekConfig } from 'vitepress-theme-teek/config'

const repo = 'https://github.com/iotplanet/jt-808-simulator'
const base = '/jt-808-simulator/'

const sections = {
  guide: '快速开始',
  workbench: '使用指南',
  protocol: '协议参考',
  operations: '部署运维',
  development: '开发维护',
  validation: '验证记录',
  brand: '图标设计',
}

// 只标记长栏目中每组的起始页，其余页面沿用 Teek 的 sidebarSort 顺序。
const groupStarts: Record<string, string> = {
  '/workbench/projects': '项目与终端',
  '/workbench/scenarios': '场景与资源',
  '/workbench/cli': '命令行与桌面端',
  '/protocol/messages': '消息与交互',
  '/protocol/formats': '配置与离线对照',
  '/operations/web': '部署工作台',
  '/operations/access': '网络与账号',
  '/operations/project-soak': '日常维护',
  '/validation/verification': '验证说明',
  '/validation/project-workbench': '项目工作台',
  '/validation/performance': '性能与批量运行',
}

function groupPages(title: string, pages: DefaultTheme.SidebarItem[]) {
  const groups: DefaultTheme.SidebarItem[] = []
  let items: DefaultTheme.SidebarItem[] = []
  for (const page of pages) {
    const heading = page.link && groupStarts[page.link]
    if (heading || !groups.length) {
      items = []
      groups.push({ text: heading || title, items })
    }
    items.push(page)
  }
  return groups
}

const teek = defineTeekConfig({
  teekHome: false,
  sidebarTrigger: true,
  themeEnhance: {
    layoutSwitch: { defaultMode: 'bothWidthAdjustable' },
    themeColor: { defaultColorName: 'vp-success' },
  },
  author: { name: 'IoTPlanet', link: repo },
  articleAnalyze: { showCreateDate: false },
  articleUpdate: { enabled: false },
  toComment: { enabled: false },
  breadcrumb: { enabled: false },
  footerInfo: { copyright: { createYear: 2026, suffix: 'IoTPlanet' } },
  vitePlugins: {
    permalink: false,
    mdH1: false,
    sidebarOption: {
      type: 'object',
      initItems: false,
      scannerRootMd: false,
      titleFormMd: true,
      ignoreList: [/^round-/, /\.local\.md$/, /^\./, /^images$/],
      sidebarResolved(sidebar) {
        if (Array.isArray(sidebar)) throw new Error('文档侧栏需要按目录生成')
        const overview: DefaultTheme.SidebarItem[] = []
        for (const [dir, text] of Object.entries(sections)) {
          const path = `/${dir}/`
          const pages = sidebar[path]
          if (!Array.isArray(pages) || !pages[0]?.link) throw new Error('未找到文档入口 ' + path)
          overview.push({ text, link: pages[0].link })
          sidebar[path] = groupPages(text, pages)
        }
        sidebar['/README'] = [{ text: '全部文档', items: overview }]
        return sidebar
      },
    },
    fileContentLoaderIgnore: ['**/*.md'],
  },
  markdown: {
    config(md) {
      // 保留 GitHub 上的相对链接，站内只转换跳出 docs 的源码和示例。
      const render = md.renderer.rules.link_open!
      md.renderer.rules.link_open = (tokens, i, options, env, self) => {
        const link = tokens[i].attrGet('href')
        if (link?.startsWith('round-') && env.relativePath === 'brand/README.md') {
          tokens[i].attrSet('href', repo + '/blob/main/docs/brand/' + link)
        } else if (link?.startsWith('../')) {
          const path = posix.join(posix.dirname(env.relativePath), link)
          if (path.startsWith('../')) tokens[i].attrSet('href', repo + '/blob/main/' + path.slice(3))
        }
        return render(tokens, i, options, env, self)
      }
    },
  },
})

export default defineConfig({
  extends: teek,
  lang: 'zh-CN',
  title: 'JT808 Simulator',
  description: 'JT/T 808 车载终端模拟器使用指南、协议参考与部署文档',
  base,
  srcExclude: ['**/*.local.md'],
  ignoreDeadLinks: false,
  markdown: { lineNumbers: true },
  head: [['link', { rel: 'icon', href: base + 'app.svg' }]],
  vite: {
    publicDir: '../apps/web/public',
    resolve: { alias: { 'vitepress/theme': 'vitepress/theme-without-fonts' } },
  },
  postRender({ teleports }) {
    // Teek 按浏览器宽度创建不同的菜单，弹层内容由客户端在专用容器中挂载。
    if (teleports?.['#tk-popover-container']) {
      teleports.body = (teleports.body ?? '') + '<div id="tk-popover-container" data-allow-mismatch="children"></div>'
    }
  },
  themeConfig: {
    logo: '/app.svg',
    nav: [
      { text: '首页', link: '/' },
      { text: '快速开始', link: '/guide/getting-started', activeMatch: '^/guide/' },
      { text: '使用指南', link: '/workbench/projects', activeMatch: '^/workbench/' },
      { text: '协议参考', link: '/protocol/messages', activeMatch: '^/protocol/' },
      { text: '部署运维', link: '/operations/web', activeMatch: '^/operations/' },
      {
        text: '更多',
        activeMatch: '^/(?:README$|development/|validation/|brand/)',
        items: [
          { text: '全部文档', link: '/README' },
          { text: '开发维护', link: '/development/host-api', activeMatch: '^/development/' },
          { text: '验证记录', link: '/validation/verification', activeMatch: '^/validation/' },
          { text: '图标设计', link: '/brand/README', activeMatch: '^/brand/' },
        ],
      },
      { text: '下载', link: repo + '/releases' },
    ],
    socialLinks: [{ icon: 'github', link: repo }],
    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一篇', next: '下一篇' },
    sidebarMenuLabel: '文档导航',
    returnToTopLabel: '返回顶部',
    darkModeSwitchLabel: '切换主题',
    editLink: { pattern: repo + '/edit/main/docs/:path', text: '在 GitHub 上编辑此页' },
    search: {
      provider: 'local',
      options: {
        // 协议表格使用四位消息 ID，搜索 0x0704 和 0704 应命中同一批文档。
        miniSearch: { options: {
          tokenize: (text) => Array.from(new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(text))
            .filter(part => part.isWordLike).map(part => part.segment.replace(/^0x([\da-f]{4})$/i, '$1')),
        } },
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            displayDetails: '显示详情', resetButtonTitle: '清空搜索', noResultsText: '没有找到相关内容',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' },
          },
        },
      },
    },
  },
})
