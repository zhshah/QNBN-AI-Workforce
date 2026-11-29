// The rules of a process's newer parts, said the way a non-IT person would fix them: a step that runs a platform action,
// an AI agent job, set values, what happens when a step fails, and the clock and event triggers. What each new step
// keeps for the steps after it is here too. The server checks again when the process is saved (server/designer.js
// checkScenario); these mirror its rules for the editor. No React here: the step list, the canvas and the forms share it.

export const POWER_TYPES = new Set(["action", "agent", "set"]);
export const OUTPUT_TYPES = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Yes or no" },
  { value: "list", label: "List" },
];
export const MAX_KEEP = 12;
export const MAX_SET_VALUES = 20;
export const MAX_JOB_TOOLS = 20;
export const MAX_AGENT_STEPS = 12;
export const MAX_RETRIES = 5;
export const MAX_RETRY_DELAY = 60;
export const DAYS = [
  { value: "mon", label: "Mon", name: "Monday" },
  { value: "tue", label: "Tue", name: "Tuesday" },
  { value: "wed", label: "Wed", name: "Wednesday" },
  { value: "thu", label: "Thu", name: "Thursday" },
  { value: "fri", label: "Fri", name: "Friday" },
  { value: "sat", label: "Sat", name: "Saturday" },
  { value: "sun", label: "Sun", name: "Sunday" },
];
export const ALL_DAYS = DAYS.map((d) => d.value);
// How an event trigger's condition compares (server/platform-events.js OPERATORS).
export const EVENT_OPERATORS = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "does not contain" },
  { value: "greater", label: "is more than" },
  { value: "less", label: "is less than" },
  { value: "is_empty", label: "is empty" },
  { value: "not_empty", label: "is filled in" },
  { value: "in", label: "is one of" },
];
export const NO_VALUE_OPS = new Set(["is_empty", "not_empty"]);

// The functions a value can use when it starts with "=" (the engine's expression language).
export const FUNCTIONS = [
  { group: "Numbers", name: "round", call: "round(x, digits)", does: "Rounds a number", example: "round({Quote} * 1.05, 2)" },
  { group: "Numbers", name: "floor", call: "floor(x)", does: "Rounds down" },
  { group: "Numbers", name: "ceil", call: "ceil(x)", does: "Rounds up" },
  { group: "Numbers", name: "abs", call: "abs(x)", does: "Without its sign" },
  { group: "Numbers", name: "min", call: "min(a, b, …)", does: "The smallest" },
  { group: "Numbers", name: "max", call: "max(a, b, …)", does: "The largest" },
  { group: "Numbers", name: "sum", call: "sum(a, b, …)", does: "Adds numbers or a list" },
  { group: "Numbers", name: "avg", call: "avg(a, b, …)", does: "The average" },
  { group: "Numbers", name: "number", call: "number(text)", does: "Text as a number", example: "number({Monthly charge})" },
  { group: "Text", name: "len", call: "len(text or list)", does: "How long, or how many" },
  { group: "Text", name: "upper", call: "upper(text)", does: "In capitals" },
  { group: "Text", name: "lower", call: "lower(text)", does: "In small letters" },
  { group: "Text", name: "trim", call: "trim(text)", does: "Without spaces around it" },
  { group: "Text", name: "concat", call: "concat(a, b, …)", does: "Joins texts", example: 'concat("Case ", {Case number})' },
  { group: "Text", name: "contains", call: "contains(text, part)", does: "Yes when the text has the part" },
  { group: "Text", name: "startsWith", call: "startsWith(text, start)", does: "Yes when it starts so" },
  { group: "Text", name: "replace", call: "replace(text, find, with)", does: "Swaps a part for another" },
  { group: "Text", name: "text", call: "text(value)", does: "A value as text" },
  { group: "Lists", name: "split", call: "split(text, separator)", does: "Text into a list", example: 'split({Sites}, ",")' },
  { group: "Lists", name: "join", call: "join(list, separator)", does: "A list into text" },
  { group: "Logic", name: "if", call: "if(condition, then, else)", does: "One value or the other", example: 'if({Amount} > 50000, "Board", "Manager")' },
  { group: "Logic", name: "coalesce", call: "coalesce(a, b, …)", does: "The first that is filled in" },
  { group: "Dates", name: "today", call: "today()", does: "Today's date" },
  { group: "Dates", name: "now", call: "now()", does: "The date and time now" },
  { group: "Dates", name: "addDays", call: "addDays(date, n)", does: "A date n days later", example: "addDays(today(), 3)" },
  { group: "Dates", name: "addHours", call: "addHours(time, n)", does: "n hours later" },
  { group: "Dates", name: "addMinutes", call: "addMinutes(time, n)", does: "n minutes later" },
  { group: "Dates", name: "diffDays", call: "diffDays(from, to)", does: "Days between two dates" },
  { group: "Dates", name: "formatDate", call: "formatDate(date, pattern)", does: "A date as you want it written", example: 'formatDate(addDays(today(), 7), "d MMM yyyy")' },
  { group: "Dates", name: "dayOfWeek", call: "dayOfWeek(date)", does: "Monday, Tuesday…" },
];

const clean = (value, max = 40) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const hasPlaceholder = (value) => /\{[^{}]+\}/.test(String(value ?? ""));
const isFormula = (value) => String(value ?? "").trim().startsWith("=");
// What an action step or an AI agent job keeps its own summary under when it has no title (server/designer.js).
const SUMMARY_LABEL = { action: "Action result", agent: "Agent's job" };
// A path in an action's result ("items.0.id"); empty or "summary" is its summary.
const RESULT_PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/;
export const MAX_INPUT_TEXT = 2_000;
const MAX_FORMULA = 500;

/** The label a platform action or an AI agent job keeps its summary under: its title, else the action's, else a default. */
export function summaryLabelOf(step, actionTitleOf = () => null) {
  return clean(step?.title, 60) || (step?.type === "action" ? clean(actionTitleOf(step.action), 60) : "") || SUMMARY_LABEL[step?.type] || "";
}

/**
 * The labels a newer step keeps for the steps after it (server/designer.js capturedLabels): a platform action or an AI
 * agent job its summary (under its title) and each result; set values each value.
 */
export function powerLabels(step, actionTitleOf = () => null) {
  if (step?.type === "set") return (step.values ?? []).map((v) => clean(v?.label)).filter(Boolean);
  return [summaryLabelOf(step, actionTitleOf), ...(step?.outputs ?? []).map((o) => clean(o?.label)).filter(Boolean)].filter(Boolean);
}

/** Whether a value fits an action input's type (placeholders are filled when the step runs, so they always fit). */
export function inputProblem(spec, raw) {
  const value = String(raw ?? "").trim();
  const label = spec.label || spec.key;
  // A required input with a default gets the default when it is left empty.
  if (!value) return spec.required && (spec.default === undefined || spec.default === null) ? `Fill in “${label}”: the action needs it.` : null;
  if (value.length > MAX_INPUT_TEXT) return `“${label}” is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters.`;
  if (hasPlaceholder(value)) return null;
  if (spec.type === "number" || spec.type === "integer") {
    const n = Number(value.replace(/[, ]/g, ""));
    if (!Number.isFinite(n)) return `“${label}” must be a number, or an answer from an earlier step.`;
    if (spec.type === "integer" && !Number.isInteger(n)) return `“${label}” must be a whole number.`;
    if (spec.min !== undefined && spec.min !== null && n < Number(spec.min)) return `“${label}” must be at least ${spec.min}.`;
    if (spec.max !== undefined && spec.max !== null && n > Number(spec.max)) return `“${label}” must be at most ${spec.max}.`;
  }
  if (spec.type === "boolean" && !["true", "false", "yes", "no", "1", "0", "on", "off"].includes(value.toLowerCase())) return `“${label}” is yes or no.`;
  if (spec.type === "email" && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(value)) return `“${label}” must be an email address, or an answer from an earlier step.`;
  if (spec.type === "phone" && !/^\+?[0-9][0-9 ()-]{5,24}$/.test(value)) return `“${label}” must be a phone number in international format, e.g. +974 4400 1234.`;
  if (spec.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return `“${label}” must be a date (YYYY-MM-DD).`;
  if (spec.type === "datetime" && !Number.isFinite(Date.parse(value))) return `“${label}” must be a date and time.`;
  if (spec.type === "enum" && !(spec.options ?? []).some((o) => String(o.value).toLowerCase() === value.toLowerCase() || String(o.label).toLowerCase() === value.toLowerCase())) return `“${label}” must be one of: ${(spec.options ?? []).map((o) => o.label).join(", ")}.`;
  if (spec.type === "json") {
    try {
      const parsed = JSON.parse(value);
      if (parsed === null || typeof parsed !== "object") return `“${label}” must be a JSON object or list.`;
    } catch {
      return `“${label}” is not valid JSON.`;
    }
  }
  return null;
}

// The functions' number of values (server/expressions.js), found whatever their case.
const ARITY = { round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1], min: [1, Infinity], max: [1, Infinity], sum: [1, Infinity], avg: [1, Infinity], len: [1, 1], upper: [1, 1], lower: [1, 1], trim: [1, 1], concat: [1, Infinity], contains: [2, 2], startswith: [2, 2], replace: [3, 3], split: [2, 3], join: [1, 2], number: [1, 1], text: [1, 1], if: [2, 3], coalesce: [1, Infinity], today: [0, 0], now: [0, 0], adddays: [2, 2], addhours: [2, 2], addminutes: [2, 2], diffdays: [2, 2], formatdate: [1, 2], dayofweek: [1, 1] };
const FORMULA_OPS = ["<=", ">=", "<>", "!=", "==", "&&", "||", "+", "-", "*", "/", "%", "(", ")", ",", "=", "<", ">", "!"];
const takes = ([min, max]) => (min === max ? `${min} ${min === 1 ? "value" : "values"}` : max === Infinity ? `at least ${min} ${min === 1 ? "value" : "values"}` : `${min} to ${max} values`);
const COMPARISONS = new Set(["=", "!=", "<", ">", "<=", ">="]);

/** A formula's words, numbers, texts, answers and signs, as the engine reads them (server/expressions.js tokenize). */
function formulaTokens(src) {
  const tokens = [];
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    const at = i;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i))[0];
      tokens.push({ t: "num", text: m, at });
      i += m.length;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" && j + 1 < src.length ? 2 : 1;
      if (j >= src.length) throw new Error(`a text in quotes is not closed: end it with ${c}`);
      tokens.push({ t: "str", text: src.slice(i, j + 1), at });
      i = j + 1;
    } else if (c === "{") {
      const end = src.indexOf("}", i);
      const name = end > i ? src.slice(i + 1, end) : "";
      if (end < 0 || !name.trim() || name.length > 60 || /[{\n]/.test(name)) throw new Error("an answer in { } is not closed: write it as {Label}");
      tokens.push({ t: "ph", text: src.slice(i, end + 1), at });
      i = end + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))[0];
      const low = word.toLowerCase();
      tokens.push(["and", "or", "not"].includes(low) ? { t: "op", v: low === "and" ? "&&" : low === "or" ? "||" : "!", text: word, at } : { t: "id", text: word, at });
      i += word.length;
    } else {
      const op = FORMULA_OPS.find((o) => src.startsWith(o, i));
      if (!op) throw new Error(`“${c}” can't be used in a formula`);
      tokens.push({ t: "op", v: op === "==" ? "=" : op === "<>" ? "!=" : op, text: op, at });
      i += op.length;
    }
  }
  tokens.push({ t: "end", at: src.length });
  return tokens;
}

/** What is wrong with a formula (a value that starts with "="), in plain words; null when it reads well. */
export function formulaProblem(text) {
  const src = String(text ?? "").trim().replace(/^=/, "");
  if (!src.trim()) return "write the formula after the =";
  if (src.length > MAX_FORMULA) return `a formula has at most ${MAX_FORMULA} characters`;
  try {
    const tokens = formulaTokens(src);
    // The engine's grammar (server/expressions.js parseExpression), only checked: or > and > not > comparison > + - >
    // * / % > signs > values, function calls and brackets.
    let p = 0;
    let depth = 0;
    const isOp = (v) => tokens[p].t === "op" && tokens[p].v === v;
    // The few words before a position, cut at a space ("…= "down" and").
    const before = (at) => {
      const from = Math.max(0, at - 28);
      const text = src.slice(from, at).trim();
      return from > 0 && text.includes(" ") ? `…${text.slice(text.indexOf(" ") + 1)}` : text;
    };
    const unexpected = (tok) => {
      if (tok.t === "end") return new Error(`the formula is not finished: something is missing after “${before(tok.at)}”`);
      return new Error(tok.at ? `“${tok.text}” can't come right after “${before(tok.at)}”` : `a formula can't start with “${tok.text}”`);
    };
    const deeper = (fn) => {
      if (++depth > 40) throw new Error("the formula has too many brackets inside each other");
      try {
        return fn();
      } finally {
        depth--;
      }
    };
    const or = () =>
      deeper(() => {
        and();
        while (isOp("||")) {
          p++;
          and();
        }
      });
    const and = () => {
      not();
      while (isOp("&&")) {
        p++;
        not();
      }
    };
    const not = () => {
      if (isOp("!")) {
        p++;
        deeper(not);
      } else comparison();
    };
    const comparison = () => {
      additive();
      if (tokens[p].t === "op" && COMPARISONS.has(tokens[p].v)) {
        p++;
        additive();
        if (tokens[p].t === "op" && COMPARISONS.has(tokens[p].v)) throw new Error("compare two values at a time: join comparisons with “and”");
      }
    };
    const additive = () => {
      multiplicative();
      while (isOp("+") || isOp("-")) {
        p++;
        multiplicative();
      }
    };
    const multiplicative = () => {
      unary();
      while (isOp("*") || isOp("/") || isOp("%")) {
        p++;
        unary();
      }
    };
    const unary = () => {
      if (isOp("-") || isOp("+")) {
        p++;
        deeper(unary);
      } else primary();
    };
    const primary = () => {
      const tok = tokens[p];
      if (tok.t === "num" || tok.t === "str" || tok.t === "ph") {
        p++;
        return;
      }
      if (tok.t === "id") {
        p++;
        const low = tok.text.toLowerCase();
        if (!isOp("(")) {
          if (["true", "false", "null"].includes(low)) return;
          throw new Error(`“${tok.text}” is not a value: put text in "quotes", and an answer in braces, like {${tok.text}}`);
        }
        const arity = ARITY[low];
        if (!arity) throw new Error(`there is no function “${tok.text}” (see the list below)`);
        const name = FUNCTIONS.find((f) => f.name.toLowerCase() === low)?.name ?? tok.text;
        p++;
        let count = 0;
        if (!isOp(")")) {
          for (;;) {
            or();
            count++;
            if (!isOp(",")) break;
            p++;
          }
        }
        if (!isOp(")")) throw tokens[p].t === "end" ? new Error(`${name}( … ) needs its closing bracket`) : unexpected(tokens[p]);
        p++;
        if (count < arity[0] || count > arity[1]) throw new Error(`${name} takes ${takes(arity)}`);
        return;
      }
      if (isOp("(")) {
        p++;
        or();
        if (!isOp(")")) throw tokens[p].t === "end" ? new Error("a ( is not closed") : unexpected(tokens[p]);
        p++;
        return;
      }
      if (isOp(",")) throw new Error("a comma separates a function's values: put it inside the function's brackets");
      if (isOp(")")) throw new Error("there is a ) with no ( before it");
      throw unexpected(tok);
    };
    or();
    if (tokens[p].t !== "end") {
      const tok = tokens[p];
      if (tok.t === "op" && tok.v === ")") return "there is a ) with no ( before it";
      if (tok.t === "op" && tok.v === ",") return "a comma separates a function's values: put it inside the function's brackets";
      return unexpected(tok).message;
    }
    return null;
  } catch (error) {
    return error.message;
  }
}

/** What is wrong with a "Run a platform action" step. `actions`: the catalogue (null while it is not read). */
function actionProblems(step, actions) {
  const out = [];
  const known = actions?.find((a) => a.id === step.action) ?? null;
  if (!String(step.action ?? "").trim()) out.push("Choose the action this step runs.");
  else if (actions && !known) out.push(`“${step.action}” is not an action this platform offers: choose another.`);
  if (known) {
    for (const spec of known.inputs ?? []) {
      const problem = inputProblem(spec, step.inputs?.[spec.key]);
      if (problem) out.push(problem);
    }
  }
  (step.outputs ?? []).forEach((o, i) => {
    const from = String(o?.from ?? "").trim();
    if (from && from !== "summary" && !RESULT_PATH.test(from)) out.push(`Kept answer ${i + 1}: “${from}” is not a part of the result (e.g. number, items.0.id, or summary).`);
  });
  out.push(...keptProblems(step.outputs ?? [], summaryLabelOf(step, () => known?.title ?? null), "Kept answer"));
  return out;
}

/** What is wrong with an "AI agent job" step. */
function agentProblems(step, actions) {
  const out = [];
  const goal = String(step.goal ?? "");
  if (clean(goal, MAX_INPUT_TEXT).length < 8) out.push("Say what the agent should get done (its goal).");
  if (goal.length > MAX_INPUT_TEXT) out.push(`The goal is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters.`);
  const given = step.maxSteps === undefined || step.maxSteps === null || step.maxSteps === "" ? 6 : Number(step.maxSteps);
  if (!(Number.isInteger(given) && given >= 1 && given <= MAX_AGENT_STEPS)) out.push(`It may take from 1 to ${MAX_AGENT_STEPS} steps.`);
  if ((step.actions ?? []).length > MAX_JOB_TOOLS) out.push(`Give it at most ${MAX_JOB_TOOLS} tools.`);
  if (actions) for (const id of step.actions ?? []) if (!actions.some((a) => a.id === id)) out.push(`The tool “${id}” is not an action this platform offers: remove it.`);
  (step.outputs ?? []).forEach((o, i) => {
    if (!OUTPUT_TYPES.some((t) => t.value === o?.type)) out.push(`“${clean(o?.label) || `Row ${i + 1}`}”: choose text, number, yes or no, or a list.`);
  });
  out.push(...keptProblems(step.outputs ?? [], summaryLabelOf(step), "What it hands back"));
  return out;
}

/** What is wrong with a "Set values" step. */
function setProblems(step) {
  const out = [];
  const values = step.values ?? [];
  if (!values.length) out.push("Add at least one value to set.");
  if (values.length > MAX_SET_VALUES) out.push(`Set at most ${MAX_SET_VALUES} values in one step.`);
  values.forEach((v, i) => {
    const label = clean(v?.label) || `value ${i + 1}`;
    const value = String(v?.value ?? "");
    if (isFormula(value)) {
      const problem = formulaProblem(value);
      if (problem) out.push(`“${label}”: ${problem}.`);
    } else if (value.length > MAX_INPUT_TEXT) out.push(`“${label}” is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters.`);
  });
  out.push(...keptProblems(values, "", "Value"));
  return out;
}

/** The names a step keeps its answers under: each named (40 characters, no braces), once, and not its own summary's. */
function keptProblems(rows, summary, noun) {
  const out = [];
  if (summary && rows.length > MAX_KEEP) out.push(`Keep at most ${MAX_KEEP} answers from one step.`);
  const seen = new Set(summary ? [summary.toLowerCase()] : []);
  rows.forEach((row, i) => {
    const raw = String(row?.label ?? "").replace(/\s+/g, " ").trim();
    if (!raw) out.push(`${noun} ${i + 1} needs a name: later steps use it as {name}.`);
    else if (raw.length > 40 || /[{}]/.test(raw)) out.push(`“${raw.slice(0, 40)}”: a name has at most 40 characters and no { }.`);
    else if (summary && raw.toLowerCase() === summary.toLowerCase()) out.push(`“${raw}” is the step's own summary already: give the answer another name.`);
    else if (seen.has(raw.toLowerCase())) out.push(`Two answers here are both called “${raw}”: give each its own name.`);
    seen.add(raw.toLowerCase());
  });
  return [...new Set(out)];
}

// Steps whose failure is handled by their branches (a parallel step) or that end the process have no failure route.
export const NO_FAILURE_ROUTE = new Set(["end", "parallel"]);

/** "If this step fails": the retries and the route. */
export function failureProblems(step, steps) {
  const out = [];
  if (NO_FAILURE_ROUTE.has(step.type)) {
    if (step.onError || Number(step.retry?.times) > 0) out.push(step.type === "end" ? "An end has no “If this step fails”: remove it." : "A parallel step has no “If this step fails”: give its branches' steps one instead.");
    return out;
  }
  if (step.retry) {
    const times = Number(step.retry.times ?? 0);
    const delay = Number(step.retry.delayMinutes ?? 0);
    if (!(Number.isInteger(times) && times >= 0 && times <= MAX_RETRIES)) out.push(`Try again from 0 to ${MAX_RETRIES} times.`);
    if (!(Number.isInteger(delay) && delay >= 0 && delay <= MAX_RETRY_DELAY)) out.push(`Wait from 0 to ${MAX_RETRY_DELAY} minutes between tries.`);
  }
  if (step.onError && step.onError !== "join") {
    if (step.onError === step.id) out.push("“If this step fails” can't go back to the same step.");
    else if (!steps.some((s) => s.id === step.onError)) out.push("“If this step fails” goes to a step that no longer exists.");
  }
  return out;
}

/** What is wrong with a newer step (the caller adds the checks every step has). */
export function powerProblems(step, steps, actions = null) {
  if (step.type === "action") return actionProblems(step, actions);
  if (step.type === "agent") return agentProblems(step, actions);
  if (step.type === "set") return setProblems(step);
  return [];
}

// ---------- triggers ----------
const EVENT_TYPE = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,3}$/;
export const isEventType = (t) => t === "*" || EVENT_TYPE.test(String(t).endsWith(".*") ? `${String(t).slice(0, -2)}.x` : String(t));
export const isClockEvery = (trigger) => trigger?.every !== null && trigger?.every !== undefined && trigger?.every !== "";

/** What is wrong with a clock or event trigger (the others are checked where they are edited). */
export function triggerProblems(trigger, events = null) {
  const out = [];
  if (trigger?.type === "clock") {
    if (isClockEvery(trigger)) {
      const every = Number(trigger.every);
      if (!(Number.isInteger(every) && every >= 5 && every <= 1440)) out.push("Run it every 5 to 1,440 minutes (1,440 is once a day).");
    } else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(trigger.at ?? ""))) out.push("Choose the time it starts.");
  }
  if (trigger?.type === "event") {
    const types = trigger.events ?? [];
    if (!types.length) out.push("Choose what starts it: at least one kind of event.");
    for (const t of types) {
      if (t === "*") out.push("Choose which events start it: a process can't start on every event.");
      else if (!isEventType(t)) out.push(`“${t}” is not a kind of event (module.event, or module.* for all of a module's).`);
      else if (events && !t.endsWith(".*") && !events.some((e) => e.type === t)) out.push(`“${t}” is not in the catalogue of events: check its name.`);
    }
    (trigger.where ?? []).forEach((c, i) => {
      if (!/^[A-Za-z0-9_.-]{1,120}$/.test(String(c?.field ?? ""))) out.push(`Condition ${i + 1}: choose the detail it checks.`);
      if (!EVENT_OPERATORS.some((o) => o.value === c?.op)) out.push(`Condition ${i + 1}: choose how it compares.`);
      else if (!NO_VALUE_OPS.has(c.op) && !String(c.value ?? "").trim()) out.push(`Condition ${i + 1}: give the value it compares with, or remove it.`);
    });
    const perHour = trigger.perHour === undefined || trigger.perHour === null || trigger.perHour === "" ? 20 : Number(trigger.perHour);
    if (!(Number.isInteger(perHour) && perHour >= 1 && perHour <= 120)) out.push("Start it at most 1 to 120 times an hour.");
  }
  return out;
}

/** The event types a trigger names, as the catalogue's entries ("module.*" is every type of that module). */
export function chosenEvents(trigger, events) {
  if (trigger?.type !== "event" || !events) return [];
  const chosen = trigger.events ?? [];
  return events.filter((e) => chosen.some((t) => t === "*" || t === e.type || (t.endsWith(".*") && e.type.startsWith(t.slice(0, -1)))));
}

// What an event-started run's steps can use about the event itself (server/playbooks/custom.js placeholder); each of its
// details is {record.<field>}.
export const EVENT_PLACEHOLDERS = [
  { key: "event", label: "What happened, in words" },
  { key: "event.type", label: "The kind of event" },
  { key: "event.occurredAt", label: "When it happened" },
  { key: "event.actor.name", label: "Who or what did it" },
  { key: "event.subject.name", label: "What it is about" },
];

/** The details an event-started run offers its steps: the event's own and {record.<field>} for the chosen kinds' fields. */
export function eventLabels(trigger, events) {
  if (trigger?.type !== "event") return [];
  const fields = [...new Set(chosenEvents(trigger, events).flatMap((e) => e.fields.map((f) => f.key)))];
  return [...EVENT_PLACEHOLDERS.map((p) => p.key), ...fields.map((k) => `record.${k}`)];
}

/** A trigger as a person reads it: "At 15:00 on weekdays", "Every 30 min", "When an email arrives". */
export function triggerWords(trigger, events = null, d365Label = "When a booking arrives from Dynamics 365") {
  const t = trigger ?? {};
  if (t.type === "clock") {
    const days = Array.isArray(t.days) && t.days.length && t.days.length < 7 ? ` on ${daysWords(t.days)}` : "";
    return `${isClockEvery(t) ? `Every ${minutesWords(t.every)}` : `At ${t.at || "…"}`}${days}`;
  }
  if (t.type === "event") {
    const preset = EVENT_PRESETS.find((p) => sameTypes(p.events, t.events));
    if (preset) return preset.label;
    const names = (t.events ?? []).map((type) => events?.find((e) => e.type === type)?.title ?? type);
    return names.length ? `When ${names.length === 1 ? names[0].charAt(0).toLowerCase() + names[0].slice(1) : `one of ${names.length} things happens`}` : "When something happens";
  }
  if (t.type === "request") return "When a customer asks";
  if (t.type === "signal") return "When a signal appears";
  if (t.type === "d365") return d365Label;
  if (t.type === "record") return "When a Dynamics 365 record matches";
  return "When someone runs it";
}

export const minutesWords = (m) => {
  const n = Number(m);
  if (!Number.isFinite(n) || n <= 0) return "… min";
  if (n === 1440) return "day";
  if (n % 60 === 0) return n === 60 ? "hour" : `${n / 60} hours`;
  return `${n} min`;
};

export function daysWords(days) {
  const set = new Set(days ?? []);
  if (!set.size || ALL_DAYS.every((d) => set.has(d))) return "every day";
  if (["mon", "tue", "wed", "thu", "fri"].every((d) => set.has(d)) && set.size === 5) return "Monday to Friday";
  if (["sun", "mon", "tue", "wed", "thu"].every((d) => set.has(d)) && set.size === 5) return "Sunday to Thursday";
  return DAYS.filter((d) => set.has(d.value)).map((d) => d.label).join(", ");
}

const sameTypes = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

// "When … arrives from Dynamics 365" (trigger "d365"): where the edition's customers have bookings, a booking created or
// changed there starts the process for its customer; in Telecommunications, a service order (server/designer.js
// D365_TRIGGER_LISTS), each run about that order. The words follow the edition's own (config.industry.terms).
const D365_TRIGGER_LISTS = { telecom: { source: "orders", noun: "service order" } };
export function d365Trigger(editionId, terms = null) {
  const list = D365_TRIGGER_LISTS[editionId] ?? null;
  const noun = list?.noun ?? terms?.booking ?? "booking";
  const customer = terms?.customer ?? "guest";
  const a = /^[aeiou]/i.test(noun) ? "an" : "a";
  return {
    list,
    label: `When ${a} ${noun} arrives from Dynamics 365`,
    created: `New ${noun}`,
    changed: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} changed`,
    about: list ? `The ${noun} from Dynamics 365` : `The ${customer} on the Dynamics 365 ${noun}`,
    hint: list
      ? `Each ${noun} created (or changed) in Dynamics 365 by someone other than the app starts one run about that ${noun}: the app looks every few minutes.`
      : `Starts for the ${customer} when ${a} ${noun} is created or changed in Dynamics 365 by someone other than the app (the app checks Dataverse every minute).`,
    subject: list ? { type: "record", guestId: null, source: list.source, recordId: null } : { type: "guest", guestId: null },
  };
}

/** A Condition step that checks a formula ("expression"): it must start with "=" and read well. */
export function conditionProblems(step) {
  if (step?.type !== "condition" || step.operator !== "expression") return [];
  const value = String(step.value ?? "").trim();
  if (!value.startsWith("=")) return ["Write the formula after an =, e.g. ={Score} > 7."];
  const problem = formulaProblem(value);
  return problem ? [`This formula can't be worked out: ${problem}.`] : [];
}

// The ready-made "When something happens" triggers in the "Starts" menu.
export const EVENT_PRESETS = [
  { key: "email", label: "When an email arrives", events: ["email.received"], suggest: ["from", "subject"] },
  { key: "incident", label: "When a monitoring incident opens", events: ["monitoring.incident-opened"] },
  { key: "approval", label: "When an approval is decided", events: ["approval.decided"] },
  { key: "mission", label: "When a mission fails", events: ["mission.failed"] },
];
export const presetOf = (trigger) => (trigger?.type === "event" ? (EVENT_PRESETS.find((p) => sameTypes(p.events, trigger.events)) ?? null) : null);
