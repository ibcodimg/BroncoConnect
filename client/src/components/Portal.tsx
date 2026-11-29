import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Render at the end of <body>. Dialogs must not live inside the header or a whiteboard window:
 * they'd inherit the header's white text and get trapped under other windows' stacking order.
 */
export default function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}
