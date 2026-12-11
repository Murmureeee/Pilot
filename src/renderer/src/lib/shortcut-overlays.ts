// @env browser
const POPUP_SELECTOR = ':is([role="dialog"], [role="alertdialog"], [role="menu"])';

export function popupOwnsShortcut(event: KeyboardEvent): boolean {
  // A popup can close before the keydown bubbles to the application listener.
  if (
    event.composedPath().some((node) => node instanceof Element && node.matches(POPUP_SELECTOR))
  ) {
    return true;
  }
  // The hidden chat and review panes can keep their popup elements mounted.
  return Array.from(document.querySelectorAll(POPUP_SELECTOR + '[data-state="open"]')).some(
    (popup) =>
      !popup.closest("[inert]") &&
      popup.getClientRects().length > 0 &&
      getComputedStyle(popup).visibility === "visible",
  );
}
