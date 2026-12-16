import type { ComponentPropsWithoutRef } from "react";
import { href } from "./history";

type LinkProps = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  /** An in-app path, such as one built with `paths`. */
  to: string;
  /** Marks the link as the page the reader is on. */
  current?: boolean;
};

/** An ordinary anchor to an in-app path. The router takes the click. */
export function Link({ to, current = false, ...rest }: LinkProps) {
  return <a href={href(to)} aria-current={current ? "page" : undefined} {...rest} />;
}
