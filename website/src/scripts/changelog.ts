// Release parsing shared by the build (index.astro frontmatter) and the browser refresh.
// Everything in a GitHub answer is untrusted: text stays text, links must point into this repository.
const REPO_URL = "https://github.com/Phamezan/Swapper/";
const SHOWN = 3;
// A few more than shown, so skipped drafts and prereleases still leave three.
export const RELEASES_API = "https://api.github.com/repos/Phamezan/Swapper/releases?per_page=8";
export const RELEASES_PAGE = `${REPO_URL}releases`;

export type Release = { tag: string; date: string; url: string; download: string | null; notes: string[] };
type ShownRelease = Pick<Release, "tag" | "date" | "notes">;

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// Compared after URL normalization, so "..", user@host and odd casing can't slip past the prefix.
const repoUrl = (value: unknown) => {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { href } = new URL(value);
  return href.startsWith(REPO_URL) ? href : null;
};

// Release notes are markdown; the page shows plain text with no em or en dashes.
const plain = (line: string) =>
  line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+[–—]\s+/g, ", ")
    .replace(/[–—]/g, "-")
    .trim();

const toNotes = (body: unknown) =>
  (typeof body === "string" ? body : "")
    .split(/\r?\n/)
    .filter((l) => /^\s*[-*]\s+/.test(l))
    .slice(0, 3)
    .map((l) => plain(l.replace(/^\s*[-*]\s+/, "")));

const toRelease = (r: any): Release | null => {
  if (!r || r.draft || r.prerelease) return null;
  const { tag_name: tag, published_at: date } = r;
  const url = repoUrl(r.html_url);
  if (typeof tag !== "string" || !tag || typeof date !== "string" || !Number.isFinite(Date.parse(date)) || !url) return null;
  const assets: any[] = Array.isArray(r.assets) ? r.assets : [];
  const installer = assets.find((a) => typeof a?.name === "string" && a.name.endsWith("_x64-setup.exe"));
  return { tag, date, url, download: repoUrl(installer?.browser_download_url), notes: toNotes(r.body) };
};

/** The three newest published releases in a GitHub answer; empty when the answer is malformed. */
export const parseReleases = (answer: unknown): Release[] =>
  (Array.isArray(answer) ? answer : []).map(toRelease).filter((r) => r !== null).slice(0, SHOWN);

/** The releases to show instead of the baked ones, or null when the page should stay as it is. */
export function releasesToShow(baked: ShownRelease[], fetched: Release[]): Release[] | null {
  if (!fetched.length || fetched.length < baked.length) return null;
  if (baked.length && Date.parse(fetched[0].date) < Date.parse(baked[0].date)) return null;
  const key = (list: ShownRelease[]) => JSON.stringify(list.map((r) => [r.tag, r.notes]));
  return key(fetched) === key(baked) ? null : fetched;
}

export const readBaked = (list: Element): ShownRelease[] =>
  [...list.children].map((item) => ({
    tag: item.querySelector("h3 a")!.textContent,
    date: item.querySelector("time")!.dateTime,
    notes: [...item.querySelectorAll("ul > li")].map((li) => li.textContent),
  }));

/** Same markup as the baked list in index.astro. */
export function renderReleases(list: Element, releases: Release[]) {
  const doc = list.ownerDocument;
  const items = releases.map((r) => {
    const item = doc.createElement("li");
    item.className = "cl-item reveal is-in"; // the reveal observer never sees these, so they start shown
    const time = doc.createElement("time");
    time.dateTime = r.date;
    time.textContent = fmtDate(r.date);
    const heading = doc.createElement("h3");
    const link = doc.createElement("a");
    link.href = r.url;
    link.textContent = r.tag;
    heading.append(link);
    const notes = doc.createElement("ul");
    for (const note of r.notes) {
      const li = doc.createElement("li");
      li.textContent = note;
      notes.append(li);
    }
    item.append(time, heading, notes);
    return item;
  });
  list.replaceChildren(...items);
}
