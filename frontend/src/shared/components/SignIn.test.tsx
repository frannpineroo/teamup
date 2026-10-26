import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../client/types'
import { session } from '../../test/builders'
import { installFakeClient, type FakeClient } from '../../test/fakeClient'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

let client: FakeClient

async function renderSignIn(expiredEmail: string | null = null) {
  const { SignIn } = await import('./SignIn')
  const onSignedIn = vi.fn()
  render(<SignIn expiredEmail={expiredEmail} onSignedIn={onSignedIn} />)
  return onSignedIn
}

const emailField = () => screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement
const codeField = () => screen.getByRole('textbox', { name: 'Code' }) as HTMLInputElement

async function toCodeStep() {
  fireEvent.change(emailField(), { target: { value: 'user@example.com' } })
  fireEvent.submit(emailField().form!)
  await screen.findByText('Check your email')
}

describe('formatCode', () => {
  it('uppercases, keeps 8 characters and adds the dash', async () => {
    const { formatCode } = await import('./SignIn')
    expect(formatCode('abcd efgh')).toBe('ABCD-EFGH')
    expect(formatCode('ABCD-EFGH-XY')).toBe('ABCD-EFGH')
    expect(formatCode('ab')).toBe('AB')
  })
})

describe('SignIn', () => {
  beforeEach(() => {
    client = installFakeClient()
    client.sessionValue = session()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers the providers the server has, then email', async () => {
    client.methodsValue = ['email', 'github', 'google']
    await renderSignIn()
    expect(screen.getByText('Sign in to teamup')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Continue with GitHub' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy()
    expect(screen.getByText('or')).toBeTruthy()
    expect(document.activeElement).toBe(emailField())
    expect(screen.getByRole('button', { name: 'Continue with email' })).toBeTruthy()
    expect(document.querySelector('.button.primary')).toBeNull()
  })

  it('shows only email when the server offers nothing else', async () => {
    client.methodsValue = ['email']
    await renderSignIn()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue with email' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Continue with GitHub' })).toBeNull()
    expect(screen.queryByText('or')).toBeNull()
  })

  it('sends the code and asks for it', async () => {
    await renderSignIn()
    await toCodeStep()
    expect(client.emailSend).toHaveBeenCalledWith('user@example.com')
    expect(screen.getByText('We sent a code to user@example.com. It expires in 5 minutes.')).toBeTruthy()
  })

  it('formats a pasted code and signs in with it', async () => {
    const onSignedIn = await renderSignIn()
    await toCodeStep()
    fireEvent.change(codeField(), { target: { value: 'abcd-efgh' } })
    expect(codeField().value).toBe('ABCD-EFGH')
    let finish: (s: ReturnType<typeof session>) => void = () => {}
    client.emailVerify.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(true))
    expect(client.emailVerify).toHaveBeenCalledWith('user@example.com', 'ABCD-EFGH')
    await act(async () => finish(session()))
    expect(onSignedIn).toHaveBeenCalledWith(session())
  })

  it('explains an invalid code and shows the server message when rate limited', async () => {
    await renderSignIn()
    await toCodeStep()
    fireEvent.change(codeField(), { target: { value: 'ABCDEFGH' } })
    client.emailVerify.mockRejectedValueOnce(new ApiError('invalid_code', 'invalid or expired code'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That code is invalid or expired.')
    expect(document.querySelector('.form-error')).toBeTruthy()

    client.emailVerify.mockRejectedValueOnce(new ApiError('rate_limited', 'too many codes requested; try again in 1 minute'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('too many codes requested; try again in 1 minute'),
    )
  })

  it('counts down before a code can be resent', async () => {
    vi.useFakeTimers()
    await act(async () => { await renderSignIn() })
    await act(async () => {
      fireEvent.change(emailField(), { target: { value: 'user@example.com' } })
      fireEvent.submit(emailField().form!)
    })
    const resend = () => screen.getByRole('button', { name: /^Resend/ }) as HTMLButtonElement
    expect(resend().textContent).toBe('Resend in 60s')
    expect(resend().disabled).toBe(true)
    await act(async () => vi.advanceTimersByTime(18_000))
    expect(resend().textContent).toBe('Resend in 42s')
    await act(async () => vi.advanceTimersByTime(42_000))
    expect(resend().textContent).toBe('Resend code')
    expect(resend().disabled).toBe(false)
    await act(async () => { fireEvent.click(resend()) })
    expect(client.emailSend).toHaveBeenCalledTimes(2)
  })

  it('goes back to the start with the email kept', async () => {
    await renderSignIn()
    await toCodeStep()
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    expect(screen.getByText('Sign in to teamup')).toBeTruthy()
    expect(emailField().value).toBe('user@example.com')
  })

  it('asks a new user for a name and repeats the call with it', async () => {
    const onSignedIn = await renderSignIn()
    await toCodeStep()
    fireEvent.change(codeField(), { target: { value: 'ABCDEFGH' } })
    client.emailVerify.mockRejectedValueOnce(new ApiError('name_required', 'name is required for a new account'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText("What's your name?")).toBeTruthy()
    expect(screen.getByText('Your teammates see it in tasks, chats and mentions.')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled())
    expect(client.emailVerify).toHaveBeenLastCalledWith('user@example.com', 'ABCD-EFGH', 'Ana')
  })

  it('goes back to the code when it expired while the name was typed', async () => {
    await renderSignIn()
    await toCodeStep()
    fireEvent.change(codeField(), { target: { value: 'ABCDEFGH' } })
    client.emailVerify.mockRejectedValueOnce(new ApiError('name_required', 'name is required for a new account'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByText("What's your name?")
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Ana' } })
    client.emailVerify.mockRejectedValueOnce(new ApiError('invalid_code', 'invalid or expired code'))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Check your email')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('That code is invalid or expired.')
  })

  it('waits for the browser and cancels without an error', async () => {
    await renderSignIn()
    client.signIn.mockImplementationOnce(
      () => new Promise((_, reject) => client.cancelSignIn.mockImplementationOnce(async () => reject(new ApiError('cancelled', 'sign-in cancelled')))),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with GitHub' }))
    expect(screen.getByText('Continue in your browser')).toBeTruthy()
    expect(screen.getByText('Finish signing in with GitHub, then come back here.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(client.cancelSignIn).toHaveBeenCalled())
    expect(await screen.findByText('Sign in to teamup')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says the session expired and fills in the email', async () => {
    await renderSignIn('user@example.com')
    expect(screen.getByText('Your session expired. Sign in again.')).toBeTruthy()
    expect(emailField().value).toBe('user@example.com')
  })
})
