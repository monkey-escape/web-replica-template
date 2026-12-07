export interface HtmlLocation {
  startLine: number | null
  startCol: number | null
}

export interface IncludeDirective extends HtmlLocation {
  path: string
  raw: string
  startOffset: number | null
  endOffset: number | null
}

export interface ComponentMarker extends HtmlLocation {
  id: string
  tagName: string
}

export interface UnsupportedDirective extends HtmlLocation {
  body: string
  raw: string
}

export interface HtmlFacts {
  includes: IncludeDirective[]
  markers: ComponentMarker[]
  unsupported: UnsupportedDirective[]
}

export function parseHtmlFacts(text: string): HtmlFacts
export function hasComponentMarker(text: string, id: string): boolean
export function resolveIncludeTarget(options: {
  include: string
  webRoot: string
  root?: string
}): {
  include: string
  target?: string
  targetLabel?: string
  real?: string
  missing?: boolean
  error?: string
}
export function readIncludeGraph(
  entryFile: string,
  webRoot: string,
  root: string,
  options?: { allowMissing?: boolean },
): {
  ok: boolean
  errors: string[]
  unverified: Array<{ file: string | null; include?: string; target?: string; reason: string }>
  references: Map<string, { file: string; chain: string[] }>
}
export function expandHtmlIncludes(
  text: string,
  options: { file?: string | null; webRoot: string; root?: string; stack?: string[] },
): string
export function htmlIncludes(options: { webRoot: string; root?: string }): {
  name: string
  enforce: 'pre'
  transformIndexHtml: {
    order: 'pre'
    handler(html: string, context?: { filename?: string | null }): string
  }
}
