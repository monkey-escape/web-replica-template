<script setup lang="ts">
defineOptions({ inheritAttrs: false })
import { computed, useAttrs } from 'vue'
import { RouterLink } from 'vue-router'

// 站内文档链走 RouterLink；外链/下载/范围外保持普通 <a>（或无 href）。
// 模板样例：复制到 apps/web/src/components/SiteLink.vue。不要把目标站的 <a href="/path.html"> 当 SPA 主导航。
const props = withDefaults(
  defineProps<{
    to?: string
    href?: string
    title?: string
    target?: string
    rel?: string
    outOfScope?: boolean
  }>(),
  {
    outOfScope: false,
  },
)

const attrs = useAttrs()

const ASSET_EXT =
  /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|7z|gz|tgz|png|jpe?g|gif|webp|svg|ico|mp4|webm|mp3|wav|woff2?|ttf|otf)(?:$|[?#])/i

function cleanPath(path: string) {
  if (path === '/' || path === '' || path === '/index.html') return '/'
  return path.replace(/\.html$/, '')
}

const routerTo = computed(() => {
  if (props.outOfScope) return null
  if (props.to) return props.to
  const raw = (props.href ?? '').trim()
  if (!raw) return null
  if (
    raw.startsWith('#') ||
    raw.startsWith('mailto:') ||
    raw.startsWith('tel:') ||
    raw.startsWith('sms:') ||
    /^https?:\/\//i.test(raw) ||
    raw.startsWith('//')
  ) {
    return null
  }
  if (!raw.startsWith('/') || raw.startsWith('/media/') || raw.startsWith('/api/')) return null
  if (ASSET_EXT.test(raw)) return null
  const [pathPart, hashPart] = raw.split('#')
  const cleaned = cleanPath(pathPart)
  return hashPart ? `${cleaned}#${hashPart}` : cleaned
})

const externalHref = computed(() => {
  if (routerTo.value) return null
  if (props.outOfScope) return null
  return props.href ?? undefined
})
</script>

<template>
  <RouterLink v-if="routerTo" :to="routerTo" :title="title" v-bind="attrs">
    <slot />
  </RouterLink>
  <a v-else-if="outOfScope" :title="title" data-out-of-scope="true" v-bind="attrs">
    <slot />
  </a>
  <a v-else :href="externalHref" :title="title" :target="target" :rel="rel" v-bind="attrs">
    <slot />
  </a>
</template>
