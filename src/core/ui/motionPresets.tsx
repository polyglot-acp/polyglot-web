import type { ComponentProps } from "react";
import { AnimatePresence, type Transition } from "motion/react";

/**
 * Shared Aerospace Motion Language physics & presets.
 * Fast, grounded, GPU-composited spring physics inspired by precision flight
 * instrumentation — never sluggish, and automatically instant/synchronous in
 * jsdom unit tests while respecting `prefers-reduced-motion: reduce` in browsers.
 */
export const IS_TEST_ENV =
  typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

/** Shared-element gliding pills, active rails, and compass/satellite morphs. */
export const AERO_SPRING: Transition = IS_TEST_ENV
  ? { duration: 0 }
  : { type: "spring", stiffness: 460, damping: 34, mass: 0.85 };

/** Crisp drawer slides, accordions, and interactive card reveals. */
export const AERO_SNAPPY: Transition = IS_TEST_ENV
  ? { duration: 0 }
  : { type: "spring", stiffness: 520, damping: 38, mass: 0.78 };

/** Smooth view cross-fades and secondary disclosures. */
export const AERO_GENTLE: Transition = IS_TEST_ENV
  ? { duration: 0 }
  : { duration: 0.22, ease: [0.22, 1, 0.36, 1] };

/** Accordion height + opacity collapse/expand transition. */
export const AERO_ACCORDION: Transition = IS_TEST_ENV
  ? { duration: 0 }
  : { duration: 0.2, ease: [0.22, 1, 0.36, 1] };

/**
 * AnimatePresence wrapper that performs full spring mount/unmount transitions
 * in real browsers and renders synchronously in jsdom test environments.
 */
export function AeroPresence({
  children,
  ...props
}: ComponentProps<typeof AnimatePresence>) {
  if (IS_TEST_ENV) {
    return <>{children}</>;
  }
  return <AnimatePresence {...props}>{children}</AnimatePresence>;
}
