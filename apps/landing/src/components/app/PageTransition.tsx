"use client";

import type { ReactNode } from "react";

interface Props {
  viewKey: string;
  children: ReactNode;
}

export default function PageTransition({ viewKey, children }: Props) {
  return (
    <div key={viewKey} className="workspace-enter flex h-full min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}
