import { useState } from 'react'
import { applyTheme, loadTheme, saveTheme, type ThemePref } from '../../../lib/theme'

export function Appearance() {
  const [pref, setPref] = useState(loadTheme)
  const choose = (value: ThemePref) => {
    setPref(value)
    saveTheme(value)
    applyTheme(value)
  }
  return (
    <>
      <h1>Appearance</h1>
      <fieldset className="settings-block appearance-options">
        <legend>Theme</legend>
        {(['system', 'dark', 'light'] as const).map((value) => (
          <label key={value}>
            <input type="radio" name="theme" value={value} checked={pref === value} onChange={() => choose(value)} />
            {value[0].toUpperCase() + value.slice(1)}
          </label>
        ))}
      </fieldset>
    </>
  )
}
