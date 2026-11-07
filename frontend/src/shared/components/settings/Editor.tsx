import { useEffect, useState } from 'react'
import { client } from '../../../client'
import type { Editor as EditorInfo } from '../../../client/types'
import { loadEditor, pickEditor, saveEditor } from '../../../lib/editorPref'
import { message } from './message'

export function Editor() {
  const [list, setList] = useState<EditorInfo[]>([])
  const [pref, setPref] = useState(loadEditor)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    client.editors.list().then(
      (editors) => { if (!cancelled) setList(editors) },
      (err) => { if (!cancelled) setError(message(err)) },
    )
    return () => { cancelled = true }
  }, [])
  const selected = pickEditor(pref, list)
  const choose = (id: string) => {
    setPref(id)
    saveEditor(id)
  }
  return (
    <>
      <h1>Editor</h1>
      <fieldset className="settings-block appearance-options">
        <legend>Editor</legend>
        {list.map((editor) => (
          <label key={editor.id}>
            <input type="radio" name="editor" value={editor.id} checked={selected?.id === editor.id} disabled={!editor.installed} onChange={() => choose(editor.id)} />
            {editor.name}
            {!editor.installed && <> <span className="mute">Not installed</span></>}
          </label>
        ))}
      </fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  )
}
