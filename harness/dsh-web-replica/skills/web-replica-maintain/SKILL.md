---
name: web-replica-maintain
description: Use while implementing or when the oracle reports a maintainability failure. Enforces human-maintainable source: sectioned files, shared tokens, /media and /api/mock URLs, no generated soup. A 99% screenshot is not enough.
---

# Human-maintainable output

Canonical docs: `docs/playbook.md`, `docs/media.md`, `docs/api-mocks.md`. The loop already runs these checks; do not argue with a maintainability failure.

- Split pages and styles by section. Do not dump a site into one giant HTML or CSS file.
- Reuse tokens from `fixtures/sites/<site-id>/analysis/tokens.json` and shared layout. Do not paste unexplained magic copies.
- Runtime images, fonts, and video use `/media/<site-id>/<key>` only. Public data APIs use `/api/mock/<site-id>/<key>` (or an explicit `apiMocks: "none"`). Never hotlink the target site or its API.
- Identifiers are English. Comments are Chinese only when they explain a non-obvious why. Project Markdown is Chinese. Keep `AGENTS.md` short; put decisions in `.agents/notes/`.
- If `report.next.kind` is `maintainability`, fix that before chasing more pixels.
- Run the parse5 reuse gate routinely after composition and on every Oracle run. Reuse comes from the default `check-gates` `components.shared[].references[].chain` and the same partial in dev/build output; structure, controls, and states come from the profile's opt-in `semanticDom` files in `fixtures/sites/<site-id>/semantics/`; style and token differences come from `styles/` and `sections.json`, and only an unexplained one gets one read-only `replica_trace_css` call for one section or probe and one property. CDP matched rules are candidates, never a winner.
- Stop when a maintainability or style failure cannot name the section, probe, file, partial, or token it belongs to. Do not trace every block, sweep CDP site-wide, or replace the existing fix loop with a trace.

See `.agents/notes/implemented/2026-11-22-oracle-loop-and-maintainability.md`.
