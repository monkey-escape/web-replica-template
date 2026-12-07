---
name: web-replica-parity
description: Use to measure a clone. Runs the oracle loop and treats the script report as the only completion signal. Does not self-certify, raise thresholds, or recapture baselines to hide a miss.
---

# Measure with the oracle

Canonical docs: `docs/oracle.md`, `docs/playbook.md`. You may not declare the clone done yourself.

```bash
node scripts/clone-loop.mjs --site <site-id>
```

Or call `replica_clone_loop`. That tool (and this loop) refuse `--capture-reference`, `--update-baseline`, and `--accept`.

- The report in `temp/clone-loop/<site-id>/report.json` is authoritative. Read `brief`, `status`, `stage`, and `next`. The full `residuals` stay in that file; do not load them all into context.
- Stages are progressive and meant for the agent: shared-component skeleton, page composition, box/computed style, visual residual, then interactive. Repair `next`; the single-page flow below may batch proven same-route, same-stage peers. If `stage` is earlier than visual, do not tune pixels. Do not rework passing routes.
- Use opt-in `semanticDom` evidence for structure, controls, and states. Run the parse5 component gate routinely through full `check-gates` and every `clone-loop`. Review `components.shared[].references[].chain` and dev/build output for shared components even when screenshots already match.
- For a named CSS residual, read the box in `sections.json` and the target and local computed values in `styles/` or the current measure report. If they locate the fix, make it and verify. If they leave the declaration or condition unexplained, call read-only `replica_trace_css` on one section or probe, one property and the affected viewport/state. Use the target or clone side where the source is unclear. CDP matches are candidates (`selection.winner` is null). Re-run the Oracle after editing.
- Once the evidence identifies a specific edit and its expected result, stop tracing, make the edit, and re-run the Oracle. Only trace again if the fresh report names a CSS residual with an unresolved declaration or condition.
- After the style checks pass, re-read `stage` and `next` from the fresh Oracle report and follow the remaining gates. When `next` is interactive, reproduce the declared action at its reported viewport, check the expected state, and run the Oracle after the fix. A passing style or visual check does not complete interaction acceptance.
- Disclosure controls (menus, dialogs, `details`, toggle panels) require a full round trip: start closed; first click opens the panel and sets `aria-expanded="true"`; second click hides/removes the panel and sets `aria-expanded="false"`. Sample panel and ARIA in the same wait window; open-only evidence is not a pass. If the profile sets `semanticState.disclosure: true`, enforce the round trip even when the local markup omits `aria-expanded`.
- Before reading a `complete: true` report or screenshot as current evidence, check its `manifest` path in `temp/runs/`: run id, input and output SHA-256, and dirty state. A report without a valid manifest, or with changed inputs/uploads, is stale; do not use it in a new conclusion. Clean only `temp` caches (`node scripts/audit-artifacts.mjs --apply-clean`), never evidence.
- Stop conditions: do not trace before the section or probe and property are named; do not add a target override; do not trace every section or sweep CDP site-wide. If semantic evidence is missing or ambiguous, or the include chain is broken, fix that before chasing CSS.
- Exit 0 / `ready_for_review` is the only passing completion. Exit 4 / `--conclude` is an honest stop with residuals, not a pass. If `stuck` is true, stop and run `node scripts/recap-daily.mjs`; do not retry the same next.
- A high pixel score with unmaintainable source is a fail. Pixel diffs are later evidence; strict visual residuals still block `ready_for_review`.
- Keep a strict route strict. Do not add `accepted` diffs and do not raise `strictMaxDiffRatio`.
- Do not commit `temp/`.

## Single-page run

Use this shorter flow when the task is one route or a small page slice inside an existing site profile. It keeps the same playbook, profile, CLI, stage order, and oracle; do not add a separate profile, tool, or threshold.

1. **Confirm scope before editing.** Name the target route, both required viewports (`desktop` 1440 and `mobile` 390), the already-frozen reference images, the shared components the route uses, and its interaction acceptance items. If evidence is missing, list the gap and do not start; never capture a replacement baseline to fill it.
2. **Shared first, then the page.** Confirm or reuse the shared components from `analysis/components.md`, then implement page-specific sections. Get structure and layout right before visual detail. Do not rework passing routes.
3. **Repair `next`, batching only proven peers.** Run `node scripts/clone-loop.mjs --site <site-id>` or `replica_clone_loop`; read `brief`, `stage`, `next`, and `stuck`. Start from `next`, then read only the minimum residuals in `report.json` that share its route and current `stage`. Add a residual to this round's batch only when all of these hold: it names and locates this round's diff; fixing it will not change another item's layout, state, shared component, or measurement premise; and it neither crosses a stage nor depends on another unresolved item. If evidence is thin, a dependency exists, the residual crosses a stage, or the fix would touch a shared component, leave it out and handle it as a separate `next` after re-verification. If `stuck` is true, stop and run `node scripts/recap-daily.mjs`; do not retry the same next. Run re-verification once per batch. Keep the route's strict/adapt mode, thresholds, and reference images unchanged; do not pass `--capture-reference`, add `accepted`, or raise `strictMaxDiffRatio`.
4. **Verify the whole route.** Check structure, both viewports, visual residual, and interactions for the target route together. If you changed a shared component, retest every consumer route; the existing loop validates all routes in the site profile against the site fixtures. Only `status: ready_for_review` with exit code 0 passes.
5. **Write the single-page receipt.** Include the route and viewports, changed files or areas, acceptance status, repair rounds, merged diffs with the reason each qualified, regression results, and evidence paths (`report.json`, screenshots, residual ids). Report "acceptance not met" separately from "execution failed" (incomplete run, crash, or missing evidence); neither is a pass.
