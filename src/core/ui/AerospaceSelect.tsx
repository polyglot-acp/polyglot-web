import { useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Loader2 } from "lucide-react";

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

// eslint-disable-next-line complexity -- legacy select control (36/30); split in follow-up refactor.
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
  // Delay showing subtle syncing indicator so fast <220ms roundtrips never blink/flash.
  const [showSyncSpinner, setShowSyncSpinner] = useState(false);
  const listboxId = useId();

  useEffect(() => {
    if (!busy) {
      setShowSyncSpinner(false);
      return;
    }
    const t = window.setTimeout(() => setShowSyncSpinner(true), 220);
    return () => window.clearTimeout(t);
  }, [busy]);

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

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      if (disabled || busy || options.length === 0) return;
      const currentIdx = options.findIndex((opt) => opt.value === value && !opt.disabled);
      const firstEnabled = options.findIndex((opt) => !opt.disabled);
      setHighlightIdx(currentIdx >= 0 ? currentIdx : Math.max(0, firstEnabled));
    }
    setOpen(nextOpen);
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
      if (!open) handleOpenChange(true);
      else moveHighlight(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) handleOpenChange(true);
      else moveHighlight(-1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) {
        handleOpenChange(true);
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
  const isActuallyDisabled = disabled || options.length === 0;

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <div
        className={`aero-select variant-${variant} ${fullWidth ? "full-width" : ""} ${
          open ? "open" : ""
        } ${className}`}
      >
        <Popover.Trigger asChild>
          <button
            id={id}
            type="button"
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-haspopup="listbox"
            aria-busy={busy || undefined}
            aria-controls={open ? listboxId : undefined}
            className={`aero-select-trigger variant-${variant} size-${size} ${
              open ? "open" : ""
            } ${busy ? "syncing" : ""}`}
            disabled={isActuallyDisabled}
            title={title ?? selectedOption?.description ?? displayLabel}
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
            {showSyncSpinner ? (
              <Loader2 size={11.5} className="aero-select-chevron spin-icon" />
            ) : (
              <ChevronDown
                size={12}
                className={`aero-select-chevron ${open ? "rotated" : ""}`}
              />
            )}
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            side={placement}
            align={align === "right" ? "end" : "start"}
            sideOffset={6}
            collisionPadding={10}
            onOpenAutoFocus={(e) => e.preventDefault()}
            className={`aero-select-menu aero-select-portal-menu ${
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
            {menuFooter && <div className="aero-select-menu-footer">{menuFooter}</div>}
          </Popover.Content>
        </Popover.Portal>
      </div>
    </Popover.Root>
  );
}
