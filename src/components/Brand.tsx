/**
 * Notegami brand assets from the brand pack (public/brand). They are loaded as images,
 * so the gradient and clip ids inside each SVG never collide with anything on the page.
 */
const base = import.meta.env.BASE_URL;

/** The horizontal lockup: icon tile, "Notegami" and the tagline. Picks the dark or light artwork. */
export function BrandLockup({ height = 44, className = "" }: { height?: number; className?: string }) {
  const w = Math.round((height * 403) / 128);
  return (
    <span className={"brand-lockup " + className} role="img" aria-label="Notegami, X Creator Command Center" style={{ width: w, height }}>
      <img className="brand-lockup-dark" src={base + "brand/notegami-lockup-dark.svg"} alt="" width={w} height={height} draggable={false} />
      <img className="brand-lockup-light" src={base + "brand/notegami-lockup-light.svg"} alt="" width={w} height={height} draggable={false} />
    </span>
  );
}

/** The app icon tile on its own. */
export function BrandIcon({ size = 40, className = "" }: { size?: number; className?: string }) {
  return (
    <span className={"brand-icon " + className} aria-hidden style={{ width: size, height: size }}>
      <img className="brand-lockup-dark" src={base + "brand/notegami-app-icon.svg"} alt="" width={size} height={size} draggable={false} />
      <img className="brand-lockup-light" src={base + "brand/notegami-app-icon-light.svg"} alt="" width={size} height={size} draggable={false} />
    </span>
  );
}

/** Sidebar lockup: the original icon and wordmark, without the tagline or outer padding. */
export function BrandSidebar() {
  return (
    <span className="brand-lockup brand-sidebar" role="img" aria-label="Notegami">
      <img className="brand-lockup-dark" src={base + "brand/notegami-sidebar-dark.svg"} alt="" width={185} height={48} draggable={false} />
      <img className="brand-lockup-light" src={base + "brand/notegami-sidebar-light.svg"} alt="" width={185} height={48} draggable={false} />
    </span>
  );
}
