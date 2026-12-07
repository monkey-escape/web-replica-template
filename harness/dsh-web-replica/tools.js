import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  SCRIPT,
  captureApiArgs,
  captureSectionsArgs,
  checkGatesArgs,
  cloneLoopArgs,
  compareTargetArgs,
  resolveSessionRepoRoot,
  runScript,
  traceCssArgs,
} from './tools-lib.js'

export const name = 'web-replica-tools'
// `workingDirectory` is the same service the official Bash tool uses to find
// the caller's Session workspace. It is required here: without it a replica
// script must not run against the host process directory.
export const inject = ['tools', 'workingDirectory']

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      exitCode: { type: 'number' },
      command: { type: 'string' },
      stdout: { type: 'string' },
      stderr: { type: 'string' },
    },
  },
  render(_args, value) {
    const text = [`$ ${value.command}`, value.stdout, value.stderr, `exit ${value.exitCode}`]
      .filter((part) => part != null && String(part).length > 0)
      .join('\n')
    return [{ type: 'text', text }]
  },
}

function registerScriptTool(ctx, spec) {
  ctx.tools.register(
    defineTool({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      output: OUTPUT,
      presentCall(args) {
        return { card: 'terminal', title: spec.name, description: spec.title(args) }
      },
      async execute(args, exec) {
        // Resolve from the caller's Session, never the host process cwd: one
        // dsh process can host several sessions in different checkouts.
        const root = await resolveSessionRepoRoot(exec, ctx)
        const argv = spec.args(args)
        return runScript(root, spec.script, argv, exec.signal)
      },
    }),
  )
}

export function apply(ctx) {
  registerScriptTool(ctx, {
    name: 'replica_check_gates',
    script: SCRIPT.checkGates,
    title: (args) =>
      `check-gates --site ${args.site}${args.analysisOnly ? ' --analysis-only' : ''}`,
    description:
      'Run the repo analysis gate for a site id (same check as clone-loop). Use before editing apps/web. Does not capture or overwrite fixtures. Public analysis must already include shared components (or shared-components: none) and an API-mock decision. Set analysisOnly before planned page entries or partials exist: it checks route coverage, the component inventory and consumer archive, and reports references as unverified. The default call verifies the actual include chains; clone-loop always uses the full check.',
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      analysisOnly: {
        type: 'boolean',
        description:
          'Start-of-work mode for an unbuilt site. Defaults to false, which verifies actual partial references.',
      },
    },
    args: checkGatesArgs,
  })

  registerScriptTool(ctx, {
    name: 'replica_capture_sections',
    script: SCRIPT.captureSections,
    title: (args) => `capture-sections --site ${args.site} --from-${args.source ?? 'target'}`,
    description:
      'Capture section boxes and computed styles from public pages. source=target writes fixtures (analysis). source=clone writes temp/ only and must not overwrite target fixtures. Public pages only: no login, do not navigate to /requisition or privileged paths, no writes to the target. An age-gate may be dismissed.',
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      source: {
        type: 'string',
        description: '"target" (default, analysis fixtures) or "clone" (temp only).',
      },
      target: { type: 'string', description: 'Optional http(s) origin override.' },
      route: {
        type: 'string',
        description: 'Optional route name; merges into the existing summary.',
      },
    },
    args: (args) => captureSectionsArgs({ ...args, source: args.source ?? 'target' }),
  })

  registerScriptTool(ctx, {
    name: 'replica_capture_api',
    script: SCRIPT.captureApi,
    title: (args) => `capture-api --site ${args.site}`,
    description:
      'Passively record public JSON/XHR/fetch responses while loading public pages, into fixtures/sites/<site-id>/api/. GET/read only. Does not navigate to /api/ or /requisition, log in, or write to the target. If the public site has no data APIs, record apiMocks: "none" instead.',
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      target: { type: 'string', description: 'Optional http(s) origin override.' },
      route: { type: 'string', description: 'Optional route name.' },
    },
    args: captureApiArgs,
  })

  registerScriptTool(ctx, {
    name: 'replica_compare_target',
    script: SCRIPT.compareTarget,
    title: (args) =>
      `compare-target --site ${args.site}${args.action === 'accept' ? ' --accept' : ''}`,
    description:
      'On-demand target-site update. action=compare recaptures the live public target into staging and writes a report (does not overwrite fixtures). action=from-staging reuses staging. action=accept copies only added and changed fixture files after you review the report; it never deletes clone source and is never run from clone-loop. Public pages only; no login or privileged paths.',
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      action: {
        type: 'string',
        description: '"compare" (default), "from-staging", or "accept".',
      },
      target: { type: 'string', description: 'Optional http(s) origin for compare.' },
      route: { type: 'string', description: 'Optional route name for compare.' },
    },
    args: (args) => compareTargetArgs({ ...args, action: args.action ?? 'compare' }),
  })

  registerScriptTool(ctx, {
    name: 'replica_clone_loop',
    script: SCRIPT.cloneLoop,
    title: (args) => `clone-loop --site ${args.site}`,
    description:
      "Run the repo oracle (measure, visual, maintainability, report.next). Repair from next; whole-site only next, while a single page may batch named same-route, same-stage peers that cannot change each other's layout, state, shared component, or measurement premise. Do not declare the clone done yourself. This tool refuses --capture-reference, --update-baseline, and --accept. Optional conclude records failed_with_residuals; writeLesson is only for a green loop.",
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      conclude: { type: 'boolean', description: 'Record failed_with_residuals and exit 4.' },
      writeLesson: { type: 'boolean', description: 'Write a lesson file after a green loop.' },
      slug: { type: 'string', description: 'Kebab-case lesson slug, required with writeLesson.' },
    },
    args: cloneLoopArgs,
  })

  registerScriptTool(ctx, {
    name: 'replica_trace_css',
    script: SCRIPT.traceCss,
    title: (args) =>
      `trace-css --site ${args.site} --route ${args.route} --viewport ${args.viewport} --section ${args.section} --property ${args.property}`,
    description:
      'Read-only, on-demand Chromium CSS trace for one section or style probe and one property. Use it only after section semantics and captured box/computed styles do not explain a residual; do not trace every section or sweep CDP. side=target uses the profile targetBaseUrl and side=clone uses baseUrl; there is no target override. CDP matched rules are candidates, never a confirmed winner, and the call writes no fixtures or baselines.',
    parameters: {
      site: { type: 'string', required: true, description: 'Kebab-case site id.' },
      route: { type: 'string', required: true, description: 'Profile route name.' },
      viewport: {
        type: 'string',
        required: true,
        description: 'Profile viewport name, for example desktop.',
      },
      section: { type: 'string', required: true, description: 'Section id from sections.json.' },
      property: {
        type: 'string',
        required: true,
        description: 'One CSS property name; custom properties such as --card-color are allowed.',
      },
      side: {
        type: 'string',
        required: true,
        description: '"target" or "clone"; selects the origin from the profile.',
      },
      state: {
        type: 'string',
        description: 'Optional semanticState name; defaults to the CLI default state.',
      },
      probe: { type: 'string', description: 'Optional styleProbe id below the section root.' },
      pseudo: {
        type: 'string',
        description: 'Optional supported pseudo-element, for example before.',
      },
    },
    args: traceCssArgs,
  })
}
