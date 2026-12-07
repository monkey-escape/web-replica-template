export const HYDRATION_VERSION = 1

const SIGNALS = [
  { code: 'next-data', kind: 'react-next', test: /__NEXT_DATA__/i },
  { code: 'next-chunks', kind: 'react-next', test: /\/_next\//i },
  { code: 'next-root', kind: 'react-next', test: /id=["']__next["']/i },
  { code: 'nuxt-data', kind: 'vue-nuxt', test: /__NUXT__/i },
  { code: 'nuxt-root', kind: 'vue-nuxt', test: /id=["']__nuxt["']/i },
  { code: 'nuxt-chunks', kind: 'vue-nuxt', test: /\/_nuxt\//i },
  { code: 'react-root', kind: 'react', test: /data-reactroot|data-server-rendered/i },
  { code: 'astro-capo', kind: 'astro', test: /data-capo/i },
  {
    code: 'astro-hydration',
    kind: 'astro',
    test: /astro-island|client:load|client:idle|client:visible/i,
  },
]

function textOf(value) {
  return String(value ?? '')
}

/**
 * 只做证据检测，不把“有 script”误判成需要 hydration。
 * next/nuxt/react 命中即 required；Astro 的 capo 仅是提示。
 */
export function detectHydration(html, { headers = {} } = {}) {
  const source = textOf(html)
  const signals = []
  for (const signal of SIGNALS) {
    if (signal.test.test(source)) signals.push({ code: signal.code, kind: signal.kind })
  }
  const framework =
    signals.find((signal) => !['astro'].includes(signal.kind))?.kind ?? signals[0]?.kind ?? null
  const required = signals.some((signal) =>
    ['react-next', 'vue-nuxt', 'react'].includes(signal.kind),
  )
  return {
    version: HYDRATION_VERSION,
    framework,
    required,
    advisory: signals.length > 0 && !required,
    signals,
    headers: {
      server: textOf(headers.server) || null,
      cacheControl: textOf(headers['cache-control']) || null,
    },
  }
}

export function hydrationLabel(result) {
  if (!result?.required) return result?.advisory ? 'partial' : 'static'
  return result.framework ?? 'required'
}
