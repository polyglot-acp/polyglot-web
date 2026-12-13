import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface AerospaceSelectOption {
  value: string;
  label: string;
  description?: string | null;
  badge?: string | null;
  dotColor?: string;
  icon?: ReactNode;
  group?: string | null;
  disabled?: boolean;
}

export interface AerospaceSelectProps {
  id?: string;
  ariaLabel: string;
  value: string;
  options: AerospaceSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placement?: "top" | "bottom";
  align?: "left" | "right";
  variant?: "ghost" | "field";
  size?: "sm" | "md";
  fullWidth?: boolean;
  icon?: ReactNode;
  trailingBadge?: ReactNode;
  prefixLabel?: string;
  placeholder?: string;
  busy?: boolean;
  title?: string;
  menuHeader?: string;
  menuFooter?: ReactNode;
  className?: string;
}

export function AerospaceSelect({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  disabled = false,
  placement = "bottom",
  align = "left",
  variant = "field",
  size = "sm",
  fullWidth = false,
  icon,
  trailingBadge,
  prefixLabel,
  placeholder = "Select…",
  busy = false,
  title,
  menuHeader,
  menuFooter,
  className = "",
}: AerospaceSelectProps) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const grouped = useMemo(() => {
    const groups: Array<{
      group: string | null;
      items: Array<{ option: AerospaceSelectOption; index: number }>;
    }> = [];
    const byName = new Map<string | null, number>();

    options.forEach((option, index) => {
      const key = option.group ?? null;
      const existingIdx = byName.get(key);
      if (existingIdx !== undefined) {
        groups[existingIdx].items.push({ option, index });
      } else {
        byName.set(key, groups.length);
        groups.push({ group: key, items: [{ option, index }] });
      }
    });
    return groups;
  }, [options]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(ev: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    function handleEscape(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  function openMenu() {
    if (disabled || busy || options.length === 0) return;
    const currentIdx = options.findIndex((opt) => opt.value === value && !opt.disabled);
    const firstEnabled = options.findIndex((opt) => !opt.disabled);
    setHighlightIdx(currentIdx >= 0 ? currentIdx : Math.max(0, firstEnabled));
    setOpen(true);
  }

  function handleSelect(opt: AerospaceSelectOption) {
    if (opt.disabled) return;
    setOpen(false);
    if (opt.value !== value) {
      onChange(opt.value);
    }
  }

  function moveHighlight(delta: number) {
    if (options.length === 0) return;
    let next = highlightIdx;
    for (let step = 0; step < options.length; step++) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setHighlightIdx(next);
        return;
      }
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled || busy) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) openMenu();
      else moveHighlight(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openMenu();
      else moveHighlight(-1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) {
        openMenu();
      } else {
        const target = options[highlightIdx];
        if (target) handleSelect(target);
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  }

  const displayLabel = selectedOption?.label || value || placeholder;
  const triggerIcon = icon ?? selectedOption?.icon;

  return (
    <div
      ref={rootRef}
      className={`aero-select variant-${variant} ${fullWidth ? "full-width" : ""} ${
        open ? "open" : ""
      } ${className}`}
    >
      <button
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        className={`aero-select-trigger variant-${variant} size-${size} ${open ? "open" : ""}`}
        disabled={disabled || busy || options.length === 0}
        title={title ?? selectedOption?.description ?? displayLabel}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="aero-select-trigger-main">
          {triggerIcon && <span className="aero-select-icon">{triggerIcon}</span>}
          {!triggerIcon && selectedOption?.dotColor && (
            <span
              className="aero-select-dot"
              style={{ background: selectedOption.dotColor }}
            />
          )}
          {prefixLabel && <span className="aero-select-prefix">{prefixLabel}</span>}
          <span className="aero-select-value">{displayLabel}</span>
          {trailingBadge}
        </span>
        <ChevronDown
          size={12}
          className={`aero-select-chevron ${open ? "rotated" : ""}`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className={`aero-select-menu placement-${placement} align-${align} ${
            fullWidth ? "full-width" : ""
          }`}
        >
          {menuHeader && <div className="aero-select-menu-header">{menuHeader}</div>}
          <div className="aero-select-scroll">
            {grouped.map((bucket, bIdx) => (
              <div key={bucket.group ?? `g-${bIdx}`} className="aero-select-group">
                {bucket.group && (
                  <div className="aero-select-group-label">{bucket.group}</div>
                )}
                {bucket.items.map(({ option, index }) => {
                  const isSelected = option.value === value;
                  const isHighlighted = index === highlightIdx;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      className={`aero-select-option ${isSelected ? "selected" : ""} ${
                        isHighlighted ? "highlighted" : ""
                      }`}
                      onMouseEnter={() => setHighlightIdx(index)}
                      onClick={() => handleSelect(option)}
                    >
                      <span className="aero-select-option-main">
                        {option.icon && (
                          <span className="aero-select-option-icon">{option.icon}</span>
                        )}
                        {!option.icon && option.dotColor && (
                          <span
                            className="aero-select-dot"
                            style={{ background: option.dotColor }}
                          />
                        )}
                        <span className="aero-select-option-text">
                          <span className="aero-select-option-label">{option.label}</span>
                          {option.description && (
                            <span className="aero-select-option-desc">
                              {option.description}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="aero-select-option-right">
                        {option.badge && (
                          <span className="aero-select-badge">{option.badge}</span>
                        )}
                        {isSelected && <Check size={13} className="aero-select-check" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {menuFooter && <div className="aero-select-footer">{menuFooter}</div>}
        </div>
      )}
    </div>
  );
}
