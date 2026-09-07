import type { ReactNode } from 'react'

const KEYWORD =
  /^(export|import|from|type|interface|const|let|var|function|async|await|return|if|else|new|try|catch|throw|typeof|keyof|extends|as|of|in|void|never|string|number|boolean|Promise)$/

const TOKEN =
  /(\/\/.*$|`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*|\d[\d_]*\.?\d*|\s+|.)/g

export function highlightLine(line: string): ReactNode[] {
  const parts = line.match(TOKEN) ?? [line]
  return parts.map((part, i) => {
    if (/^\s+$/.test(part)) return part
    if (part.startsWith('//')) {
      return (
        <span key={i} className="tok-cmt">
          {part}
        </span>
      )
    }
    if (/^['"`]/.test(part)) {
      return (
        <span key={i} className="tok-str">
          {part}
        </span>
      )
    }
    if (KEYWORD.test(part)) {
      return (
        <span key={i} className="tok-kw">
          {part}
        </span>
      )
    }
    if (/^\d/.test(part)) {
      return (
        <span key={i} className="tok-num">
          {part}
        </span>
      )
    }
    return (
      <span key={i} className="tok-id">
        {part}
      </span>
    )
  })
}
