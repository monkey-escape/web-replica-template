---
name: web-replica-analyze
description: Use before editing apps/web or apps/api on a website clone. Records screenshots at 1440 and 390, structure, sections, styles, tokens, public assets, shared vs page-specific components, and an API-mock decision. The repo playbook remains the method.
---

# Analyze the target site

Canonical docs: `docs/playbook.md`, `docs/oracle.md`, `docs/api-mocks.md`, `docs/media.md`, `AGENTS.md`. Do not invent a second method.

Do not edit `apps/web` or `apps/api` until analysis files exist and `node scripts/check-gates.mjs --site <site-id> --analysis-only` (or `replica_check_gates` with `analysisOnly`) passes. That mode checks analysis, route coverage, the component inventory and the consumer archive; planned entries and partials may still be missing and are reported as unverified references. After composing shared partials and pages, the default `check-gates` (and `clone-loop`) must verify the actual include chains.

1. Pick a kebab-case `<site-id>` and write analysis under `fixtures/sites/<site-id>/`, including the trap check.
2. Build the route inventory before route pages: put `targetBaseUrl`, routes, and viewports in `tests/parity/profiles/<site-id>.json`, then run `node scripts/discover-routes.mjs --site <site-id>` (`--target <origin>` overrides the profile). It reads robots.txt, sitemaps (urlset, index, gzip), HTML links, script route tables, and by default executes the public page in Playwright. Read `fixtures/sites/<site-id>/routes.json`: sources, aliases, hash routes, dropped query probes, exclusions, incomplete/unchecked scopes, and `confidence`. `confidence.status` must be `verified`; `limited` means the gate will refuse the inventory. Set `routeInventory: "required"` for a new clone. Declare deliberate public exclusions in `routeExclusions` with a reason; never exclude a path that is also in the acceptance routes. Do not treat a missing sitemap as proof that nothing was omitted.
3. In `analysis/components.md`, identify shared/common components (header, footer, nav, repeated cards) vs page-specific ones, and record the routes each shared component appears on. If there are none, write `shared-components: none`. Then write `fixtures/sites/<site-id>/components.json` with each shared component's `id`, its partial `implementation` under `apps/web`, and its profile route `consumers`. Implementations need the matching `data-component="<id>"` marker, and consumer entries must reach that same partial through `<!-- include:relative/to/apps/web.html -->` (a shared shell is allowed; inline copies and look-alike files are not). Do not start route pages until that is done.
4. Capture public pages at desktop 1440 and mobile 390. Record structure and `sections.json`. Run `node scripts/capture-sections.mjs --site <site-id> --from-target` (or `replica_capture_sections` with `source=target`). Viewport-specific hints: `targetSelectors`, `viewports`, `absentViewports`; child typography: `styleProbes`. `--route` merges. `--from-clone` must not overwrite target style fixtures. If the profile opts in with `"semanticDom": { "enabled": true }`, the same target round also writes the ARIA semantics evidence; old profiles without the flag keep working.
5. Download public media and rewrite runtime URLs to `/media/<site-id>/<key>`. Do not hotlink the target site.
6. Decide API mocks: `node scripts/capture-api.mjs --site <site-id>` (or `replica_capture_api`) for public JSON the pages already trigger, rewritten to `/api/mock/<site-id>/<key>`; or record `apiMocks: "none"`. Do not invent endpoints.
7. Mark each route strict or adapt using `docs/adapt.md`. Implementation order after this skill: shared components first, then compose pages. Start with `--analysis-only`; after composing, the default `node scripts/check-gates.mjs --site <site-id>` must pass the route coverage and actual component-reference gates (including the include `chain` evidence in `components`).

## Evidence by residual stage

- **Structure, controls, and states**: opt in with `"semanticDom": { "enabled": true }` in `tests/parity/profiles/<site-id>.json` before capture. Evidence lands in `fixtures/sites/<site-id>/semantics/<route>.<viewport>.<state>.json` (state is `default` before interaction); a route may add one read-only `semanticState` click. Profiles without the flag stay compatible and are not required to add it.
- **Cross-page reuse**: parse5 verification is a routine source gate after composition. Use `components.json`, the default `check-gates` `components.shared[].references[].chain`, and the same partial in dev and build output. Only real include comments, real `data-component` attributes, and reachable consumers count.
- **Box model and computed styles**: start from `styles/<route>.<viewport>.json`, `sections.json`, and `styleProbes`. During routine capture, record these measurements. In the repair loop, only when they leave a named residual unexplained, run one read-only `node scripts/trace-css.mjs` (or `replica_trace_css`) for one section or probe and one property. Its CDP matched rules are candidates (`selection.winner` is null), not a confirmed rule, and it writes no fixtures.

Stop if required `semanticDom` evidence is missing or ambiguous, if a declared consumer does not reach the same partial, or if a style residual cannot be tied to a section, probe, property, and implementation file. Do not trace every section, sweep CDP site-wide, or use trace-css instead of the Oracle.

Public pages only. An age-gate may be dismissed. Do not log in, do not navigate to `/api/` or `/requisition`, and do not write to the target. `fixtures/sites/example/` is the template skeleton, not a third-party site.

If the live target later changes, use `web-replica-update` / `docs/target-update.md`. Do not recapture baselines from clone-loop.
