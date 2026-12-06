export function observeMotion(doc: Document, preference: MediaQueryList, update: (paused: boolean) => void) {
  const sync = () => update(doc.hidden || preference.matches);
  doc.addEventListener("visibilitychange", sync);
  preference.addEventListener("change", sync);
  sync();
  return () => {
    doc.removeEventListener("visibilitychange", sync);
    preference.removeEventListener("change", sync);
  };
}
