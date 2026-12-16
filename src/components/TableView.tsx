import { cornerName, isCornerSlug, type CornerSlug } from "../routes/corners";
import { href } from "../routes/history";
import { paths } from "../routes/match";

const cube =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#C7CAD1" stroke-width="1.6"><path d="M12 2 22 7v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10"/></svg>',
  );

// Google Search package and web fallback: https://developers.google.com/ar/develop/scene-viewer
// Models come through /api/models (convex/models.ts), which sends the model content types
// the static site cannot.
function sceneViewer(corner: CornerSlug) {
  const file = `https://${location.host}/api/models/${corner}-ar.glb`;
  const fallback = new URL(href(paths.corner(corner)), location.origin);
  return (
    `intent://arvr.google.com/scene-viewer/1.2?file=${encodeURIComponent(file)}` +
    `&mode=ar_preferred&title=${encodeURIComponent(cornerName(corner))}` +
    "#Intent;scheme=https;package=com.google.android.googlequicksearchbox;" +
    `action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(fallback.href)};end;`
  );
}

function supportsQuickLook() {
  try {
    return document.createElement("a").relList.supports("ar");
  } catch {
    // Some browsers expose supports() but throw for anchor tokens.
    return false;
  }
}

export function TableView({ corner }: { corner: string }) {
  if (!isCornerSlug(corner)) return null;
  const quickLook = supportsQuickLook();
  const { userAgentData } = navigator as Navigator & { userAgentData?: { platform: string } };
  if (
    !quickLook &&
    userAgentData?.platform !== "Android" &&
    !/Android/i.test(navigator.userAgent)
  ) {
    return null;
  }

  // Quick Look needs a single image child. Display the accessible label with CSS.
  return (
    <a
      rel={quickLook ? "ar" : undefined}
      href={quickLook ? `/api/models/${corner}.usdz` : sceneViewer(corner)}
      aria-label="See it on your table"
      className="inline-flex min-h-11 w-fit items-center gap-3 border border-line bg-panel px-5 font-display text-button text-ink-body uppercase after:content-[attr(aria-label)] hover:border-accent"
    >
      <img src={cube} width="21" height="21" alt="" />
    </a>
  );
}
