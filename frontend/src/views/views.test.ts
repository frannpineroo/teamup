import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = __dirname
const pages = readdirSync(dir).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))

describe('views are pages', () => {
  it('only the expected pages exist', () => {
    expect([...pages].sort()).toEqual(['Database.tsx', 'Desk.tsx', 'FileView.tsx', 'Home.tsx', 'Overview.tsx', 'Reviews.tsx', 'Settings.tsx', 'TaskDetail.tsx', 'Tasks.tsx', 'Team.tsx'])
  })

  it.each(pages)('%s declares no component besides its page', (file) => {
    const src = readFileSync(join(dir, file), 'utf8')
    const components = src.match(/^(?:export\s+)?(?:function\s+[A-Z]\w*|const\s+[A-Z]\w*\s*=\s*(?:memo|forwardRef)\()/gm) ?? []
    expect(components).toHaveLength(1)
  })
})
