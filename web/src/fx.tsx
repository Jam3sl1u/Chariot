// Motion helpers, built on the `motion` package (formerly Framer Motion).
import { animate, motion, useInView, useMotionValue, useTransform, type Variants } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';

/** One spring for the whole app, so every move feels like the same physical thing. */
export const spring = { type: 'spring', stiffness: 520, damping: 38, mass: 0.9 } as const;
export const soft = { type: 'spring', stiffness: 260, damping: 30 } as const;

/** Page enter: content rises in, children cascade. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={className} initial="hidden" animate="show" exit="gone" variants={{
      hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { ...soft, staggerChildren: 0.05 } }, gone: { opacity: 0, y: -8, transition: { duration: 0.12 } },
    }}>{children}</motion.div>
  );
}
export const rise: Variants = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: soft } };

/** A number that counts to its new value instead of jumping. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const count = useMotionValue(0);
  const text = useTransform(count, latest => String(Math.round(latest)));
  const ref = useRef<HTMLElement>(null);
  const seen = useInView(ref, { once: true });
  useEffect(() => { if (!seen) return; const controls = animate(count, value, { duration: 0.9, ease: [0.16, 1, 0.3, 1] }); return () => controls.stop(); }, [value, seen, count]);
  return <motion.b ref={ref} className={className}>{text}</motion.b>;
}

/** A seat square that pops when it fills. */
export function Seat({ state, index }: { state: '' | 'full' | 'over'; index: number }) {
  return (
    <motion.i className={state} initial={false}
      animate={state ? { scale: [1, 1.45, 1], rotate: [0, -12, 0] } : { scale: 1, rotate: 0 }}
      transition={{ duration: 0.38, delay: index * 0.04 }} />
  );
}
