import * as React from "react";
import { navigate, toHash } from "./router";

type Props = React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };
const Link = React.forwardRef<HTMLAnchorElement, Props>(function Link({ href, onClick, ...rest }, ref) {
  return (
    <a
      ref={ref}
      href={toHash(href)}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        navigate(href);
      }}
      {...rest}
    />
  );
});
export default Link;
