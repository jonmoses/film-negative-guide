import { useEffect, useState } from "react";
import { api } from "../api";
import type { Id } from "../api";

export interface ThumbProps {
  rollId: Id;
  frameId: Id;
  kind: "positive" | "scan";
  version?: number | string;
}

/** A frame's thumbnail; a `--well` box until it loads. Reloads when `version` changes. */
export function Thumb({ rollId, frameId, kind, version }: ThumbProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    api
      .getThumbnail(rollId, frameId, kind)
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [rollId, frameId, kind, version]);

  return url ? <img className="thm" src={url} alt="" draggable={false} /> : <div className="thm well" aria-hidden="true" />;
}
