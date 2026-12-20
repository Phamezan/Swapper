import { forwardRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { Search, X } from "@/components/icons/lucide";
import "./search-field.css";

export interface SearchFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type"> {
  /** Outer wrapper class for layout/width overrides. */
  wrapperClassName?: string;
  /** Compact (30px) or standard (34px) height. */
  size?: "sm" | "md";
  /** Use "flush" when the parent container already provides the border/background (e.g. TitleBar palette). */
  variant?: "default" | "flush";
  /** Custom leading element (defaults to animated Search icon). */
  leading?: ReactNode;
  /** Optional extra trailing content rendered after the clear button. */
  trailing?: ReactNode;
  /** Shows a clear button when provided and value is non-empty (or showClear is true). */
  onClear?: () => void;
  /** Force showing the clear button even when value is empty (e.g. selected filter state). */
  showClear?: boolean;
  clearLabel?: string;
  /** Press Escape to call onClear when non-empty. */
  clearOnEscape?: boolean;
  /** Optional class for the clear button. */
  clearClassName?: string;
  /** Optional input type (defaults to "text" to avoid native browser cancel icons). */
  inputType?: "text" | "search";
}

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  (
    {
      wrapperClassName,
      size = "md",
      variant = "default",
      leading,
      trailing,
      onClear,
      showClear,
      clearLabel = "Clear search",
      clearOnEscape = false,
      clearClassName,
      inputType = "text",
      value,
      onKeyDown,
      onFocus,
      onBlur,
      disabled,
      autoComplete = "off",
      spellCheck = false,
      ...inputProps
    },
    ref,
  ) => {
    const [editing, setEditing] = useState(false);
    const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);
    const displayClear = Boolean(onClear) && (showClear ?? hasValue);
    const iconSize = size === "sm" ? 14 : 15;
    const classes = [
      "sw-search",
      size === "sm" ? "is-sm" : "",
      variant === "flush" ? "is-flush" : "",
      wrapperClassName ?? "",
    ]
      .filter(Boolean)
      .join(" ");

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (clearOnEscape && event.key === "Escape" && onClear && (showClear ?? hasValue)) {
        event.preventDefault();
        onClear();
        return;
      }
      onKeyDown?.(event);
    };

    return (
      <label className={classes} data-control="search" data-editing={editing ? "true" : undefined}>
        <span className="sw-search-leading" aria-hidden>
          {leading ?? <Search size={iconSize} aria-hidden />}
        </span>
        <input
          ref={ref}
          type={inputType}
          value={value}
          autoComplete={autoComplete}
          spellCheck={spellCheck}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          onFocus={(event) => {
            setEditing(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setEditing(false);
            onBlur?.(event);
          }}
          {...inputProps}
        />
        {displayClear && (
          <button
            type="button"
            className={clearClassName ? `sw-search-clear ${clearClassName}` : "sw-search-clear"}
            aria-label={clearLabel}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onClear}
          >
            <X size={13} aria-hidden />
          </button>
        )}
        {trailing}
      </label>
    );
  },
);

SearchField.displayName = "SearchField";
