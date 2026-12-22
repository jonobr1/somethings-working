import type { ReactNode } from 'react';

export function NoWrap({ children }: { children: ReactNode }) {
  return <span className="no-wrap">{children}</span>;
}
