import type { Editor } from '../client/types'

const KEY = 'teamup.editor'

export function loadEditor(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function saveEditor(id: string): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    // The preference still applies for this session.
  }
}

export function pickEditor(pref: string | null, list: Editor[]): Editor | null {
  return list.find((editor) => editor.id === pref && editor.installed) ?? list.find((editor) => editor.installed) ?? null
}
