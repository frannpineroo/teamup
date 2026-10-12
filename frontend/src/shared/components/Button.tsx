import type { ComponentPropsWithRef, ReactNode } from 'react'

type ButtonProps = {
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  size?: 'sm' | 'md'
  /** Drawn before the label; hidden from assistive tech. */
  icon?: ReactNode
  /** Square, icon only: needs an aria-label. */
  iconOnly?: boolean
} & ComponentPropsWithRef<'button'>

/** The one button shape: a 6px-radius rectangle of fixed height whose label is centered and
 * never wraps. Rows, menu items and text links are not buttons in this sense. */
export function Button({ variant = 'default', size = 'md', icon, iconOnly, className, type = 'button', children, ...rest }: ButtonProps) {
  if (iconOnly && !rest['aria-label']) throw new Error('Button: iconOnly needs an aria-label')
  const classes = ['button', variant, size, iconOnly ? 'icon-only' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <button type={type} className={classes} {...rest}>
      {icon && (
        <span className="button-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {!iconOnly && children}
    </button>
  )
}
