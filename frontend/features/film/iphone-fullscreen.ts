// Home Screen apps already have a window without Safari's address bar.
export function isIphoneTab() {
  return (
    /iPhone|iPod/.test(navigator.userAgent) &&
    !(navigator as Navigator & { standalone?: boolean }).standalone &&
    !window.matchMedia("(display-mode: standalone)").matches
  );
}

const key = "filmhub.iphone.inlineControls";
let temporaryPreference: boolean | undefined;

export function prefersInlineControls() {
  if (temporaryPreference !== undefined) return temporaryPreference;
  try {
    // Only an explicit native-player choice should replace Film Hub controls.
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

export function saveInlineControls(inline: boolean) {
  try {
    localStorage.setItem(key, String(inline));
    temporaryPreference = undefined;
  } catch {
    // Safari can restrict storage. Still honor the choice in this page.
    temporaryPreference = inline;
  }
}
