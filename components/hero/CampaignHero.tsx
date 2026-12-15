import type { CSSProperties } from "react";
import { initialHero, type HeroContent } from "@/lib/hero";
import "./hero.css";

type Device = "desktop" | "mobile";
export function CampaignHero({ content = initialHero, preview, editorial }: {
  content?: HeroContent;
  editorial?: boolean;
  preview?: Device;
}) {
  if (!content.enabled) return null;
  const mobile = content.mobileImageEnabled ? content.mobileImage : null;
  const media = preview ? (preview === "mobile" ? "all" : "not all") : "(max-width: 680px)";
  const compactOriginal = content.image.url === initialHero.image.url;
  const Title = preview ? "p" : editorial ? "h2" : "h1";
  const style = {
    "--hero-x": content.x + "%", "--hero-y": content.y + "%",
    "--hero-color": content.color,
    "--hero-size": content.desktopSize / 14.4 + "cqw",
    "--hero-small-size": content.mobileSize / 3.9 + "cqw",
    "--hero-ratio": content.image.width + "/" + content.image.height,
    "--hero-small-ratio": mobile ? mobile.width + "/" + mobile.height : undefined,
  } as CSSProperties;
  return (
    <section className="campaign-hero" aria-label="Portada de Pablo & Luca" style={style}
      data-preview={preview} data-font={content.font}>
      <div className="campaign-stage">
        {content.imageEnabled && <picture>
          {mobile ? <source media={media} srcSet={mobile.url} width={mobile.width} height={mobile.height} />
            : compactOriginal && <source media={media} srcSet="/media/hero-artesanal-780.webp 780w, /media/hero-artesanal.webp 1774w" sizes="100vw" />}
          <img src={content.image.url} alt="Portada de Pablo & Luca" width={content.image.width}
            height={content.image.height} loading={editorial?"lazy":"eager"} fetchPriority={preview || editorial ? "auto" : "high"} />
        </picture>}
        <div className="campaign-copy">
          {content.titleEnabled && content.title && <Title className="campaign-title">{content.title}</Title>}
          {content.underline && <span className="campaign-tricolore" aria-hidden="true"><i/><i/><i/></span>}
          {content.subtitleEnabled && content.subtitle && <p className="campaign-subtitle">{content.subtitle}</p>}
          {content.ctaEnabled && content.ctaText && content.ctaHref &&
            (preview ? <span className="campaign-link">{content.ctaText}</span>
              : <a className="campaign-link" href={content.ctaHref}>{content.ctaText}</a>)}
        </div>
      </div>
    </section>
  );
}
