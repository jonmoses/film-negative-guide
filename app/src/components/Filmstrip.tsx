import type { Frame, Id, Roll } from "../api";
import BlobImage from "./BlobImage";

export interface FilmstripProps {
  roll: Roll;
  selectedId: Id | null;
  onSelect(id: Id): void;
  thumbFor(frame: Frame): Promise<Blob>;
  version: number;
  badgeFor?(frame: Frame): string | null;
}

export default function Filmstrip({ roll, selectedId, onSelect, thumbFor, version, badgeFor }: FilmstripProps) {
  return (
    <div className="filmstrip">
      {roll.frames.map((frame) => {
        const badge = badgeFor?.(frame) ?? null;
        return (
          <button
            key={frame.id}
            className="thumb"
            aria-label={frame.file_name}
            aria-pressed={frame.id === selectedId}
            onClick={() => onSelect(frame.id)}
          >
            <BlobImage load={() => thumbFor(frame)} deps={[roll.id, frame.id, version]} alt={frame.file_name} />
            {badge && <span className="badge">{badge}</span>}
          </button>
        );
      })}
    </div>
  );
}
