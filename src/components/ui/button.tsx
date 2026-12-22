import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap border border-transparent bg-clip-padding text-[13px] font-[550] leading-none tracking-normal outline-none select-none transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus-color)] motion-safe:active:scale-[.97] disabled:pointer-events-none disabled:scale-100 disabled:opacity-100 disabled:cursor-default aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "border-[var(--ui-btn-primary-border)] bg-[var(--ui-btn-primary)] font-[650] text-[var(--ui-btn-primary-ink)] hover:border-[var(--ui-btn-primary-border-hover)] hover:bg-[var(--ui-btn-primary-hover)] hover:text-[var(--ui-btn-primary-ink-hover)] active:bg-[var(--ui-btn-primary-press)]",
        outline:
          "border-[var(--ui-btn-secondary-border)] bg-[var(--ui-btn-secondary)] text-[var(--ui-btn-secondary-ink)] hover:border-[var(--ui-btn-secondary-border-hover)] hover:bg-[var(--ui-btn-secondary-hover)] hover:text-white active:bg-[var(--ui-btn-secondary-press)]",
        secondary:
          "border-[var(--ui-btn-secondary-border)] bg-[var(--ui-btn-secondary)] text-[var(--ui-btn-secondary-ink)] hover:border-[var(--ui-btn-secondary-border-hover)] hover:bg-[var(--ui-btn-secondary-hover)] hover:text-white active:bg-[var(--ui-btn-secondary-press)]",
        ghost:
          "text-[var(--ui-text-1)] hover:border-[var(--ui-btn-secondary-border-hover)] hover:bg-[var(--ui-btn-secondary-hover)] hover:text-white active:bg-[var(--ui-btn-secondary-press)] disabled:text-[var(--ui-text-2)]",
        destructive:
          "border-[var(--ui-error)] bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:outline-[var(--ui-error)] dark:bg-destructive/20 dark:hover:bg-destructive/30",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-[34px] gap-2 rounded-[4px] px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-[34px] gap-2 rounded-[4px] px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-[34px] rounded-[4px]",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9 rounded-[4px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"
  const control = variant === "destructive" || variant === "link" ? undefined
    : size?.startsWith("icon") ? "icon"
    : variant === "default" ? "primary"
    : variant === "ghost" ? "ghost" : "secondary"

  return (
    <Comp
      data-slot="button"
      data-control={control}
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
