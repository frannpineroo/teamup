import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import type { FakeClient } from '../test/fakeClient'
import { page } from '../test/pages'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

async function boot(prepare?: (c: FakeClient) => void) {
  const client = await freshClient()
  prepare?.(client)
  ;(await import('../store/schema')).resetSchemaStore()
  return bootWorkspace(
    {},
    () =>
      page('database', async () => {
        const { Database } = await import('./Database')
        return <Database />
      }),
    { client },
  )
}

const tables = () => within(screen.getByRole('region', { name: /^Tables/ }))

describe('Database view', () => {
  beforeEach(() => localStorage.clear())

  it('lists tables in the sidebar with A/M marks and shows the summary', async () => {
    await boot()
    await waitFor(() => expect(screen.getByRole('region', { name: 'Tables · 2' })).toBeTruthy())
    const posts = tables().getByRole('button', { name: /posts/ })
    expect(posts.textContent).toContain('A')
    expect(tables().getByRole('button', { name: /users/ }).textContent).not.toMatch(/\bA\b|\bM\b/)
    expect(screen.getByText('2 tables · 1 new')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'posts' })).toBeTruthy() // diagram box
  })

  it('filters the list and selects a table from it', async () => {
    await boot()
    await waitFor(() => tables().getByRole('button', { name: /posts/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter tables' }), { target: { value: 'US' } })
    expect(tables().queryByRole('button', { name: /posts/ })).toBeNull()
    fireEvent.click(tables().getByRole('button', { name: /users/ }))
    const { schema } = await import('../store/schema')
    expect(schema.getState()).toMatchObject({ selected: 'users', centerSeq: 1 })
    expect(tables().getByRole('button', { name: /users/ }).closest('.side-row')!.className).toContain('on')
  })

  it('warnings open their file', async () => {
    const booted = await boot((c) =>
      c.git.schema.mockResolvedValue({
        stamp: 's',
        unchanged: false,
        files: ['db/1.sql'],
        current: { tables: [{ name: 'a', source: 'db/1.sql', columns: [], foreignKeys: [] }], warnings: [{ path: 'db/1.sql', line: 3, message: 'ALTER TABLE on unknown table x' }] },
      }),
    )
    fireEvent.click(await screen.findByRole('button', { name: '1 not understood' }))
    fireEvent.click(screen.getByRole('button', { name: /db\/1\.sql:3/ }))
    expect(booted.store.filePath).toBe('db/1.sql')
  })

  it('shows the empty states', async () => {
    await boot((c) => c.git.schema.mockResolvedValue({ stamp: 's', unchanged: false, files: [], current: { tables: [], warnings: [] } }))
    expect(await screen.findByText('No SQL migrations or schema.prisma found.')).toBeTruthy()
  })

  it('files but no tables', async () => {
    await boot((c) => c.git.schema.mockResolvedValue({ stamp: 's', unchanged: false, files: ['a.sql'], current: { tables: [], warnings: [] } }))
    expect(await screen.findByText('No tables yet.')).toBeTruthy()
  })

  it('an error offers Retry', async () => {
    // It keeps failing until Retry: a git reload also reads the schema again, at no fixed moment,
    // and a click during a read is dropped, so it clicks with none under way.
    let failing = true
    let reading = 0
    await boot((c) => {
      const read = c.git.schema.getMockImplementation()!
      c.git.schema.mockImplementation(async (stamp: string) => {
        reading += 1
        await Promise.resolve()
        reading -= 1
        if (failing) throw new Error('boom')
        return read(stamp)
      })
    })
    const retry = await waitFor(() => {
      expect(reading).toBe(0)
      return screen.getByRole('button', { name: 'Retry' })
    })
    failing = false
    fireEvent.click(retry)
    expect(await screen.findByText('2 tables · 1 new')).toBeTruthy()
  })

  it('an unlinked folder shows LinkRepo', async () => {
    await boot((c) => c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' }))
    expect(await screen.findByRole('heading', { name: 'Link this project to your local repository' })).toBeTruthy()
  })

  it("does not show another project's tables when this one is not linked", async () => {
    const client = await freshClient()
    client.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' })
    const { schema } = await import('../store/schema')
    await schema.load('other-ws')
    expect(schema.getState().data).not.toBeNull()
    await bootWorkspace(
      {},
      () =>
        page('database', async () => {
          const { Database } = await import('./Database')
          return <Database />
        }),
      { client },
    )
    expect(await screen.findByRole('heading', { name: 'Link this project to your local repository' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Tables · 0' })).toBeTruthy()
  })
})
