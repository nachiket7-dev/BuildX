import { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { timed } from '../lib/motion';

interface PageTransitionProps {
  children: ReactNode;
  viewKey: string;
}

export function PageTransition({ children, viewKey }: PageTransitionProps) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={viewKey}
      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={timed(reduceMotion)}
      className="page-view will-change-transform"
      style={{ transformOrigin: 'center top' }}
    >
      {children}
    </motion.div>
  );
}
