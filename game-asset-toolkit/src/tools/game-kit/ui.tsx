"use client";

import { useEffect, useId, type ReactNode } from "react";
import { FileImage, LoaderCircle, X } from "lucide-react";
import Toggle from "@/components/ui/Toggle";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";
import type { JobProgress } from "./job";

/**
 * Small, calm building blocks shared by the game-dev tools. The comic styling
 * lives around the tool (ToolPage, DropZone, results); these stay quiet so
 * the work area reads clearly.
 */

export const inputClass = "h-10 w-full min-w-0 rounded-xl border-2 border-border bg-background px-3 text-sm tabular-nums text-foreground transition-colors hover:border-border-strong focus-visible:border-line focus-visible:outline-none disabled:opacity-55";

export function Panel({ title, actions, children, className, bodyClassName }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn("min-w-0 overflow-hidden rounded-2xl border-2 border-border bg-surface-elevated", className)}>
      <div className="flex min-h-[52px] items-center justify-between gap-3 border-b-2 border-dashed border-border px-4 py-2.5 sm:px-5">
        <h2 className="font-display text-[15px] font-bold tracking-[-0.01em]">{title}</h2>
        {actions}
      </div>
      <div className={cn("p-4 sm:p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: (id: string, describedBy?: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-[13px] font-medium text-foreground/85">{label}</label>
      {children(id, hint ? `${id}-hint` : undefined)}
      {hint && <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function NumberField({ label, value, onChange, min = 0, max, step = 1, hint, suffix, disabled }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; hint?: ReactNode; suffix?: string; disabled?: boolean }) {
  return (
    <Field label={suffix ? `${label} · ${suffix}` : label} hint={hint}>
      {(id, describedBy) => (
        <input
          id={id}
          type="number"
          inputMode={step < 1 ? "decimal" : "numeric"}
          className={inputClass}
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value === "" ? NaN : Number(event.target.value))}
        />
      )}
    </Field>
  );
}

export function SelectField<T extends string | number>({ label, value, options, onChange, hint, disabled }: { label: string; value: T; options: readonly { value: T; label: string; disabled?: boolean }[]; onChange: (value: T) => void; hint?: ReactNode; disabled?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      {(id, describedBy) => (
        <select
          id={id}
          className={cn(inputClass, "cursor-pointer pr-8")}
          value={String(value)}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => {
            const picked = options.find((option) => String(option.value) === event.target.value);
            if (picked) onChange(picked.value);
          }}
        >
          {options.map((option) => <option key={String(option.value)} value={String(option.value)} disabled={option.disabled}>{option.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export function SwitchField({ label, hint, checked, onChange, disabled }: { label: string; hint?: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="grid gap-0.5">
        <label id={`${id}-label`} htmlFor={id} className="cursor-pointer text-[13px] font-medium text-foreground/85">{label}</label>
        {hint && <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <Toggle id={id} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined} />
    </div>
  );
}

/** A color well plus its hex code, kept in sync. */
export function ColorField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (hex: string) => void; disabled?: boolean }) {
  return (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2">
          <input type="color" aria-label={`${label} picker`} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-10 w-12 shrink-0 cursor-pointer rounded-xl border-2 border-border bg-background p-1" />
          {/* Uncontrolled while typing; commits a valid hex on blur or Enter. */}
          <input
            key={value}
            id={id}
            className={cn(inputClass, "font-mono uppercase")}
            defaultValue={value}
            disabled={disabled}
            maxLength={7}
            spellCheck={false}
            onBlur={(event) => { const next = event.target.value.trim(); if (/^#[0-9a-f]{6}$/i.test(next)) onChange(next.toLowerCase()); else event.target.value = value; }}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          />
        </div>
      )}
    </Field>
  );
}

export function FileBar({ name, detail, busy, onRemove }: { name: string; detail: ReactNode; busy?: boolean; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-pop-ink bg-pop-butter text-pop-ink">
        {busy ? <LoaderCircle className="h-[18px] w-[18px] animate-spin" aria-hidden /> : <FileImage className="h-[18px] w-[18px]" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={name}>{name}</p>
        <p className="text-xs text-muted-foreground tabular-nums">{detail}</p>
      </div>
      <button type="button" className={buttonClass("ghost", "sm")} onClick={onRemove} aria-label="Remove file and clear results">
        <X className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Remove</span>
      </button>
    </div>
  );
}

export function JobProgressBar({ progress, onCancel }: { progress: JobProgress; onCancel: () => void }) {
  return (
    <section aria-label="Progress" className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3.5 sm:px-5">
      <div className="mb-2 flex justify-between gap-4 text-[13px] tabular-nums">
        <span role="status">{progress.label || "Working"}</span>
        <span className="text-muted-foreground">{Math.round(progress.value * 100)}%</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full border-2 border-line bg-muted">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${Math.max(3, progress.value * 100)}%` }} />
      </div>
      <button type="button" className="mt-2 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={onCancel}>Cancel</button>
    </section>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-2xl border-2 border-[var(--danger)] bg-surface-elevated px-4 py-3 text-sm leading-relaxed text-danger">{children}</p>;
}

/** Keyboard shortcuts shared by the tools: Cmd/Ctrl+Enter runs, Esc cancels. */
export function useToolShortcuts(run: () => void, cancel: () => void, busy: boolean) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); run(); }
      else if (event.key === "Escape" && busy) { event.preventDefault(); cancel(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, cancel, busy]);
}

export function ShortcutHint({ action }: { action: string }) {
  return <p className="mt-2 text-center text-xs text-muted-foreground">⌘ / Ctrl + Enter to {action} · Esc to cancel</p>;
}
