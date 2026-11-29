/**
 * The Designer's expressions: a value a "Set values" step (or a condition) works out, written after "=":
 * "=round({Quote} * 1.05, 2)", "=addDays(today(), 3)", "=if({Score} > 7, "high", "low")". A real tokenizer and a
 * recursive-descent parser over a small language: numbers, text in quotes, true/false/null, + - * / %, comparisons,
 * and/or/not, parentheses and the functions below. Nothing is ever run as code (no eval, Function or vm), an expression
 * has at most MAX_LENGTH characters and MAX_CALLS function calls, and text and lists have a size limit.
 *
 * A {placeholder} is filled first, as a value rather than as code: "{Quote} * 2" multiplies the captured quote, and
 * inside quotes ("Dear {Client}") it is filled as text. Captured text that reads as a number ("1,250", "QAR 650") is
 * that number; "true" and "false" are yes and no; nothing captured is null (0 in a sum, empty in text). Dates are text
 * in the organisation's time zone: "2026-11-27" for a day, "2026-11-27T08:30" for a time on a day.
 */

export const MAX_LENGTH = 500;
export const MAX_CALLS = 50;
const MAX_TEXT = 10_000;
const MAX_LIST = 500;
const MAX_DEPTH = 40;

export class ExpressionError extends Error {
  constructor(message) {
    super(message);
    this.name = "ExpressionError";
    this.status = 400;
  }
}
const fail = (message) => {
  throw new ExpressionError(message);
};

/** Whether a value is an expression (it starts with "="). */
export const isExpression = (text) => typeof text === "string" && text.trimStart().startsWith("=");

// ---------- tokens ----------

const OPERATORS = ["<=", ">=", "<>", "!=", "==", "&&", "||", "+", "-", "*", "/", "%", "(", ")", ",", "=", "<", ">", "!"];
const WORD_OPERATORS = new Set(["and", "or", "not"]);

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const at = i;
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
      tokens.push({ t: "num", v: Number(m[0]), at });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let text = "";
      let j = i + 1;
      for (; j < source.length && source[j] !== c; j++) {
        if (source[j] === "\\" && j + 1 < source.length) {
          const e = source[++j];
          text += e === "n" ? "\n" : e === "t" ? "\t" : e;
        } else text += source[j];
      }
      if (j >= source.length) fail(`The text that starts at position ${at + 1} has no closing ${c}`);
      tokens.push({ t: "str", v: text, at });
      i = j + 1;
      continue;
    }
    if (c === "{") {
      const end = source.indexOf("}", i);
      const name = end > i ? source.slice(i + 1, end) : "";
      if (end < 0 || !name.trim() || name.length > 60 || /[{\n]/.test(name)) fail(`The placeholder at position ${at + 1} is not closed: write it as {Label}`);
      tokens.push({ t: "ph", v: name.trim(), at });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
      const word = m[0];
      const low = word.toLowerCase();
      if (WORD_OPERATORS.has(low)) tokens.push({ t: "op", v: low === "and" ? "&&" : low === "or" ? "||" : "!", at });
      else tokens.push({ t: "id", v: word, at });
      i += word.length;
      continue;
    }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (!op) fail(`“${c}” at position ${at + 1} is not part of an expression`);
    tokens.push({ t: "op", v: op === "==" ? "=" : op === "<>" ? "!=" : op, at });
    i += op.length;
  }
  tokens.push({ t: "end", at: source.length });
  return tokens;
}

// ---------- the parser ----------

/** The expression as a tree (an error names what is wrong and where). `text` may start with "=". */
export function parseExpression(text) {
  const source = String(text ?? "").trim().replace(/^=/, "");
  if (!source.trim()) fail("Write the expression after the “=”");
  if (source.length > MAX_LENGTH) fail(`An expression has at most ${MAX_LENGTH} characters`);
  const tokens = tokenize(source);
  let p = 0;
  let depth = 0;
  const peek = () => tokens[p];
  const isOp = (v) => tokens[p].t === "op" && tokens[p].v === v;
  const expect = (v, what) => {
    if (!isOp(v)) fail(`${what} at position ${tokens[p].at + 1}`);
    p++;
  };
  const deeper = (fn) => {
    if (++depth > MAX_DEPTH) fail("The expression is nested too deeply");
    try {
      return fn();
    } finally {
      depth--;
    }
  };
  const or = () =>
    deeper(() => {
      let left = and();
      while (isOp("||")) {
        p++;
        left = { k: "or", l: left, r: and() };
      }
      return left;
    });
  const and = () => {
    let left = not();
    while (isOp("&&")) {
      p++;
      left = { k: "and", l: left, r: not() };
    }
    return left;
  };
  const not = () => {
    if (isOp("!")) {
      p++;
      return deeper(() => ({ k: "not", e: not() }));
    }
    return comparison();
  };
  const comparison = () => {
    const left = additive();
    const t = peek();
    if (t.t === "op" && ["=", "!=", "<", ">", "<=", ">="].includes(t.v)) {
      p++;
      const right = additive();
      const after = peek();
      if (after.t === "op" && ["=", "!=", "<", ">", "<=", ">="].includes(after.v)) fail(`Compare two values at a time (use “and” to join comparisons) at position ${after.at + 1}`);
      return { k: "cmp", op: t.v, l: left, r: right };
    }
    return left;
  };
  const additive = () => {
    let left = multiplicative();
    while (isOp("+") || isOp("-")) {
      const op = tokens[p++].v;
      left = { k: "bin", op, l: left, r: multiplicative() };
    }
    return left;
  };
  const multiplicative = () => {
    let left = unary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = tokens[p++].v;
      left = { k: "bin", op, l: left, r: unary() };
    }
    return left;
  };
  const unary = () => {
    if (isOp("-") || isOp("+")) {
      const op = tokens[p++].v;
      return deeper(() => ({ k: "neg", op, e: unary() }));
    }
    return primary();
  };
  const primary = () => {
    const t = tokens[p];
    if (t.t === "num") {
      p++;
      return { k: "lit", v: t.v };
    }
    if (t.t === "str") {
      p++;
      return { k: "str", v: t.v };
    }
    if (t.t === "ph") {
      p++;
      return { k: "ph", name: t.v };
    }
    if (t.t === "id") {
      p++;
      const low = t.v.toLowerCase();
      if (!isOp("(")) {
        if (low === "true" || low === "false") return { k: "lit", v: low === "true" };
        if (low === "null") return { k: "lit", v: null };
        fail(`“${t.v}” is not a value: put text in quotes, and a captured value in braces, like {${t.v}}`);
      }
      const f = FUNCTIONS[low];
      if (!f) fail(`There is no function “${t.v}”: use ${FUNCTION_LIST.join(", ")}`);
      p++;
      const args = [];
      if (!isOp(")")) {
        for (;;) {
          args.push(or());
          if (isOp(",")) {
            p++;
            continue;
          }
          break;
        }
      }
      expect(")", `${f.name}(…) needs a closing parenthesis`);
      const [min, max] = f.args;
      if (args.length < min || args.length > max) fail(`${f.name} takes ${min === max ? min : max === Infinity ? `at least ${min}` : `${min} to ${max}`} value${max === 1 ? "" : "s"}`);
      return { k: "call", f, args };
    }
    if (isOp("(")) {
      p++;
      const e = or();
      expect(")", "A parenthesis is not closed");
      return e;
    }
    if (t.t === "end") fail("The expression ends too early");
    fail(`“${t.v}” at position ${t.at + 1} is not expected here`);
  };
  const tree = or();
  if (peek().t !== "end") fail(`“${peek().v}” at position ${peek().at + 1} is not expected here`);
  return tree;
}

/** The problem with an expression's syntax, or null when it reads well (the Designer checks this when a process is saved). */
export function checkExpression(text) {
  try {
    parseExpression(text);
    return null;
  } catch (error) {
    if (error instanceof ExpressionError) return error.message;
    throw error;
  }
}

// ---------- values ----------

const NUMERIC = /^[-+]?(?:QAR|QR)?\s*(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?\s*(?:QAR|QR|%)?$/i;

/** A captured text as a value: a number when it reads as one, true or false, null when nothing was captured. */
export function typed(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return raw;
  const text = raw.trim();
  if (!text || text === "(not recorded)" || text === "(not available)") return null;
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
  const n = numberOf(text);
  return n === null ? text : n;
}

/** A number from a value ("1,250", "QAR 650", " 7 "), or null when it has none. */
function numberOf(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || !/\d/.test(text) || !NUMERIC.test(text)) return null;
  const n = Number(text.replace(/QAR|QR|%|,|\s/gi, ""));
  return Number.isFinite(n) ? n : null;
}

const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

function toNumber(v, what) {
  if (v === null || v === undefined || v === "") return 0;
  const n = numberOf(v);
  if (n === null) fail(`${what}: “${clip(textOf(v), 40)}” is not a number`);
  return n;
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A value as text: numbers as written, yes/no as true/false, nothing as empty, lists joined with commas. */
export function textOf(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(10)));
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return v.map(textOf).join(", ");
  return String(v);
}

/** What a step keeps for a value it worked out (the same text later {placeholders} read). */
export const formatResult = textOf;

function truthy(v) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (v === null || v === undefined) return false;
  const t = String(v).trim().toLowerCase();
  return !["", "false", "no", "0"].includes(t);
}

function checkSize(v) {
  if (typeof v === "string" && v.length > MAX_TEXT) fail(`A value is longer than ${MAX_TEXT.toLocaleString("en-US")} characters`);
  if (Array.isArray(v) && v.length > MAX_LIST) fail(`A list has more than ${MAX_LIST} items`);
  return v;
}

/** A list from a value: a list as it is, text split at commas, semicolons or new lines, anything else as one item. */
function listOf(v) {
  if (Array.isArray(v)) return v;
  if (isEmpty(v)) return [];
  if (typeof v === "string")
    return v
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  return [v];
}

function compare(op, a, b) {
  const x = numberOf(a);
  const y = numberOf(b);
  let c;
  if (x !== null && y !== null) c = x === y ? 0 : x < y ? -1 : 1;
  else if (typeof a === "boolean" || typeof b === "boolean") c = truthy(a) === truthy(b) ? 0 : truthy(a) ? 1 : -1;
  else {
    const s = textOf(a).trim().toLowerCase();
    const t = textOf(b).trim().toLowerCase();
    c = s === t ? 0 : s < t ? -1 : 1;
  }
  return { "=": c === 0, "!=": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[op];
}

// ---------- dates, in the organisation's time zone ----------

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n, w = 2) => String(n).padStart(w, "0");

/** The wall time in the time zone at an instant: { y, m, d, hh, mm, ss }. */
function wallTime(ms, timeZone) {
  let format;
  try {
    format = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  } catch {
    fail(`“${timeZone}” is not a time zone: set the organisation's time zone in Admin › Organisation`);
  }
  const parts = format.formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((x) => x.type === type)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), hh: get("hour"), mm: get("minute"), ss: get("second") };
}

/** A date or a time on a date from a value: { y, m, d, hh, mm, ss, time } (wall time in the organisation's zone). */
function dateOf(v, ctx, what) {
  const text = textOf(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return valid({ y: +m[1], m: +m[2], d: +m[3], hh: 0, mm: 0, ss: 0, time: false }, text, what);
  m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(text);
  if (m) return valid({ y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5], ss: +(m[6] ?? 0), time: true }, text, what);
  // An instant with its zone (an ISO time from a system): its wall time here.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const ms = Date.parse(text);
    if (Number.isFinite(ms)) return { ...wallTime(ms, ctx.timeZone), time: true };
  }
  fail(`${what}: “${clip(text, 40)}” is not a date (write it as yyyy-MM-dd, or yyyy-MM-ddTHH:mm)`);
}

function valid(w, text, what) {
  const check = new Date(Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, w.ss));
  if (check.getUTCFullYear() !== w.y || check.getUTCMonth() !== w.m - 1 || check.getUTCDate() !== w.d || w.hh > 23 || w.mm > 59 || w.ss > 59) fail(`${what}: “${clip(text, 40)}” is not a real date`);
  return w;
}

/** Wall-time arithmetic (no daylight-saving jumps): `minutes` added to a date or time. */
function shifted(w, minutes, time) {
  const at = new Date(Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, w.ss) + Math.round(minutes) * 60_000);
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate(), hh: at.getUTCHours(), mm: at.getUTCMinutes(), ss: at.getUTCSeconds(), time };
}

const dateText = (w) => `${pad(w.y, 4)}-${pad(w.m)}-${pad(w.d)}${w.time ? `T${pad(w.hh)}:${pad(w.mm)}` : ""}`;
const dayIndex = (w) => Math.floor(Date.UTC(w.y, w.m - 1, w.d) / 86_400_000);
const weekday = (w) => WEEKDAYS[new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay()];

function formatDate(w, pattern) {
  return String(pattern).replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|EEE|HH|H|hh|h|mm|ss|a|'[^']*'/g, (token) => {
    switch (token) {
      case "yyyy":
        return pad(w.y, 4);
      case "yy":
        return pad(w.y % 100);
      case "MMMM":
        return MONTHS[w.m - 1];
      case "MMM":
        return MONTHS[w.m - 1].slice(0, 3);
      case "MM":
        return pad(w.m);
      case "M":
        return String(w.m);
      case "dd":
        return pad(w.d);
      case "d":
        return String(w.d);
      case "EEEE":
        return weekday(w);
      case "EEE":
        return weekday(w).slice(0, 3);
      case "HH":
        return pad(w.hh);
      case "H":
        return String(w.hh);
      case "hh":
        return pad(w.hh % 12 || 12);
      case "h":
        return String(w.hh % 12 || 12);
      case "mm":
        return pad(w.mm);
      case "ss":
        return pad(w.ss);
      case "a":
        return w.hh < 12 ? "AM" : "PM";
      default:
        return token.slice(1, -1);
    }
  });
}

// ---------- the functions ----------

const numbersIn = (args, what) => args.flatMap((a) => listOf(a)).filter((v) => !isEmpty(v)).map((v) => toNumber(v, what));
const whole = (v, what) => {
  const n = toNumber(v, what);
  if (!Number.isInteger(n)) fail(`${what}: use a whole number`);
  return n;
};

/** Each function: its number of values ([min, max]), whether its values are worked out first, and what it does. */
const FUNCTIONS = {
  round: {
    args: [1, 2],
    fn: ([x, digits = 0]) => {
      const n = toNumber(x, "round");
      const d = whole(digits, "round's digits");
      if (d < 0 || d > 10) fail("round: from 0 to 10 digits");
      return Number(`${Math.round(Number(`${n}e${d}`))}e-${d}`);
    },
  },
  floor: { args: [1, 1], fn: ([x]) => Math.floor(toNumber(x, "floor")) },
  ceil: { args: [1, 1], fn: ([x]) => Math.ceil(toNumber(x, "ceil")) },
  abs: { args: [1, 1], fn: ([x]) => Math.abs(toNumber(x, "abs")) },
  min: {
    args: [1, Infinity],
    fn: (args) => {
      const ns = numbersIn(args, "min");
      return ns.length ? Math.min(...ns) : null;
    },
  },
  max: {
    args: [1, Infinity],
    fn: (args) => {
      const ns = numbersIn(args, "max");
      return ns.length ? Math.max(...ns) : null;
    },
  },
  sum: { args: [1, Infinity], fn: (args) => numbersIn(args, "sum").reduce((t, n) => t + n, 0) },
  avg: {
    args: [1, Infinity],
    fn: (args) => {
      const ns = numbersIn(args, "avg");
      return ns.length ? ns.reduce((t, n) => t + n, 0) / ns.length : null;
    },
  },
  len: { args: [1, 1], fn: ([x]) => (Array.isArray(x) ? x.length : textOf(x).length) },
  upper: { args: [1, 1], fn: ([x]) => textOf(x).toUpperCase() },
  lower: { args: [1, 1], fn: ([x]) => textOf(x).toLowerCase() },
  trim: { args: [1, 1], fn: ([x]) => textOf(x).replace(/\s+/g, " ").trim() },
  concat: { args: [1, Infinity], fn: (args) => args.map(textOf).join("") },
  contains: {
    args: [2, 2],
    fn: ([x, part]) => {
      const want = textOf(part).trim().toLowerCase();
      return Array.isArray(x) ? x.some((item) => textOf(item).trim().toLowerCase() === want) : textOf(x).toLowerCase().includes(want);
    },
  },
  startswith: { name: "startsWith", args: [2, 2], fn: ([x, prefix]) => textOf(x).trim().toLowerCase().startsWith(textOf(prefix).trim().toLowerCase()) },
  replace: {
    args: [3, 3],
    fn: ([x, find, by]) => {
      const f = textOf(find);
      if (!f) fail("replace: say what to replace");
      return textOf(x).split(f).join(textOf(by));
    },
  },
  split: {
    args: [2, 3],
    fn: ([x, sep, index]) => {
      const s = textOf(sep);
      if (!s) fail("split: say what the parts are separated by");
      const parts = textOf(x)
        .split(s)
        .map((part) => part.trim());
      if (index === undefined) return parts;
      const i = whole(index, "split's position");
      return parts[i < 0 ? parts.length + i : i] ?? null;
    },
  },
  join: { args: [1, 2], fn: ([x, sep = ", "]) => listOf(x).map(textOf).join(textOf(sep)) },
  number: {
    args: [1, 1],
    fn: ([x]) => {
      if (isEmpty(x)) return null;
      const n = numberOf(x);
      if (n === null) fail(`number: “${clip(textOf(x), 40)}” is not a number`);
      return n;
    },
  },
  text: { args: [1, 1], fn: ([x]) => textOf(x) },
  if: { args: [2, 3], lazy: true, fn: (args, run) => (truthy(run(args[0])) ? run(args[1]) : args[2] ? run(args[2]) : null) },
  coalesce: {
    args: [1, Infinity],
    lazy: true,
    fn: (args, run) => {
      for (const a of args) {
        const v = run(a);
        if (!isEmpty(v)) return v;
      }
      return null;
    },
  },
  today: { args: [0, 0], fn: (_args, ctx) => dateText({ ...wallTime(ctx.now, ctx.timeZone), time: false }) },
  now: { args: [0, 0], fn: (_args, ctx) => dateText({ ...wallTime(ctx.now, ctx.timeZone), time: true }) },
  adddays: { name: "addDays", args: [2, 2], fn: ([d, n], ctx) => (isEmpty(d) ? null : dateText(((w) => shifted(w, toNumber(n, "addDays") * 1440, w.time))(dateOf(d, ctx, "addDays")))) },
  addhours: { name: "addHours", args: [2, 2], fn: ([d, n], ctx) => (isEmpty(d) ? null : dateText(shifted(dateOf(d, ctx, "addHours"), toNumber(n, "addHours") * 60, true))) },
  addminutes: { name: "addMinutes", args: [2, 2], fn: ([d, n], ctx) => (isEmpty(d) ? null : dateText(shifted(dateOf(d, ctx, "addMinutes"), toNumber(n, "addMinutes"), true))) },
  diffdays: { name: "diffDays", args: [2, 2], fn: ([a, b], ctx) => (isEmpty(a) || isEmpty(b) ? null : dayIndex(dateOf(b, ctx, "diffDays")) - dayIndex(dateOf(a, ctx, "diffDays"))) },
  formatdate: { name: "formatDate", args: [1, 2], fn: ([d, pattern = "yyyy-MM-dd"], ctx) => (isEmpty(d) ? "" : formatDate(dateOf(d, ctx, "formatDate"), textOf(pattern))) },
  dayofweek: { name: "dayOfWeek", args: [1, 1], fn: ([d], ctx) => (isEmpty(d) ? null : weekday(dateOf(d, ctx, "dayOfWeek"))) },
};
// Functions are found whatever their case ("ROUND", "addDays"): keyed in lower case, named as people write them.
for (const [key, f] of Object.entries(FUNCTIONS)) f.name ??= key;

/** The functions an expression may use, by name (the Designer and its AI list them). */
export const FUNCTION_LIST = Object.values(FUNCTIONS).map((f) => f.name);

// ---------- evaluation ----------

/**
 * Works out an expression ("=round({Quote} * 1.05, 2)"). `lookup(name)` gives a {placeholder}'s value (undefined: no
 * step captures it); `timeZone` and `now` (ms) are the organisation's clock. Throws an ExpressionError that says why.
 */
export function evaluate(text, { lookup = () => undefined, timeZone = "UTC", now = Date.now() } = {}) {
  const tree = parseExpression(text);
  const ctx = { lookup, timeZone, now, calls: 0 };
  const placeholder = (name) => {
    const v = ctx.lookup(name);
    if (v === undefined) fail(`No step captures “{${name}}”`);
    return checkSize(typed(v));
  };
  // Text in quotes has its {placeholders} filled as text; one no step captures stays as written.
  const fillText = (raw) =>
    checkSize(
      raw.replace(/\{([^{}\n]{1,60})\}/g, (match, name) => {
        const v = ctx.lookup(name.trim());
        return v === undefined ? match : textOf(typed(v));
      }),
    );
  const run = (node) => {
    switch (node.k) {
      case "lit":
        return node.v;
      case "str":
        return fillText(node.v);
      case "ph":
        return placeholder(node.name);
      case "not":
        return !truthy(run(node.e));
      case "and":
        return truthy(run(node.l)) && truthy(run(node.r));
      case "or":
        return truthy(run(node.l)) || truthy(run(node.r));
      case "neg": {
        const n = toNumber(run(node.e), node.op === "-" ? "A minus sign" : "A plus sign");
        return node.op === "-" ? -n : n;
      }
      case "cmp":
        return compare(node.op, run(node.l), run(node.r));
      case "bin": {
        const a = run(node.l);
        const b = run(node.r);
        if (node.op === "+") {
          // Adds numbers; anything with text in it is joined as text.
          const both = (typeof a === "number" || isEmpty(a) || typeof a === "boolean") && (typeof b === "number" || isEmpty(b) || typeof b === "boolean");
          return checkSize(both ? toNumber(a, "+") + toNumber(b, "+") : textOf(a) + textOf(b));
        }
        const x = toNumber(a, node.op);
        const y = toNumber(b, node.op);
        if ((node.op === "/" || node.op === "%") && y === 0) fail("Division by zero");
        const out = node.op === "-" ? x - y : node.op === "*" ? x * y : node.op === "/" ? x / y : x % y;
        if (!Number.isFinite(out)) fail("The number is too large");
        return out;
      }
      case "call": {
        if (++ctx.calls > MAX_CALLS) fail(`An expression makes at most ${MAX_CALLS} function calls`);
        const f = node.f;
        const out = f.lazy ? f.fn(node.args, run, ctx) : f.fn(node.args.map(run), ctx);
        return checkSize(typeof out === "number" && !Number.isFinite(out) ? fail(`${f.name}: the number is too large`) : out);
      }
      default:
        return fail("The expression cannot be read");
    }
  };
  return run(tree);
}

/** Whether a value is true for a condition (yes, a number other than 0, text other than empty, "false", "no" or "0"). */
export const isTrue = truthy;
