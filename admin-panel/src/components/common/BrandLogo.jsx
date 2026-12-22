import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * The PARA BANDHU SEVA logo, optionally with the wordmark.
 * @param {{ showText?: boolean, size?: number, className?: string, subtitle?: string }} props
 */
export function BrandLogo({ showText = true, size = 40, className, subtitle = "Admin Panel" }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Image
        src="/logo-256.png"
        alt="Para Bandhu Seva logo"
        width={size}
        height={size}
        priority
        className="shrink-0 rounded-full bg-white"
      />
      {showText && (
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[15px] font-bold tracking-tight text-brand-green">
            Para Bandhu <span className="text-brand-orange">Seva</span>
          </p>
          {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      )}
    </div>
  );
}
