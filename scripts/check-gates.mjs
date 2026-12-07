import { parseArgs } from '@replica/parity/args'
import { checkGates } from '@replica/parity/gates'
import { hasTemplateExampleApp } from '@replica/parity/paths'

function help() {
  console.log(`Usage:
  node scripts/check-gates.mjs --self-test
  node scripts/check-gates.mjs --site <site-id>
  node scripts/check-gates.mjs --site <site-id> --analysis-only

Run the analysis gate (the same check clone-loop uses) and print JSON.
Before any planned page entry or partial exists, --analysis-only checks the
analysis files, route coverage, component inventory and consumer archive, and
reports references as unverified instead of failing. The default run and
clone-loop always verify the actual include chains.
Exit 0 when the site may start implementation; exit 1 when analysis is incomplete
(missing files, shell components.md, pending shared-components, an undecided
API mock, an incomplete route inventory, or discovered public paths the profile
neither accepts nor excludes). Once fixtures/sites/<site-id>/routes.json exists
or the profile sets routeInventory: "required", the result includes coverage
details from the current profile. When fixtures/sites/<site-id>/components.json
exists or the profile sets componentInventory: "required", the result also
includes components: the shared inventory, consumers from structure.json, and
the include chain proving each consumer references the same partial. This does
not edit fixtures or apps/web.`)
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  help()
  process.exit(0)
}

if (args['self-test']) {
  const text = help.toString()
  if (!text.includes('--site') || !text.includes('clone-loop')) {
    throw new Error('help text must mention --site and clone-loop')
  }
  if (hasTemplateExampleApp()) {
    const example = checkGates('example')
    if (!example.ok) {
      console.error(example.errors.join('\n'))
      throw new Error('example must still pass checkGates')
    }
    if (!['ok', 'not-required'].includes(example.components?.status)) {
      throw new Error('example must keep a usable component gate result')
    }
    const analysisOnly = checkGates('example', undefined, { analysisOnly: true })
    if (!analysisOnly.ok || analysisOnly.components?.analysisOnly !== true) {
      throw new Error('analysis-only mode must preserve the analysis gate')
    }
  } else {
    console.log(
      'check-gates self-test skipped the example fixture (apps/web is a site implementation)',
    )
  }
  console.log('check-gates self-test passed')
  process.exit(0)
}

if (typeof args.site !== 'string') {
  help()
  process.exit(1)
}

const result = checkGates(args.site, undefined, {
  analysisOnly: Boolean(args['analysis-only']),
})
console.log(JSON.stringify(result, null, 2))
process.exit(result.ok ? 0 : 1)
