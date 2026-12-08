"""Regenerate the landing page's product images from the live demo pages.

Usage (from website/, with the site served, for example `npm run dev -- --port 4411`):
    uv run --with playwright --with pillow scripts/capture-showcase.py http://127.0.0.1:4411 [screen ...]

Name screens (for example `ranked5s comps`) to redo only those and their crops; the tray is then skipped.

Needs Python Playwright (with Chromium) and Pillow with AVIF support.
- Every screen renders the Fullsized App at 1440x900 (its real desktop layout) at DPR 2
  with the clock frozen so dates and "since" times never drift.
- Each screen must show its expected text, and none of its forbidden text, or the script exits 1.
- Crops come from scripts/showcase.json (CSS px boxes) and are saved at 2x. Output: public/showcase/.
"""
import io
import json
import sys
import time
from datetime import datetime
from pathlib import Path

from PIL import Image
from playwright.sync_api import Page, TimeoutError as PwTimeout, sync_playwright

ROOT = Path(__file__).resolve().parent
SPEC = json.loads((ROOT / "showcase.json").read_text(encoding="utf-8"))
OUT = ROOT.parent / "public" / "showcase"
BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:4411").rstrip("/")
CLOCK = datetime(2026, 11, 24, 21, 30)
APP = SPEC["app"]
ONLY = set(sys.argv[2:])


def open_app(page: Page, query: str) -> None:
    page.goto(f"{BASE}/demo/full?{query}", wait_until="networkidle")


def nav(page: Page, label: str) -> None:
    page.get_by_role("button", name=label, exact=True).first.click()


def to_match(page: Page) -> None:
    open_app(page, "active=kestrel")
    page.get_by_role("button", name="Open Aatrox match details").first.click()
    page.get_by_text("Scoreboard", exact=True).first.click()


def to_matchups(page: Page) -> None:
    open_app(page, "active=vesper")  # Ahri vs Zed mid has the shipped written guide
    nav(page, "Matchups")
    page.get_by_text("Ahri", exact=True).first.click()
    page.get_by_role("button", name="Zed, choose as opponent").first.click()
    page.get_by_text("Guide", exact=True).first.click()


def open_page(page: Page, name: str) -> None:
    open_app(page, "active=kestrel")
    nav(page, name)


def to_comps(page: Page) -> None:
    open_page(page, "Comps")
    roster = page.get_by_role("button", name="Roster 4")
    roster.click()
    inactive = page.locator(".cp-mem-toggle[aria-pressed=false]")
    for _ in range(inactive.count()):
        inactive.first.click()
    roster.click()


# name: (how to get there, text that must show, text that must not)
SCREENS = {
    "dashboard": (lambda p: open_app(p, "active=kestrel"), ["Champions & roles", "Recent games", "LP since start"], []),
    "draft": (lambda p: open_app(p, "draft-guide"), ["Most played", "Your matchup"], []),
    "ranked5s": (lambda p: open_app(p, "ranked5s"), ["Enemy roles", "Likely enemy picks", "1.1M", "128k", "58k", "540k"], []),
    "comps": (to_comps, ["5 of 5 playing", "Engage"], []),
    "accounts": (lambda p: open_page(p, "Accounts"), ["Pick an account to sign in", "Active session", "Vesper"], []),
    "match": (to_match, ["Victory", "Defeat"], []),
    "live": (lambda p: open_app(p, "live"), ["Live game", "Red team"], []),
    "matchups": (to_matchups, ["Three things to remember", "Who has the edge?"], ["No written guide yet", "Fixture content"]),
}


def check(page: Page, name: str, expect: list[str], forbid: list[str]) -> None:
    for text in expect:
        try:
            page.get_by_text(text, exact=False).first.wait_for(state="visible", timeout=20000)
        except PwTimeout:
            sys.exit(f"FAIL {name}: expected text not found: {text!r}")
    for text in forbid:
        if page.get_by_text(text, exact=False).count():
            sys.exit(f"FAIL {name}: forbidden text shown: {text!r}")


def save(img: Image.Image, stem: str) -> None:
    for ext, opts in (("avif", {"quality": 55}), ("webp", {"quality": 80, "method": 6})):
        path = OUT / f"{stem}.{ext}"
        img.save(path, ext.upper(), **opts)
        print(f"  {path.name}: {img.width}x{img.height}, {path.stat().st_size // 1024} KB")


def capture_page(browser, viewport, dpr):
    page = browser.new_page(viewport=viewport, device_scale_factor=dpr)
    page.clock.set_fixed_time(CLOCK)
    page.add_init_script("""for (const id of ['titlebar-client-dock', 'accounts-launch-target']) {
      localStorage.setItem('swapper.hint.' + id, '1');
    }""")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    return page, errors


def photograph(page: Page, name: str, errors: list[str]) -> Image.Image:
    page.mouse.move(0, page.viewport_size["height"] - 1)
    time.sleep(2.5)  # let art and icons settle after the content check passes
    if page.locator(".puffball-hint:visible").count():
        sys.exit(f"FAIL {name}: an onboarding hint covers the capture")
    broken = page.locator("img:visible").evaluate_all("""imgs => {
      const unloaded = imgs.filter(img => !img.naturalWidth);
      if (!unloaded.length) return [];
      return new Promise(resolve => {
        const observer = new IntersectionObserver(entries => {
          observer.disconnect();
          resolve(entries.filter(e => e.intersectionRatio > 0).map(e => e.target.src));
        });
        unloaded.forEach(img => observer.observe(img));
      });
    }""")
    if errors or broken:
        sys.exit(f"FAIL {name}: console errors {errors}; unloaded images {broken}")
    return Image.open(io.BytesIO(page.screenshot())).convert("RGB")


def capture(browser, name: str) -> Image.Image:
    run, expect, forbid = SCREENS[name]
    dpr = SPEC["screens"][name]["dpr"]
    page, errors = capture_page(browser, APP, dpr)
    run(page)
    check(page, name, expect, forbid)
    img = photograph(page, name, errors)
    page.close()
    print(f"{name}: {img.width}x{img.height} at DPR {dpr}, content check passed")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        shots = {name: capture(browser, name) for name in SCREENS if not ONLY or name in ONLY}
        if ONLY:
            browser.close()
            tray_img = None
        else:
            tray_img = capture_tray(browser)

    for name, img in shots.items():
        for w in SPEC["screens"][name]["widths"]:
            save(img.resize((w, round(img.height * w / img.width)), Image.LANCZOS), f"{name}-{w}")
    for crop_id, crop in SPEC["crops"].items():
        if crop["screen"] not in shots:
            continue
        img = shots[crop["screen"]]
        k = img.width / APP["width"]
        x, y, w, h = crop["box"]
        cut = img.crop((round(x * k), round(y * k), round((x + w) * k), round((y + h) * k)))
        save(cut.resize((round(w * 2), round(h * 2)), Image.LANCZOS), crop_id)  # crops ship at 2x
    if tray_img:
        save(tray_img, "tray")


def capture_tray(browser) -> Image.Image:
    tray = SPEC["tray"]
    page, errors = capture_page(browser, {"width": tray["width"], "height": tray["height"]}, tray["dpr"])
    page.goto(f"{BASE}/demo/tray?active=kestrel", wait_until="networkidle")
    check(page, "tray", ["Accounts", "Kestrel", "Vesper"], [])
    tray_img = photograph(page, "tray", errors)
    browser.close()
    return tray_img


if __name__ == "__main__":
    main()
