"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { BunnyBurrow } from "@/components/brand/BunnyBurrow";
import { buttonClass } from "./buttons";

interface DropZoneProps {
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  /** Files from the picker, or from a drop when `onDropTransfer` is not set. */
  onFiles: (files: File[]) => void;
  /** Handle a drop yourself, for example to read dropped folders. */
  onDropTransfer?: (transfer: DataTransfer) => void | Promise<void>;
  title: string;
  hint?: ReactNode;
  icon?: ReactNode;
  buttonLabel?: string;
  /** Extra actions beside the main button, such as "Choose folder". */
  actions?: ReactNode;
  /** Shown under the actions, such as a "Try a sample" link. */
  footer?: ReactNode;
  /** Slim bar once files are added, so the results move up. */
  compact?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
}

/**
 * The first zone of every file tool: drop, choose or paste files. The bunny
 * waits in its burrow and pops out while a file is dragged over.
 */
export function DropZone({ accept, multiple = true, disabled, onFiles, onDropTransfer, title, hint, icon, buttonLabel = "Choose files", actions, footer, compact, inputRef, className }: DropZoneProps) {
  const ownInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownInput;
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

  return (
    <section
      aria-label={title}
      data-dragging={dragging || undefined}
      onDragEnter={(event) => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); depth.current++; setDragging(true); }}
      onDragOver={(event) => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = disabled ? "none" : "copy"; }}
      onDragLeave={(event) => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); if (--depth.current <= 0) { depth.current = 0; setDragging(false); } }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        // Stop here so a surrounding drop target does not add the same files again.
        event.preventDefault();
        event.stopPropagation();
        depth.current = 0;
        setDragging(false);
        if (disabled) return;
        if (onDropTransfer) void onDropTransfer(event.dataTransfer);
        else if (event.dataTransfer.files.length) onFiles(Array.from(event.dataTransfer.files));
      }}
      className={cn(
        "relative rounded-3xl border-2 border-dashed border-border-strong bg-surface transition-colors",
        "data-[dragging]:border-solid data-[dragging]:border-line data-[dragging]:bg-tone-butter",
        compact ? "flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5" : "flex flex-col items-center px-6 pb-12 pt-8 text-center sm:pb-14 sm:pt-10",
        className,
      )}
    >
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => { if (event.target.files?.length) onFiles(Array.from(event.target.files)); event.target.value = ""; }}
      />
      {compact ? (
        <>
          <Upload className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          {/* A minimum width makes the buttons wrap below on phones rather than squeezing the hint to a word per line. */}
          <p className="min-w-[11rem] flex-1 text-sm text-muted-foreground">{dragging ? "Drop to add" : hint ?? "Drop more files here"}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass("secondary", "sm")} disabled={disabled} onClick={() => input.current?.click()}>{multiple ? "Add files" : "Replace file"}</button>
            {actions}
          </div>
        </>
      ) : (
        <>
          <div className="relative">
            <BunnyBurrow width={150} rise={dragging ? 1.08 : 0.84} mood={dragging ? "happy" : "idle"} />
            {/* The tool's own icon, as a sticker beside the burrow. */}
            <span aria-hidden className="absolute -right-9 top-1 flex h-10 w-10 rotate-12 items-center justify-center rounded-xl border-2 border-pop-ink bg-pop-butter text-pop-ink shadow-pop [&_svg]:h-5 [&_svg]:w-5">
              {icon ?? <Upload aria-hidden />}
            </span>
          </div>
          <h2 className="display mt-5 text-[22px]">{dragging ? "Drop it in the burrow!" : title}</h2>
          {hint && <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{hint}</p>}
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <button type="button" className={buttonClass("primary", "lg")} disabled={disabled} onClick={() => input.current?.click()}>
              <Upload className="h-4 w-4" aria-hidden />
              {buttonLabel}
            </button>
            {actions}
          </div>
          {footer && <div className="mt-4 text-sm">{footer}</div>}
        </>
      )}
    </section>
  );
}
