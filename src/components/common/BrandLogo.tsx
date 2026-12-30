import netdockIcon from "../../assets/netdock-icon.png";

export interface BrandLogoProps {
  /** Tamaño en píxeles del isotipo (pensado para 20px–64px). */
  size?: number;
  /** Texto alternativo accesible. */
  alt?: string;
  /** Clases adicionales para posicionamiento o ajustes visuales. */
  className?: string;
}

/**
 * Isotipo oficial de NetDock.
 * Reutilizable en la Titlebar, vistas de marca y configuración.
 */
export function BrandLogo({ size = 28, alt = "NetDock", className = "" }: BrandLogoProps) {
  return (
    <img
      src={netdockIcon}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      className={`inline-block shrink-0 select-none object-contain ${className}`.trim()}
      style={{ width: size, height: size }}
    />
  );
}

export default BrandLogo;
