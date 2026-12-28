import { diffComm } from "node-diff3";

/** What a page shows of a change from one text to another: [" ", "-" or "+", line], with "…" for lines that stay the same. null is a file that isn't there. */
export function diff([before, after]) {
  const was = before === null ? [] : before.split("\n"),
    now = after === null ? [] : after.split("\n");
  // Comparing takes much longer for long files, and someone else may have chosen how long this one is.
  const parts = was.length + now.length > 6000 ? [{ buffer1: was, buffer2: now }] : diffComm(was, now),
    shown = [];
  parts.forEach(({ common, buffer1, buffer2 }, i) => {
    if (!common) return void shown.push(...buffer1.map((line) => ["-", line]), ...buffer2.map((line) => ["+", line]));
    const start = i ? common.slice(0, 3) : [],
      end = i < parts.length - 1 ? common.slice(Math.max(start.length, common.length - 3)) : [];
    const left = common.length - start.length - end.length;
    shown.push(...start.map((line) => [" ", line]), ...(left ? [["…", `${left} ${left === 1 ? "line" : "lines"} the same`]] : []), ...end.map((line) => [" ", line]));
  });
  return shown;
}
