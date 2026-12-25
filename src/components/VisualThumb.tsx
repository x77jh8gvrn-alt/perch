import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { isVisualFile, loadVisual } from "../lib/draftVisual";

/** Preview of the image attached to a draft or post. Renders nothing when there is none. */
export function VisualThumb({ path, className = "" }: { path: string | null | undefined; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const file = isVisualFile(path) ? path : null;
  useEffect(() => {
    let live = true;
    setSrc(null);
    setMissing(false);
    if (file) loadVisual(file).then((s) => live && setSrc(s), () => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [file]);
  if (!file) return null;
  if (missing) return <span className={"vis-thumb vis-thumb-missing " + className}><ImageOff size={13} /> Image file missing</span>;
  return <span className={"vis-thumb " + className}>{src && <img src={src} alt="Attached visual" draggable={false} />}</span>;
}
