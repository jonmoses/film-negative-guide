import { useEffect, useRef, useState } from "react";

export interface BlobImageProps {
  load: () => Promise<Blob>;
  deps: unknown[];
  alt: string;
}

export default function BlobImage({ load, deps, alt }: BlobImageProps) {
  const [url, setUrl] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    load()
      .then((blob) => {
        if (mine !== seq.current) return;
        const next = URL.createObjectURL(blob);
        if (current.current) URL.revokeObjectURL(current.current);
        current.current = next;
        setUrl(next);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(
    () => () => {
      seq.current++;
      if (current.current) URL.revokeObjectURL(current.current);
      current.current = null;
    },
    [],
  );

  return url ? <img src={url} alt={alt} draggable={false} /> : <div className="blob-placeholder" aria-label={alt} />;
}
