import type { ImgHTMLAttributes, ReactNode } from "react";
import { useRetryableSource } from "../../lib/retryReact";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src?: string | null;
  fallback?: ReactNode;
};

/** An image that reloads after the shared online/backoff retry. */
export function RetryImg({ src, fallback = null, ...props }: Props) {
  const img = useRetryableSource([src]);
  return img.src
    ? <img key={img.key} src={img.src} onError={img.onError} onLoad={img.onLoad} {...props} />
    : <>{fallback}</>;
}
