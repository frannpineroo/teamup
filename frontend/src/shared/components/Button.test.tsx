import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './Button'

describe('Button', () => {
  it('is a type=button with the shape classes', () => {
    render(<Button>Save</Button>)
    const b = screen.getByRole('button', { name: 'Save' })
    expect(b.getAttribute('type')).toBe('button')
    expect(b.className.split(' ')).toEqual(['button', 'default', 'md'])
  })

  it('takes variant, size and extra classes', () => {
    render(
      <Button variant="primary" size="sm" className="on">
        Go
      </Button>,
    )
    expect(screen.getByRole('button', { name: 'Go' }).className.split(' ')).toEqual(['button', 'primary', 'sm', 'on'])
  })

  it('puts the icon before the label, hidden from assistive tech', () => {
    render(<Button icon={<svg data-testid="ic" />}>Open PR</Button>)
    const b = screen.getByRole('button', { name: 'Open PR' })
    expect(b.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
    expect(b.firstElementChild?.contains(screen.getByTestId('ic'))).toBe(true)
  })

  it('iconOnly is square and needs an aria-label', () => {
    render(<Button iconOnly aria-label="Fetch" icon={<svg />} />)
    expect(screen.getByRole('button', { name: 'Fetch' }).className).toContain('icon-only')
    expect(() => render(<Button iconOnly icon={<svg />} />)).toThrow(/aria-label/)
  })

  it('passes the rest through', () => {
    render(
      <Button disabled title="Nothing to push">
        Push
      </Button>,
    )
    const b = screen.getByRole('button', { name: 'Push' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.title).toBe('Nothing to push')
  })
})
