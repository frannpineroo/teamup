import type { ITheme } from '@xterm/xterm'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** ANSI colors dark enough to read on a white terminal; xterm's defaults assume a dark one. */
const LIGHT_ANSI: ITheme = {
  black: '#1d1d1f',
  red: '#c7352e',
  green: '#1d7a46',
  yellow: '#8a6100',
  blue: '#2563d9',
  magenta: '#9b3fbf',
  cyan: '#0f7c8c',
  white: '#55555a',
  brightBlack: '#68686d',
  brightRed: '#a82b25',
  brightGreen: '#16643a',
  brightYellow: '#6f4e00',
  brightBlue: '#1d4fb0',
  brightMagenta: '#7e3299',
  brightCyan: '#0b6370',
  brightWhite: '#1d1d1f',
}

/** The xterm theme for the current app theme, from the same tokens as the rest of the UI. */
export function terminalTheme(): ITheme {
  const base: ITheme = { background: css('--bg'), foreground: css('--text'), cursor: css('--text'), selectionBackground: css('--sel') }
  return document.documentElement.dataset.theme === 'light' ? { ...base, ...LIGHT_ANSI } : base
}
