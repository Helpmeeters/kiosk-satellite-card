/**
 * Opaque menu surface, the same tokens as Area Card's pin menu
 * (`.area-card-pin-menu`). Translucent themes often set
 * `--card-background-color` and `--ha-card-background` to `rgba(...)`, so
 * `popupSurfaceCss` layers the card token over `--primary-background-color`
 * to keep popups opaque while preserving the theme's tint.
 */
export const POPUP_SURFACE =
  "var(--primary-background-color, var(--card-background-color, var(--ha-card-background, #1c1c1c)))";

const POPUP_TINT =
  "var(--card-background-color, var(--ha-card-background, var(--primary-background-color, #1c1c1c)))";

export const popupSurfaceCss = `
  border: 1px solid var(--divider-color, rgba(0, 0, 0, 0.12));
  border-radius: 12px;
  background-color: ${POPUP_SURFACE};
  background-image: linear-gradient(${POPUP_TINT}, ${POPUP_TINT});
  color: var(--primary-text-color);
  box-shadow: var(--ha-card-box-shadow, 0 4px 16px rgba(0, 0, 0, 0.28));
`;
