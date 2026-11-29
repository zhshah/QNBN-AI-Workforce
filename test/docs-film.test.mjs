// The Documentation's film (src/components/docs/film.js): the complete walkthrough, recorded live. Each chapter links to
// documentation sections that exist (the "Read" link and "Watch in the film" both use them), starts after the one before,
// has its thumbnail, and the transcript belongs to this film and names the Telecommunications edition's organisation as
// the narration does (QNBN), never by the Al Thuraya name it had for a while.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const { FILM, chapterAt, sectionAt } = await import("../src/components/docs/film.js");
const { SECTIONS } = await import("../src/components/docs/content.js");

test("docs film: every chapter reads a section of the documentation and starts after the one before", () => {
  const ids = new Set(SECTIONS.map((s) => s.id));
  for (const c of FILM.chapters) {
    assert.ok(ids.has(c.doc), `${c.n} ${c.title}: section ${c.doc}`);
    for (const id of c.also) assert.ok(ids.has(id), `${c.n} ${c.title}: section ${id}`);
    assert.equal(c.learn.length, 3, `${c.n}: three things it shows`);
  }
  const times = FILM.chapters.map((c) => c.t);
  assert.equal(times[0], 0);
  assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]), "chapters in order");
  assert.ok(times.at(-1) < FILM.duration);
  assert.equal(chapterAt(times[17] + 1).title, FILM.chapters[17].title);
  assert.equal(sectionAt("page-crm"), FILM.chapters.find((c) => c.doc === "page-crm").t);
  assert.equal(sectionAt("no-such-section"), null);
});

test("docs film: its poster, thumbnails and transcript are in public/docs, and the transcript fits the film", () => {
  for (const file of [FILM.poster, FILM.transcript, ...FILM.chapters.map((c) => c.thumb)]) assert.ok(existsSync(path.join(ROOT, "public", file)), file);
  const transcript = JSON.parse(readFileSync(path.join(ROOT, "public", FILM.transcript), "utf8"));
  assert.ok(transcript.lines.length > 100);
  for (const [start, end, text] of transcript.lines) {
    assert.ok(start >= 0 && end >= start && end <= FILM.duration + 1, `${start}..${end}`);
    assert.ok(text.length > 0);
  }
  assert.doesNotMatch(JSON.stringify(transcript), /Al Thuraya Broadband|AlThurayaBroadband|althuraya-broadband/i);
  assert.match(transcript.title, /^QNBN AI Workforce/);
  assert.deepEqual(FILM.renditions.map((r) => r.file), ["walkthrough-qnbn-1080p.mp4", "walkthrough-qnbn-720p.mp4"]);
});
