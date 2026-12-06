"use client";

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

export default function Toggle({
  checked,
  onChange,
  className,
  disabled = false,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
}: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn(
        "relative inline-flex h-[28px] w-[48px] shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        checked ? "border-pop-ink bg-primary" : "border-border-strong bg-muted",
        disabled && "cursor-not-allowed opacity-50",
        className
      )}
    >
      <motion.span
        layout
        transition={{
          type: "spring",
          stiffness: 600,
          damping: 28,
          mass: 0.7,
        }}
        className={cn(
          "pointer-events-none absolute top-[1px] flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 bg-pop-cream",
          checked ? "border-pop-ink" : "border-border-strong"
        )}
        style={{
          left: checked ? 21 : 1,
        }}
      />
    </button>
  );
}
