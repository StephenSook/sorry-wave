import type { ReactNode } from "react";

/** The inset column every page sits in. */
export function Page({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`mx-auto flex w-full max-w-[90rem] flex-col gap-8 px-inset pt-10 pb-inset md:pt-inset ${className}`}
    >
      {children}
    </div>
  );
}
