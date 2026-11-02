/** Whether teamup's window is in front. One place, so every rule agrees on what it means. */
export function windowFocused(): boolean {
  return document.hasFocus()
}
