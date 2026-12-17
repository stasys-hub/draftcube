import { X } from 'lucide-react';
import {
  Dialog as RadixDialog,
  DropdownMenu as RadixDropdownMenu,
  Popover as RadixPopover,
  Tooltip as RadixTooltip
} from 'radix-ui';
import type React from 'react';
import { forwardRef } from 'react';
import { cn } from '@/lib/cn';

/**
 * Shared floating HUD island surface classes (ADR-0009) used consistently across
 * panels, toolbars, popovers, dropdown menus, and modal dialogs.
 */
export const FLOATING_SURFACE_CLASS =
  'rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-rail)]/95 shadow-2xl backdrop-blur-md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md' | 'icon';
}

/**
 * Accessible button primitive styled with Draftcube theme tokens.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
          'disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
          variant === 'default' &&
            'bg-[var(--accent)] text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]',
          variant === 'secondary' &&
            'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)]',
          variant === 'outline' &&
            'bg-transparent text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] border border-[var(--border-strong)]',
          variant === 'ghost' &&
            'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
          variant === 'danger' &&
            'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 border border-rose-500/25',
          size === 'sm' && 'h-7 px-2.5 text-xs',
          size === 'md' && 'h-8 px-3 text-xs',
          size === 'icon' && 'h-8 w-8 p-0',
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

/**
 * Text input primitive matching Draftcube floating surface tokens.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => {
  return (
    <input
      ref={ref}
      className={cn(
        'h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 text-xs',
        'text-[var(--text-primary)] placeholder:text-[var(--text-muted)]',
        'focus:border-[var(--accent)] focus:outline-none transition-colors',
        className
      )}
      {...props}
    />
  );
});
Input.displayName = 'Input';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'accent' | 'neutral' | 'danger' | 'success';
}

/**
 * Compact numeric or status badge styled with Draftcube theme tokens.
 */
export const Badge = ({ className, variant = 'accent', ...props }: BadgeProps) => {
  return (
    <span
      className={cn(
        'inline-flex min-w-5 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none',
        variant === 'accent' && 'bg-[var(--accent)] text-[var(--accent-foreground)]',
        variant === 'neutral' && 'bg-[var(--surface-subtle)] text-[var(--text-secondary)]',
        variant === 'danger' && 'bg-rose-500/20 text-rose-400',
        variant === 'success' && 'bg-emerald-500/20 text-emerald-400',
        className
      )}
      {...props}
    />
  );
};

export interface TooltipProps {
  label: string;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: React.ReactNode;
}

/**
 * Radix-backed hover tooltip with optional keyboard shortcut pill.
 */
export const Tooltip = ({ label, shortcut, side = 'right', children }: TooltipProps) => {
  return (
    <RadixTooltip.Root delayDuration={250}>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={8}
          className={cn(
            'z-50 flex items-center gap-2 rounded-lg border border-[var(--border-strong)]',
            'bg-[var(--surface-elevated)]/95 px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-lg backdrop-blur-md'
          )}
        >
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
              {shortcut}
            </kbd>
          )}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
};

export const TooltipProvider = RadixTooltip.Provider;

export interface ModalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Accessible Radix Dialog wrapper for command palette, workspace modals, and shortcuts.
 */
export const ModalDialog = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  className
}: ModalDialogProps) => {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]" />
        <RadixDialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[calc(100vw-24px)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col',
            FLOATING_SURFACE_CLASS,
            'border-[var(--border-strong)] p-4 text-[var(--text-primary)] focus:outline-none',
            className
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <RadixDialog.Title className="text-sm font-semibold text-[var(--text-primary)]">
                {title}
              </RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)]',
                  'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                )}
              >
                <X className="h-4 w-4" />
              </button>
            </RadixDialog.Close>
          </div>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-0.5">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
};

export const DropdownMenu = RadixDropdownMenu.Root;
export const DropdownMenuTrigger = RadixDropdownMenu.Trigger;

export interface DropdownMenuContentProps
  extends React.ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content> {}

/**
 * Floating Radix DropdownMenu surface aligned with Draftcube HUD tokens.
 */
export const DropdownMenuContent = forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  ({ className, sideOffset = 8, align = 'start', ...props }, ref) => (
    <RadixDropdownMenu.Portal>
      <RadixDropdownMenu.Content
        ref={ref}
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-50 min-w-[228px] p-1.5 text-[var(--text-primary)]',
          FLOATING_SURFACE_CLASS,
          'border-[var(--border-strong)]',
          className
        )}
        {...props}
      />
    </RadixDropdownMenu.Portal>
  )
);
DropdownMenuContent.displayName = 'DropdownMenuContent';

export interface DropdownMenuItemProps
  extends React.ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> {}

/**
 * Accessible dropdown menu item with hover/focus highlight matching Draftcube controls.
 */
export const DropdownMenuItem = forwardRef<HTMLDivElement, DropdownMenuItemProps>(
  ({ className, ...props }, ref) => (
    <RadixDropdownMenu.Item
      ref={ref}
      className={cn(
        'relative flex cursor-pointer select-none items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium',
        'text-[var(--text-primary)] outline-none transition-colors',
        'data-[highlighted]:bg-[var(--surface-subtle)] data-[highlighted]:text-[var(--text-primary)]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
        className
      )}
      {...props}
    />
  )
);
DropdownMenuItem.displayName = 'DropdownMenuItem';

export const DropdownMenuSeparator = ({ className }: { className?: string }) => (
  <RadixDropdownMenu.Separator className={cn('my-1 h-px bg-[var(--border-subtle)]', className)} />
);

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;

export interface PopoverContentProps
  extends React.ComponentPropsWithoutRef<typeof RadixPopover.Content> {}

/**
 * Non-blocking floating Radix Popover surface aligned with Draftcube HUD tokens.
 */
export const PopoverContent = forwardRef<HTMLDivElement, PopoverContentProps>(
  ({ className, sideOffset = 8, align = 'start', ...props }, ref) => (
    <RadixPopover.Portal>
      <RadixPopover.Content
        ref={ref}
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-40 w-[300px] p-3 text-[var(--text-primary)] outline-none',
          FLOATING_SURFACE_CLASS,
          'border-[var(--border-strong)]',
          className
        )}
        {...props}
      />
    </RadixPopover.Portal>
  )
);
PopoverContent.displayName = 'PopoverContent';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Accessible toggle switch primitive shared across settings and inspector panels.
 */
export const Switch = ({
  checked,
  onCheckedChange,
  ariaLabel,
  disabled = false,
  className
}: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    onClick={() => onCheckedChange(!checked)}
    className={cn(
      'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
      'disabled:pointer-events-none disabled:opacity-45',
      checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-hover)]',
      className
    )}
  >
    <span
      aria-hidden="true"
      className={cn(
        'block h-4 w-4 rounded-full bg-white shadow transition-transform',
        checked ? 'translate-x-4.5' : 'translate-x-0.5'
      )}
    />
  </button>
);

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedControlOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  /** Use `'tablist'` for panel/view switchers and `'group'` for toggle choices. */
  variant?: 'tablist' | 'group';
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Shared segmented pill control styled with Draftcube surface tokens.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  variant = 'group',
  size = 'md',
  className
}: SegmentedControlProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const count = Math.max(1, options.length);
  const gridStyle = { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` };
  const indicatorStyle: React.CSSProperties = {
    width: `calc((100% - 8px - ${(count - 1) * 4}px) / ${count})`,
    transform: `translateX(calc(${activeIndex} * (100% + 4px)))`
  };
  const containerClass = cn(
    'relative grid gap-1 rounded-xl bg-[var(--surface-subtle)] p-1',
    className
  );
  const itemClass = (active: boolean) =>
    cn(
      'relative z-10 flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors cursor-pointer select-none',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
      size === 'sm' ? 'h-6 px-2 text-[10px]' : 'h-7 px-2 text-[11px]',
      active
        ? 'text-[var(--text-primary)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    );

  const slidingIndicator = (
    <span
      aria-hidden="true"
      style={indicatorStyle}
      className="draftcube-tab-indicator pointer-events-none absolute top-1 bottom-1 left-1 rounded-lg bg-[var(--surface-elevated)] shadow-sm"
    />
  );

  if (variant === 'tablist') {
    return (
      <div role="tablist" aria-label={ariaLabel} style={gridStyle} className={containerClass}>
        {slidingIndicator}
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onValueChange(option.value)}
              className={itemClass(active)}
            >
              {option.icon}
              <span className="truncate">{option.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <fieldset
      aria-label={ariaLabel}
      style={gridStyle}
      className={cn('m-0 border-0', containerClass)}
    >
      {slidingIndicator}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onValueChange(option.value)}
            className={itemClass(active)}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * Consistent uppercase eyebrow label for panel and modal subsections.
 */
export const SectionLabel = ({
  children,
  className
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <span
    className={cn(
      'text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]',
      className
    )}
  >
    {children}
  </span>
);

export const Separator = ({ className }: { className?: string }) => (
  <div className={cn('h-px w-full bg-[var(--border-subtle)]', className)} />
);
