// The Designer's expressions (server/expressions.js): what a "Set values" step and an expression condition work out,
// with a real parser and no access to anything but the work's own values; dates in the organisation's time zone.
import { test } from "node:test";
import assert from "node:assert/strict";

const { checkExpression, evaluate, isTrue, typed, MAX_LENGTH } = await import("../server/expressions.js");

// 08:30 on Thursday 26 November 2026 in Doha (UTC+3).
const NOW = Date.parse("2026-11-26T05:30:00Z");
const VALUES = { Quote: "QAR 1,250", Score: "8", Name: "  layla  ", Missing: null, Notes: "(not recorded)" };
const run = (text, values = VALUES) => evaluate(text, { lookup: (name) => (Object.hasOwn(values, name) ? values[name] : undefined), timeZone: "Asia/Qatar", now: NOW });

test("numbers, text and logic: placeholders are read as numbers when they are numbers", () => {
  assert.equal(run("=round({Quote} * 1.05, 2)"), 1312.5, "“QAR 1,250” is 1250");
  assert.equal(run("=1 + 2 * 3"), 7);
  assert.equal(run("=(1 + 2) * 3 - 10 % 4"), 7);
  assert.equal(run("=-{Score}"), -8);
  assert.equal(run('=if({Score} > 7, "high", "low")'), "high");
  assert.equal(run("={Score} >= 8 and not ({Score} = 9)"), true);
  assert.equal(run("={Score} != 8 or false"), false);
  assert.equal(run('="Hello, {Name}"'), "Hello, layla", "a placeholder inside quotes is filled as text");
  assert.equal(run("=upper(trim({Name}))"), "LAYLA");
  assert.equal(run('=coalesce({Missing}, {Notes}, "none")'), "none", "nothing captured is empty");
  assert.equal(run('=concat("SO-", 12, "/", true)'), "SO-12/true");
  assert.equal(run('=split("a,b,c", ",", -1)'), "c");
  assert.equal(run('=join(split("a,b,c", ","), " | ")'), "a | b | c");
  assert.equal(run('=number("QAR 650") + len("abc")'), 653);
  assert.deepEqual([run("=min(3, 1, 2)"), run("=max(3, 1, 2)"), run("=sum(1, 2, 3)"), run("=avg(2, 4)"), run("=abs(-4)"), run("=floor(2.7)"), run("=ceil(2.1)")], [1, 3, 6, 3, 4, 2, 3]);
  assert.equal(typed("1,250"), 1250);
  assert.equal(typed("(not recorded)"), null);
  assert.equal(typed("hello"), "hello");
  assert.deepEqual([isTrue("no"), isTrue("yes"), isTrue(0), isTrue("x")], [false, true, false, true]);
});

test("dates in the organisation's time zone", () => {
  assert.equal(run("=today()"), "2026-11-26");
  assert.equal(run("=now()"), "2026-11-26T08:30");
  assert.equal(run("=addDays(today(), 3)"), "2026-11-29");
  assert.equal(run("=addHours(now(), 16)"), "2026-11-27T00:30", "past midnight it is the next day");
  assert.equal(run("=addMinutes(now(), 45)"), "2026-11-26T09:15");
  assert.equal(run('=diffDays("2026-11-20", today())'), 6);
  assert.equal(run('=formatDate(now(), "yyyy-MM-dd HH:mm")'), "2026-11-26 08:30");
  assert.equal(run('=formatDate(today(), "EEEE d MMMM yyyy")'), "Thursday 26 November 2026");
  assert.equal(run("=dayOfWeek(today())"), "Thursday");
});

test("what can't be worked out says why; nothing outside the work can be reached", () => {
  assert.throws(() => run("=1 / 0"), /Division by zero/);
  assert.throws(() => run("={Nobody} + 1"), /No step captures “\{Nobody\}”/);
  assert.throws(() => run("=foo(1)"), /There is no function “foo”/);
  assert.throws(() => run('=constructor.constructor("return process")()'), (error) => error.status === 400);
  assert.throws(() => run("=process.exit(1)"), (error) => error.status === 400);
  assert.throws(() => run(`=${Array.from({ length: 51 }, () => "abs(1)").join(" + ")}`), /at most 50 function calls/);
  assert.equal(checkExpression("=1 + 1"), null);
  assert.match(checkExpression("=round(1,"), /ends too early/);
  assert.match(checkExpression(`=${"1+".repeat(MAX_LENGTH)}1`), /at most 500 characters/);
  assert.match(checkExpression('="unterminated'), /no closing/);
});
