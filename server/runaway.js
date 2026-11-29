// A voice model can get stuck repeating itself ("poverty. poverty. poverty. …") and, with no limit on a reply, keep
// talking until someone hangs up. A reply's words stream in well ahead of its audio, so these checks run on the words
// as they arrive: a reply caught looping is cancelled before much of the loop is heard. untangle() tidies a line that
// still repeats itself before it is shown or saved.

// A loop: the same 1 to 4 words said back to back this many times (one word 6 times, two words 5 times, three or four
// words 4 times). Speech never does this; "no, no, no" and counting do not reach it.
const LOOP_TIMES = [0, 6, 5, 4, 4];
// untangle() keeps one of any unit said 4 or more times in a row.
const TANGLE_TIMES = 4;
// Reading out a number repeats digits ("four four zero zero zero zero zero zero"): a unit of digits is only a loop at 16
// words in a row, and untangle() never shortens one (the call notes take phone numbers from the transcript).
const DIGIT = /^(?:\p{N}+|zero|oh|o|one|two|three|four|five|six|seven|eight|nine)$/u;
const NUMBER_LOOP_WORDS = 16;
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;

// A voice cut off for looping is asked to reply again, at most this many times a call; after that its turn ends.
export const RUNAWAY_RETRIES = 2;
export const RUNAWAY_NOTE = "[Call system] Your last reply did not come through. Reply again now, in one or two short sentences.";

const words = (text) => [...text.matchAll(WORD)].map((m) => ({ w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length }));
const unitAt = (list, i, n) => (i < 0 || i + n > list.length ? null : list.slice(i, i + n).map((x) => x.w).join(" "));
const digits = (list, i, n) => list.slice(i, i + n).every((x) => DIGIT.test(x.w));

/**
 * Whether a reply (so far) ends in a loop: { unit, times, kept } or null. `kept` is the reply before the loop began,
 * marked as broken off ("…") when it stops mid-sentence; "" when the reply was nothing but the loop.
 */
export function runaway(text) {
  const list = words(text);
  // The last word may still be arriving.
  if (/[\p{L}\p{N}]$/u.test(text)) list.pop();
  for (let n = 1; n <= 4; n++) {
    const unit = unitAt(list, list.length - n, n);
    if (!unit) break;
    let times = 1;
    while (unitAt(list, list.length - (times + 1) * n, n) === unit) times++;
    if (times < (digits(list, list.length - n, n) ? Math.max(LOOP_TIMES[n], Math.ceil(NUMBER_LOOP_WORDS / n)) : LOOP_TIMES[n])) continue;
    const start = list[list.length - times * n].at;
    let kept = text.slice(0, start).trimEnd();
    if (kept && !/[.!?…]$/.test(kept)) kept = `${kept.replace(/[,;:\-–—]+$/, "")}…`;
    return { unit: text.slice(start, list[list.length - (times - 1) * n - 1].end), times, kept };
  }
  return null;
}

/** The line with any run of the same 1 to 4 words said 4 or more times in a row cut down to one (numbers stay whole). */
export function untangle(text) {
  const list = words(text);
  if (list.length < TANGLE_TIMES) return text;
  let out = "";
  let from = 0;
  for (let i = 0; i < list.length; ) {
    let run = null;
    for (let n = 1; n <= 4 && !run; n++) {
      const unit = unitAt(list, i, n);
      if (!unit) break;
      let times = 1;
      while (unitAt(list, i + times * n, n) === unit) times++;
      if (times >= TANGLE_TIMES && !digits(list, i, n)) run = { n, times };
    }
    if (!run) {
      i++;
      continue;
    }
    // Keep the first unit and what follows the last one (its full stop, say); drop the repeats in between.
    const firstEnd = list[i + run.n - 1].end;
    const lastEnd = list[i + run.times * run.n - 1].end;
    out += text.slice(from, firstEnd);
    from = lastEnd;
    i += run.times * run.n;
  }
  return (out + text.slice(from)).trim();
}
