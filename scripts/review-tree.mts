/** Offline coverage probe. Only reads pinned blobs. Never check out or import repository code. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { freshDb } from "../tests/helpers/index";
import { normalizeFiles } from "../src/lib/ingest/normalize";
import { createProject } from "../src/lib/ingest/store";
import { loadProjectFiles } from "../src/lib/graph/build";
import { exampleDecisions } from "../src/lib/review/examples";
import { closeDatabase } from "../src/lib/db/client";

const root = process.argv[2];
if (!root) throw Error("Supply the parent directory of the date and ease clones.");
for (const [repo, rev] of Object.entries({
  date: "313b902b9a72c64501074db9bc2b9897d2db5140",
  ease: "a0919680efc6f8e667275ba1d6330bf6a4cc9301",
})) {
  const git = (args: string[], input?: string) =>
    execFileSync("git", ["--no-replace-objects", "-C", path.resolve(root, repo), ...args], {
      maxBuffer: 64 * 1024 * 1024,
      input,
    });
  const names = git(["ls-tree", "-rz", "--name-only", rev])
    .toString()
    .split("\0")
    .filter((n) => /\.[cm]?[tj]s$/.test(n) && !n.includes("\n"));
  const blobs = git(["cat-file", "--batch"], names.map((n) => rev + ":" + n + "\n").join(""));
  let offset = 0;
  const inputs = names.map((name) => {
    const start = blobs.indexOf(10, offset) + 1;
    const header = blobs
      .subarray(offset, start - 1)
      .toString()
      .split(" ");
    if (header[1] !== "blob") throw Error("Unexpected git object");
    offset = start + Number(header[2]) + 1;
    return { path: name, content: blobs.subarray(start, offset - 1) };
  });
  freshDb();
  const { files, stats } = normalizeFiles(inputs);
  const { projectId } = createProject({ type: "folder", name: repo }, files, stats);
  const rows = loadProjectFiles(projectId).filter((f) => !f.isExcluded);
  const started = performance.now();
  const decisions = exampleDecisions({ filesByPath: new Map(rows.map((f) => [f.path, f])), rels: [], symbols: [] });
  console.log(
    JSON.stringify({
      repo,
      files: inputs.length,
      included: rows.length,
      tests: rows.filter((f) => f.isTest).length,
      ms: Math.round(performance.now() - started),
      decisions: decisions.map((r) => ({ path: r.filePath, verdict: r.investigation?.verdict, detail: r.whatHappens })),
    }),
  );
}
closeDatabase();
