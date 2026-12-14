#!/usr/bin/env node
/**
 * Independent check of the public benchmark's expected values. Use integer
 * ratios and closed-form curves, separate from Brody's floating-point model.
 * Inputs are literal numeric examples only. No subject code or test is loaded.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
const root = process.argv[2];
if (!root) throw Error("Supply the directory containing the date and ease clones.");
function blob(repo, revision, file) {
  return execFileSync(
    "git",
    ["--no-replace-objects", "-C", resolve(root, repo), "cat-file", "blob", revision + ":" + file],
    { encoding: "utf8", maxBuffer: 100_000 },
  );
}
const ratios = {
  daysToWeeks: [1, 7],
  hoursToMilliseconds: [3600000, 1],
  hoursToMinutes: [60, 1],
  hoursToSeconds: [3600, 1],
  millisecondsToHours: [1, 3600000],
  millisecondsToMinutes: [1, 60000],
  millisecondsToSeconds: [1, 1000],
  minutesToHours: [1, 60],
  minutesToMilliseconds: [60000, 1],
  minutesToSeconds: [60, 1],
  monthsToQuarters: [1, 3],
  monthsToYears: [1, 12],
  quartersToMonths: [3, 1],
  quartersToYears: [1, 4],
  secondsToHours: [1, 3600],
  secondsToMilliseconds: [1000, 1],
  secondsToMinutes: [1, 60],
  weeksToDays: [7, 1],
  yearsToDays: [3652425, 10000],
  yearsToMonths: [12, 1],
  yearsToQuarters: [4, 1],
};
function ratio(raw) {
  const [whole, fraction = ""] = raw.replaceAll("_", "").split(".");
  return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
}
function checkTime(revision, functions) {
  let count = 0;
  for (const [name, [top, bottom]] of Object.entries(functions)) {
    const tests = blob("date", revision, "src/" + name + "/test.ts");
    const matches = tests.matchAll(/^\s*expect\((\w+)\((-?[\d._]+)\)\)\.toBe\((-?[\d._]+)\);/gm);
    const before = count;
    for (const [, symbol, input, expected] of matches) {
      if (symbol !== name) continue;
      const [n, d] = ratio(input);
      const value = (n * BigInt(top)) / (d * BigInt(bottom));
      assert(Object.is(Number(value), Number(expected.replaceAll("_", ""))), name + "(" + input + ")");
      count++;
    }
    assert(count > before, "No numeric assertion for " + name);
  }
  return count;
}
const time = checkTime("313b902b9a72c64501074db9bc2b9897d2db5140", ratios);
assert.equal(time, 171);
let curves = 0;
for (const [name, power] of [
  ["cubic", 3n],
  ["quad", 2n],
]) {
  const tests = blob("ease", "a0919680efc6f8e667275ba1d6330bf6a4cc9301", "test/" + name + "-test.js");
  for (const [, input, expected] of tests.matchAll(/^\s*assert\.strictEqual\(ease\w+In\(([\d.]+)\),\s*([\d.]+)\);/gm)) {
    const [x, d] = ratio(input),
      [y, e] = ratio(expected);
    assert.equal(x ** power * e, y * d ** power);
    curves++;
  }
}
assert.equal(curves, 4);
for (const revision of ["5068cfb94ca177ef9c0f92588436f9aa57fdc18b", "882ced61c692c7c4a79eaaec6eb07cb9c8c9195b"])
  assert.equal(checkTime(revision, { daysToWeeks: ratios.daysToWeeks }), 16);
console.log(
  `PASS  ${time} time conversions and ${curves} easing endpoints. Both historical revisions specify the same 16 day-to-week outcomes.`,
);
