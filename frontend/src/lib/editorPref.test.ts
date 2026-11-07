import { afterEach, describe, expect, it } from 'vitest'
import { loadEditor, pickEditor, saveEditor } from './editorPref'

const vscode = { id: 'vscode' as const, name: 'Visual Studio Code', installed: true }
const cursor = { id: 'cursor' as const, name: 'Cursor', installed: true }

afterEach(() => localStorage.removeItem('teamup.editor'))

describe('editor preferences', () => {
  it('uses the installed preference before the default editor', () => {
    expect(pickEditor('cursor', [vscode, cursor])).toEqual(cursor)
  })

  it('defaults to the first installed editor, VS Code before Cursor', () => {
    expect(pickEditor(null, [vscode, cursor])).toEqual(vscode)
    expect(pickEditor('vscode', [{ ...vscode, installed: false }, cursor])).toEqual(cursor)
    expect(pickEditor('unknown', [vscode, cursor])).toEqual(vscode)
  })

  it('returns null when no editor is installed', () => {
    expect(pickEditor(null, [{ ...vscode, installed: false }, { ...cursor, installed: false }])).toBeNull()
    expect(pickEditor('vscode', [])).toBeNull()
  })

  it('persists the choice under teamup.editor', () => {
    localStorage.removeItem('teamup.editor')
    expect(loadEditor()).toBeNull()
    saveEditor('cursor')
    expect(localStorage.getItem('teamup.editor')).toBe('cursor')
    expect(loadEditor()).toBe('cursor')
  })
})
