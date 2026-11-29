import assert from "node:assert/strict";
import test from "node:test";
import { fmtDate, parseReleases, readBaked, releasesToShow, renderReleases } from "../src/scripts/changelog.ts";

const REPO = "https://github.com/Phamezan/Swapper";
const gh = (n, extra = {}) => ({
  tag_name: `v1.0.${n}`,
  published_at: `2026-11-${n}T23:30:00Z`,
  html_url: `${REPO}/releases/tag/v1.0.${n}`,
  draft: false,
  prerelease: false,
  body: `- note ${n}`,
  assets: [{ name: `Swapper_1.0.${n}_x64-setup.exe`, browser_download_url: `${REPO}/releases/download/v1.0.${n}/Swapper_1.0.${n}_x64-setup.exe` }],
  ...extra,
});
const notesOf = (body) => parseReleases([gh(22, { body })])[0].notes;

test("markdown bullets become plain text", () => {
  assert.deepEqual(notesOf("Intro\r\n\r\n- **Bold** and `code`\r\n* a [link](https://x.y) __here__\r\n"), ["Bold and code", "a link here"]);
});

test("em and en dashes are replaced", () => {
  assert.deepEqual(notesOf("- one — two – three\n- 1–2"), ["one, two, three", "1-2"]);
});

test("at most three bullets and three releases", () => {
  assert.deepEqual(notesOf("- a\n- b\n- c\n- d"), ["a", "b", "c"]);
  assert.equal(parseReleases([gh(25), gh(24), gh(23), gh(22)]).length, 3);
});

test("drafts and prereleases are skipped and later releases fill up", () => {
  const list = parseReleases([gh(26, { draft: true }), gh(25, { prerelease: true }), gh(24), gh(23), gh(22)]);
  assert.deepEqual(list.map((r) => r.tag), ["v1.0.24", "v1.0.23", "v1.0.22"]);
});

test("missing body or assets still give a release", () => {
  for (const body of [undefined, null, 7]) assert.deepEqual(notesOf(body), []);
  for (const assets of [undefined, null, "x", [], [null, {}, { name: 1 }], [{ name: "a_x64-setup.exe" }]]) {
    assert.equal(parseReleases([gh(22, { assets })])[0].download, null);
  }
});

const BAD_URLS = [
  "javascript:alert(1)",
  "data:text/html,x",
  "http://github.com/Phamezan/Swapper/x",
  "https://evil.com/Phamezan/Swapper/x",
  "https://github.com.evil.com/Phamezan/Swapper/x",
  "https://github.com@evil.com/Phamezan/Swapper/x",
  "https://user@github.com/Phamezan/Swapper/x",
  "https://github.com/Phamezan/Swapper-evil/x",
  "https://github.com/Phamezan/Swapper/../../evil/x",
  "https://github.com/Phamezan/Swapper/%2e%2e/%2E%2e/evil/x",
  "https://github.com/Phamezan/Swapper/..\\..\\evil",
  "/Phamezan/Swapper/x",
  "",
  null,
  7,
];
for (const url of BAD_URLS) {
  test(`URL rejected: ${url}`, () => {
    assert.deepEqual(parseReleases([gh(22, { html_url: url })]), []);
    const assets = [{ name: "Swapper_1.0.22_x64-setup.exe", browser_download_url: url }];
    assert.equal(parseReleases([gh(22, { assets })])[0].download, null);
  });
}

test("repository URLs are kept", () => {
  const [r] = parseReleases([gh(22)]);
  assert.equal(r.url, `${REPO}/releases/tag/v1.0.22`);
  assert.equal(r.download, `${REPO}/releases/download/v1.0.22/Swapper_1.0.22_x64-setup.exe`);
});

test("malformed answers give no releases", () => {
  for (const answer of [null, undefined, "x", 1, {}, { message: "rate limited" }, [], [null, 1, "x", {}]]) {
    assert.deepEqual(parseReleases(answer), []);
  }
  for (const bad of [{ tag_name: undefined }, { tag_name: "" }, { tag_name: 1 }, { published_at: undefined }, { published_at: "soon" }]) {
    assert.deepEqual(parseReleases([gh(22, bad)]), []);
  }
});

const baked = parseReleases([gh(22), gh(21), gh(20)]);

test("an identical answer changes nothing", () => {
  assert.equal(releasesToShow(baked, parseReleases([gh(22), gh(21), gh(20)])), null);
});

test("an older, short or empty answer changes nothing", () => {
  assert.equal(releasesToShow(baked, parseReleases([gh(21), gh(20), gh(19)])), null);
  assert.equal(releasesToShow(baked, parseReleases([gh(23)])), null);
  assert.equal(releasesToShow(baked, []), null);
});

test("newer releases and edited notes are shown", () => {
  const newer = parseReleases([gh(23), gh(22), gh(21)]);
  assert.equal(releasesToShow(baked, newer), newer);
  const edited = parseReleases([gh(22, { body: "- fixed typo" }), gh(21), gh(20)]);
  assert.equal(releasesToShow(baked, edited), edited);
});

test("dates are shown in UTC", () => {
  assert.equal(fmtDate("2026-11-28T23:30:00Z"), "Nov 28, 2026");
  assert.equal(fmtDate("2026-11-28T00:30:00Z"), "Nov 28, 2026");
});

// Just enough DOM: no innerHTML parsing, so text can only arrive through textContent.
class FakeElement {
  children = [];
  constructor(tag) {
    this.tag = tag;
    this.ownerDocument = { createElement: (t) => new FakeElement(t) };
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = nodes;
  }
  querySelectorAll(selector) {
    const last = selector.split(/ > | /).at(-1);
    return this.children.flatMap((c) => [...(c.tag === last ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0];
  }
}

test("rendered items are visible, carry hostile notes as text and read back unchanged", () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const releases = parseReleases([gh(23, { body: `- ${hostile}` }), gh(22), gh(21)]);
  const list = new FakeElement("ol");
  list.append(new FakeElement("li"));
  renderReleases(list, releases);

  assert.equal(list.children.length, 3);
  const [item] = list.children;
  assert.equal(item.className, "cl-item reveal is-in");
  assert.deepEqual(item.children.map((c) => c.tag), ["time", "h3", "ul"]);
  assert.equal(item.querySelector("time").textContent, "Nov 23, 2026");
  assert.equal(item.querySelector("h3 a").href, `${REPO}/releases/tag/v1.0.23`);
  const note = item.querySelector("ul > li");
  assert.equal(note.textContent, hostile);
  assert.deepEqual(note.children, []);
  assert.equal(note.innerHTML, undefined);
  assert.equal(releasesToShow(readBaked(list), releases), null);
});
