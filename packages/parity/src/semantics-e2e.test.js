import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { newPage, preparePage, withBrowser } from './browser.js'
import { measureSite } from './measure.js'
import { loadSectionsDocument, sectionsFor } from './sections.js'
import {
  captureTargetSemantics,
  performSemanticClick,
  performSemanticDisclosure,
  semanticStatesForViewport,
  semanticsPath,
} from './semantics.js'

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]

function pageHtml(mode) {
  const wrapperStart = mode === 'wrapper' ? '<div class="shell">' : ''
  const wrapperEnd = mode === 'wrapper' ? '</div>' : ''
  const noInitialAria = mode === 'single' || mode === 'explicit'
  const button =
    mode === 'button'
      ? '<span id="menu-toggle">Menu</span>'
      : `<button id="menu-toggle" aria-controls="menu-panel"${
          noInitialAria ? '' : ' aria-expanded="false"'
        }>${mode === 'wrapper' ? '<span>Menu</span>' : 'Menu'}</button>`
  const heading =
    mode === 'heading'
      ? '<h2><span>Welcome</span></h2>'
      : `<h1>${mode === 'wrapper' ? '<span>Welcome</span>' : 'Welcome'}</h1>`
  let handler = null
  if (mode === 'request') {
    handler = `
    fetch('/ping')
      .catch(() => {})
      .then(() => {
        document.getElementById('menu-panel').hidden = false
        toggle.setAttribute('aria-expanded', 'true')
      })`
  } else if (mode === 'roundtrip') {
    handler = `
    const open = toggle.getAttribute('aria-expanded') !== 'true'
    document.getElementById('menu-panel').hidden = !open
    toggle.setAttribute('aria-expanded', String(open))`
  } else if (mode === 'open-only') {
    handler = `
    document.getElementById('menu-panel').hidden = false
    toggle.setAttribute('aria-expanded', 'true')`
  } else if (mode === 'open-aria') {
    handler = `
    document.getElementById('menu-panel').hidden = false
    toggle.setAttribute('aria-expanded', 'false')`
  } else if (mode === 'close-aria') {
    handler = `
    const open = toggle.getAttribute('aria-expanded') !== 'true'
    document.getElementById('menu-panel').hidden = !open
    toggle.setAttribute('aria-expanded', 'true')`
  } else if (mode === 'explicit') {
    handler = `
    document.getElementById('menu-panel').hidden = false`
  } else if (mode === 'single') {
    handler = `
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      document.getElementById('menu-panel').hidden = false
      toggle.setAttribute('aria-expanded', 'true')
    } else {
      fetch('/ping-single').catch(() => {})
    }`
  } else if (mode === 'close-request') {
    handler = `
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      document.getElementById('menu-panel').hidden = false
      toggle.setAttribute('aria-expanded', 'true')
    } else {
      fetch('/ping-close')
        .catch(() => {})
        .then(() => {
          document.getElementById('menu-panel').hidden = true
          toggle.setAttribute('aria-expanded', 'false')
        })
    }`
  } else if (mode === 'close-remove') {
    handler = `
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      document.getElementById('menu-panel').hidden = false
      toggle.setAttribute('aria-expanded', 'true')
    } else {
      document.getElementById('menu-panel').remove()
      toggle.setAttribute('aria-expanded', 'false')
    }`
  } else if (mode === 'close-ambiguous') {
    handler = `
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      document.getElementById('menu-panel').hidden = false
      toggle.setAttribute('aria-expanded', 'true')
    } else {
      const panel = document.getElementById('menu-panel')
      const clone = panel.cloneNode(true)
      panel.hidden = true
      clone.id = 'menu-panel'
      panel.after(clone)
      toggle.setAttribute('aria-expanded', 'false')
    }`
  } else if (mode !== 'menu' && mode !== 'button') {
    handler = `
    document.getElementById('menu-panel').hidden = false
    toggle.setAttribute('aria-expanded', 'true')`
  }
  const menuScript =
    handler == null
      ? ''
      : `<script>
  const toggle = document.getElementById('menu-toggle')
  if (toggle && toggle.tagName === 'BUTTON') {
    toggle.addEventListener('click', () => {${handler}
    })
  }
</script>`
  const duplicate =
    mode === 'ambiguous'
      ? '<div data-semantic="dup">Hero fragment one</div><div data-semantic="dup">Hero fragment two</div>'
      : ''
  const panelHidden = mode === 'initially-open' ? '' : ' hidden'
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Semantic fixture ${mode}</title></head>
<body>
<header>
  ${wrapperStart}${button}
  <nav id="menu-panel"${panelHidden} aria-label="Primary"><a href="#a">A</a><a href="#b">B</a></nav>${wrapperEnd}
</header>
<main>
  <section data-component="hero" data-semantic="unique">
    ${heading}
    <p>Original fixture copy.</p>
  </section>
  ${duplicate}
</main>
<footer><p>Fixture footer</p></footer>
${menuScript}
</body>
</html>`
}

function timingPage(mode) {
  const handlers = {
    'async-open': `
      if (clicked++ === 0) {
        panel.hidden = false
        setTimeout(() => toggle.setAttribute('aria-expanded', 'true'), 300)
      } else {
        panel.hidden = true
        toggle.setAttribute('aria-expanded', 'false')
      }`,
    'async-collapse': `
      if (clicked++ === 0) {
        panel.hidden = false
        toggle.setAttribute('aria-expanded', 'true')
      } else {
        panel.hidden = true
        setTimeout(() => toggle.setAttribute('aria-expanded', 'false'), 300)
      }`,
    // 面板先显示，随后隐藏时 ARIA 才变 true；分开等待会把两个不同时刻拼成一次通过。
    'open-late-aria': `
      if (clicked++ === 0) {
        panel.hidden = false
        setTimeout(() => {
          panel.hidden = true
          toggle.setAttribute('aria-expanded', 'true')
        }, 450)
      } else {
        panel.hidden = true
        toggle.setAttribute('aria-expanded', 'false')
      }`,
    // 面板先隐藏，随后重新显示时 ARIA 才变 false；收起阶段同理。
    'collapse-late-aria': `
      if (clicked++ === 0) {
        panel.hidden = false
        toggle.setAttribute('aria-expanded', 'true')
      } else {
        panel.hidden = true
        setTimeout(() => {
          panel.hidden = false
          toggle.setAttribute('aria-expanded', 'false')
        }, 450)
      }`,
  }
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Disclosure timing fixture ${mode}</title></head>
<body>
<button id="toggle" aria-expanded="false">Menu</button>
<div id="panel" hidden>Content</div>
<script>
  const toggle = document.getElementById('toggle')
  const panel = document.getElementById('panel')
  let clicked = 0
  toggle.addEventListener('click', () => {${handlers[mode]}
  })
</script>
</body>
</html>`
}

async function startFixtureServer(mode) {
  let current = mode
  const requests = []
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    requests.push(url.pathname)
    if (
      /^\/(positive|wrapper|button|heading|ambiguous|menu|evidence|request|open-only|roundtrip|open-aria|close-aria|explicit|single|close-request|close-remove|close-ambiguous|initially-open)\/$/.test(
        url.pathname,
      )
    ) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(pageHtml(current(url.pathname)))
      return
    }
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function writeJson(file, value) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function sectionsForRoute(route) {
  const hero =
    route === 'ambiguous'
      ? {
          id: 'hero',
          selector: '[data-semantic="dup"]',
          targetSelector: '[data-semantic="unique"]',
        }
      : { id: 'hero', selector: '[data-component="hero"]' }
  return [{ id: 'site-header', selector: 'header', targetSelector: 'header' }, hero]
}

function structureFor(routes) {
  return Object.fromEntries(
    routes.map((route) => [
      route,
      {
        landmarks: ['header', 'nav', 'main', 'footer'],
        headings: ['Welcome'],
        components: ['hero'],
        interactions: [],
      },
    ]),
  )
}

test('measureSite compares archived ARIA semantics and an explicit click state', async (t) => {
  const siteId = `task011-${process.pid}-${Date.now().toString(36)}`
  const root = mkdtempSync(join(tmpdir(), 'replica-semantics-'))
  const routes = {
    positive: '/positive/',
    wrapper: '/wrapper/',
    button: '/button/',
    heading: '/heading/',
    ambiguous: '/ambiguous/',
    menu: '/menu/',
    evidence: '/evidence/',
    request: '/request/',
    'open-only': '/open-only/',
    roundtrip: '/roundtrip/',
    'open-aria': '/open-aria/',
    'close-aria': '/close-aria/',
    explicit: '/explicit/',
    single: '/single/',
    'close-request': '/close-request/',
    'close-remove': '/close-remove/',
    'close-ambiguous': '/close-ambiguous/',
    'initially-open': '/initially-open/',
  }
  const clickStateRoutes = new Set([
    'menu',
    'request',
    'open-only',
    'roundtrip',
    'open-aria',
    'close-aria',
    'explicit',
    'single',
    'close-request',
    'close-remove',
    'close-ambiguous',
    'initially-open',
  ])
  const routeList = Object.entries(routes).map(([name, path]) => ({
    name,
    path,
    mode: 'strict',
    ...(clickStateRoutes.has(name)
      ? {
          semanticState: {
            name: name === 'menu' || name === 'request' ? 'menu-open' : 'notice-open',
            viewports: ['mobile'],
            target: { selector: '#menu-toggle', expect: { selector: '#menu-panel' } },
            local: { selector: '#menu-toggle', expect: { selector: '#menu-panel' } },
            ...(name === 'explicit' ? { disclosure: true } : {}),
          },
        }
      : {}),
  }))
  const targetSite = await startFixtureServer(() => 'positive')
  const localSite = await startFixtureServer((path) => path.replaceAll('/', '') || 'positive')
  let targetClosed = false
  t.after(async () => {
    if (!targetClosed) await targetSite.close()
    await localSite.close()
    rmSync(root, { recursive: true, force: true })
  })

  const profile = {
    siteId,
    baseUrl: localSite.origin,
    targetBaseUrl: targetSite.origin,
    semanticDom: { enabled: true },
    routes: routeList,
    viewports: VIEWPORTS,
  }
  writeJson(join(root, 'tests/parity/profiles', `${siteId}.json`), profile)
  writeJson(
    join(root, 'fixtures/sites', siteId, 'structure.json'),
    structureFor(Object.keys(routes)),
  )
  const sectionsDocument = Object.fromEntries(
    Object.keys(routes).map((route) => [
      route,
      Object.fromEntries(VIEWPORTS.map((viewport) => [viewport.name, sectionsForRoute(route)])),
    ]),
  )
  writeJson(join(root, 'fixtures/sites', siteId, 'sections.json'), sectionsDocument)

  // 目标证据只由目标 origin 采集；measureSite 只读这里写下的档案。
  await withBrowser(async (browser) => {
    for (const viewport of VIEWPORTS) {
      const page = await newPage(browser, viewport)
      try {
        for (const route of routeList) {
          if (route.name === 'evidence') continue
          const response = await preparePage(page, `${targetSite.origin}${route.path}`)
          assert.equal(response?.status(), 200)
          const planned = sectionsFor(sectionsDocument, route.name, viewport.name)
          for (const state of semanticStatesForViewport(profile, route, viewport.name)) {
            const fixture = await captureTargetSemantics(page, {
              siteId,
              origin: targetSite.origin,
              route: route.name,
              viewport,
              sections: planned,
              state,
            })
            writeJson(semanticsPath(siteId, route.name, viewport.name, state.name, root), fixture)
          }
        }
      } finally {
        await page.close()
      }
    }
  })

  // 采集完成后关闭目标 origin，后续 measureSite 只能读档案，不能再访问目标。
  await targetSite.close()
  targetClosed = true

  // 手机菜单状态与默认状态必须是两份可区分的证据。
  const { document: savedSections } = loadSectionsDocument(siteId, root)
  assert.ok(savedSections.menu.mobile)
  const menuDefault = JSON.parse(
    readFileSync(semanticsPath(siteId, 'menu', 'mobile', 'default', root), 'utf8'),
  )
  const menuOpen = JSON.parse(
    readFileSync(semanticsPath(siteId, 'menu', 'mobile', 'menu-open', root), 'utf8'),
  )
  assert.equal(menuDefault.state, 'default')
  assert.equal(menuOpen.state, 'menu-open')
  assert.equal(menuOpen.beforeState, 'default')
  assert.notEqual(menuDefault.sectionsHash, menuOpen.sectionsHash)
  assert.match(menuOpen.sections['site-header'].snapshot, /navigation/)
  assert.doesNotMatch(menuDefault.sections['site-header'].snapshot, /navigation/)

  const measured = await measureSite(siteId, root)
  const byRoute = (route) => measured.results.filter((item) => item.route === route)
  const positive = byRoute('positive')
  const wrapper = byRoute('wrapper')
  const button = byRoute('button')
  const heading = byRoute('heading')
  const ambiguous = byRoute('ambiguous')
  const menu = byRoute('menu')
  const evidence = byRoute('evidence')
  const request = byRoute('request')
  const openOnly = byRoute('open-only')
  const roundtrip = byRoute('roundtrip')
  const openAria = byRoute('open-aria')
  const closeAria = byRoute('close-aria')
  const explicit = byRoute('explicit')
  const single = byRoute('single')
  const closeRequest = byRoute('close-request')
  const closeRemove = byRoute('close-remove')
  const closeAmbiguous = byRoute('close-ambiguous')
  const initiallyOpen = byRoute('initially-open')
  const mobileResult = (items) => items.find((item) => item.viewport === 'mobile')
  const disclosureFailureOf = (item, phase) =>
    item.failures.find((failure) => failure.kind === 'interaction' && failure.disclosure === phase)

  assert.equal(
    positive.every((item) => item.pass),
    true,
  )
  assert.equal(
    wrapper.every((item) => item.pass),
    true,
  )
  assert.equal(
    button.every((item) => !item.pass),
    true,
  )
  assert.equal(
    button.every((item) =>
      item.failures.some(
        (failure) => failure.kind === 'semantic-role' && failure.section === 'site-header',
      ),
    ),
    true,
  )
  assert.equal(
    heading.every((item) => !item.pass),
    true,
  )
  assert.equal(
    heading.every((item) =>
      item.failures.some(
        (failure) => failure.kind === 'semantic-level' && failure.section === 'hero',
      ),
    ),
    true,
  )
  assert.equal(
    ambiguous.every((item) => !item.pass),
    true,
  )
  assert.equal(
    ambiguous.every((item) =>
      item.failures.some(
        (failure) => failure.kind === 'semantic-ambiguous' && failure.section === 'hero',
      ),
    ),
    true,
  )
  assert.equal(menu.find((item) => item.viewport === 'desktop').pass, true)
  const mobileMenu = menu.find((item) => item.viewport === 'mobile')
  assert.equal(mobileMenu.pass, false)
  assert.equal(
    mobileMenu.failures.some((failure) => failure.kind === 'interaction'),
    true,
  )
  const mobileRequest = request.find((item) => item.viewport === 'mobile')
  assert.equal(mobileRequest.pass, false)
  assert.equal(
    mobileRequest.failures.some(
      (failure) =>
        failure.kind === 'interaction' &&
        failure.item.includes('blocked-request') &&
        failure.item.includes('/ping'),
    ),
    true,
  )
  // 本地点击尝试发 GET 时，请求必须在到达本地 origin 之前被拦截。
  assert.equal(localSite.requests.includes('/ping'), false)

  // 完整往返必须同时通过打开和收起，桌面视口没有该状态。
  assert.equal(
    roundtrip.every((item) => item.pass),
    true,
  )
  const openOnlyMobile = mobileResult(openOnly)
  assert.equal(openOnlyMobile.pass, false)
  const openOnlyCollapse = disclosureFailureOf(openOnlyMobile, 'collapse')
  assert.ok(openOnlyCollapse, 'open-only must fail while collapsing')
  assert.match(openOnlyCollapse.item, /\(collapse\)/)
  assert.match(openOnlyCollapse.item, /aria-expanded="false"/)
  assert.match(openOnlyCollapse.open?.evidence?.['site-header']?.snapshot ?? '', /navigation/)

  // 打开和收起各自的 ARIA 不同步都要单独指出阶段。
  const openAriaFailure = disclosureFailureOf(mobileResult(openAria), 'open')
  assert.ok(openAriaFailure, 'open ARIA desync must fail while opening')
  assert.match(openAriaFailure.item, /aria-expanded/)
  assert.equal(openAriaFailure.open, undefined)

  const closeAriaFailure = disclosureFailureOf(mobileResult(closeAria), 'collapse')
  assert.ok(closeAriaFailure, 'collapse ARIA desync must fail while collapsing')
  assert.match(closeAriaFailure.item, /aria-expanded="false"/)
  assert.match(closeAriaFailure.open?.evidence?.['site-header']?.snapshot ?? '', /navigation/)

  // 显式 disclosure:true 时，本地漏写 aria-expanded 也不能通过。
  const explicitFailure = disclosureFailureOf(mobileResult(explicit), 'open')
  assert.ok(explicitFailure, 'explicit disclosure must require aria-expanded')
  assert.match(explicitFailure.item, /aria-expanded/)

  // 没有 aria-expanded 的旧式状态仍按一次点击处理，不会触发第二击。
  assert.equal(mobileResult(single).pass, true)
  assert.equal(localSite.requests.includes('/ping-single'), false)

  // 收起阶段发出的请求也必须被只读防护拦下。
  const closeRequestFailure = disclosureFailureOf(mobileResult(closeRequest), 'collapse')
  assert.ok(closeRequestFailure, 'collapse request must be blocked')
  assert.match(closeRequestFailure.item, /blocked-request/)
  assert.match(closeRequestFailure.item, /ping-close/)
  assert.equal(localSite.requests.includes('/ping-close'), false)

  // 面板被移除视为关闭；但收起后选择器歧义不能通过。
  assert.equal(mobileResult(closeRemove).pass, true)
  const closeAmbiguousFailure = disclosureFailureOf(mobileResult(closeAmbiguous), 'collapse')
  assert.ok(closeAmbiguousFailure, 'ambiguous collapse selector must fail')
  assert.match(closeAmbiguousFailure.item, /ambiguous/)
  assert.match(closeAmbiguousFailure.item, /matched 2 nodes/)

  const initiallyOpenFailure = disclosureFailureOf(mobileResult(initiallyOpen), 'open')
  assert.ok(initiallyOpenFailure, 'round-trip must start from a closed panel')
  assert.match(initiallyOpenFailure.item, /panel-initially-open/)

  assert.equal(
    evidence.every((item) => !item.pass),
    true,
  )
  assert.equal(
    evidence.every((item) =>
      item.failures.some((failure) => failure.kind === 'semantic-evidence-missing'),
    ),
    true,
  )
})

test('disclosure samples the panel and ARIA in the same round instead of waiting separately', async () => {
  await withBrowser(async (browser) => {
    const run = async (mode) => {
      const page = await newPage(browser, VIEWPORTS[0])
      try {
        await page.setContent(timingPage(mode))
        return await performSemanticDisclosure(
          page,
          { selector: '#toggle', expect: { selector: '#panel', visible: true } },
          {
            readOnly: true,
            timeout: 1500,
            onOpened: async () => ({ source: 'open-state' }),
          },
        )
      } finally {
        await page.close()
      }
    }

    // 正常异步动画：面板先打开、ARIA 稍后才更新，只要最终同一轮都成立仍应通过。
    const asyncOpen = await run('async-open')
    assert.equal(asyncOpen.ok, true)
    assert.equal(asyncOpen.phase, 'complete')
    assert.equal(asyncOpen.open?.evidence?.source, 'open-state')

    const asyncCollapse = await run('async-collapse')
    assert.equal(asyncCollapse.ok, true)
    assert.equal(asyncCollapse.phase, 'complete')

    // 错时反例：面板先显示、随后隐藏时 ARIA 才变 true，不能拼成打开通过。
    const openLate = await run('open-late-aria')
    assert.equal(openLate.ok, false)
    assert.equal(openLate.phase, 'open')
    assert.match(openLate.actual, /panel hidden/)
    assert.match(openLate.actual, /aria-expanded="true"/)
    assert.equal(openLate.open, undefined)

    // 收起错时反例：面板先隐藏、随后重新显示时 ARIA 才变 false，打开态证据仍要保留。
    const collapseLate = await run('collapse-late-aria')
    assert.equal(collapseLate.ok, false)
    assert.equal(collapseLate.phase, 'collapse')
    assert.match(collapseLate.actual, /panel visible/)
    assert.match(collapseLate.actual, /aria-expanded="false"/)
    assert.equal(collapseLate.open?.evidence?.source, 'open-state')
  })
})

test('target action context blocks GET requests and navigation', async (t) => {
  const requests = []
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    requests.push(url.pathname)
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!doctype html>
<html lang="en">
<body>
<button id="fetch-toggle">Fetch</button>
<button id="navigate-toggle">Navigate</button>
<div id="panel" hidden>Panel</div>
<script>
document.getElementById('fetch-toggle').addEventListener('click', () => {
  fetch('/ping')
    .catch(() => {})
    .then(() => {
      document.getElementById('panel').hidden = false
    })
})
document.getElementById('navigate-toggle').addEventListener('click', () => {
  location.href = '/next/'
})
</script>
</body>
</html>`)
      return
    }
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<h1>Not found</h1>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const origin = `http://127.0.0.1:${port}`
  t.after(() => new Promise((resolve) => server.close(resolve)))

  await withBrowser(async (browser) => {
    const fetchPage = await newPage(browser, VIEWPORTS[0])
    try {
      await preparePage(fetchPage, `${origin}/`)
      const blockedGet = await performSemanticClick(
        fetchPage,
        { selector: '#fetch-toggle', expect: { selector: '#panel' } },
        { readOnly: true, timeout: 1000 },
      )
      assert.equal(blockedGet.ok, false)
      assert.equal(blockedGet.reason, 'blocked-request')
      assert.equal(
        blockedGet.blocked.some(
          (item) =>
            item.method === 'GET' && item.navigation === false && item.url.endsWith('/ping'),
        ),
        true,
      )
    } finally {
      await fetchPage.close()
    }

    const navigatePage = await newPage(browser, VIEWPORTS[0])
    try {
      await preparePage(navigatePage, `${origin}/`)
      const blockedNavigation = await performSemanticClick(
        navigatePage,
        { selector: '#navigate-toggle', expect: { selector: '#panel' } },
        { readOnly: true, timeout: 1000 },
      )
      assert.equal(blockedNavigation.ok, false)
      assert.equal(
        blockedNavigation.blocked.some((item) => item.navigation === true),
        true,
      )
      // 中止导航后 Chromium 可能停在错误页，但目标地址不能被真正打开。
      assert.notEqual(navigatePage.url(), `${origin}/next/`)
    } finally {
      await navigatePage.close()
    }
  })
  assert.equal(requests.includes('/ping'), false)
  assert.equal(requests.includes('/next/'), false)
})
