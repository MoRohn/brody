/** Install a private CPU runtime and the two pinned Kokoro assets. Never runs on a page visit. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const win = process.platform === "win32";
const base = win ? process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local") : path.join(homedir(), ".local", "share");
const root = path.resolve(process.env.BRODY_KOKORO_DIR || path.join(base, "brody", "kokoro"));
const venv = path.join(root, "venv");
const python = path.join(venv, win ? "Scripts/python.exe" : "bin/python");
const files = {
  "kokoro-v1.0.onnx": "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a",
  "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
};
const check = process.argv.includes("--check");
function run(bin, args) {
  const r = spawnSync(bin, args, { stdio: "inherit", shell: false });
  if (r.status !== 0) throw new Error(r.error?.message || `${bin} failed. Install uv or Python 3.10–3.13 and retry.`);
}
async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function install() {
  if (!check) {
    mkdirSync(root, { recursive: true });
    const uv = !process.env.KOKORO_PYTHON && spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0;
    if (!existsSync(python)) {
      if (uv) run("uv", ["venv", "--python", "3.12", venv]);
      else run(process.env.KOKORO_PYTHON || (win ? "py" : "python3"), ["-m", "venv", venv]);
    }
    const pkg = "kokoro-onnx==0.6.1";
    if (uv) run("uv", ["pip", "install", "--python", python, pkg]);
    else run(python, ["-m", "pip", "install", pkg]);
  }
  for (const [name, expected] of Object.entries(files)) {
    const target = path.join(root, name);
    if (existsSync(target) && await digest(target) === expected) continue;
    if (check) throw new Error(`Missing or invalid ${name}. Run npm run kokoro:setup.`);
    const temp = target + "." + process.pid + ".part";
    try {
      console.log(`Fetching ${name}…`);
      const response = await fetch(`https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/${name}`, { signal: AbortSignal.timeout(600000) });
      if (!response.ok || !response.body) throw new Error(`Could not download ${name} (HTTP ${response.status}).`);
      await pipeline(response.body, createWriteStream(temp, { flags: "wx" }));
      if (await digest(temp) !== expected) throw new Error(`Checksum mismatch for ${name}.`);
      renameSync(temp, target);
    } finally { rmSync(temp, { force: true }); }
  }
  run(python, ["-I", "-c", `import sys, numpy as np
from kokoro_onnx import Kokoro
model = Kokoro(sys.argv[1], sys.argv[2])
audio, rate, marks = model.create_timed("Here is the first example.", voice="af_heart", lang="en-us")
if not marks or not any(m.end > m.start > 0 for m in marks):
    raise RuntimeError("This Kokoro export lacks phoneme durations. Run npm run kokoro:setup.")
if rate != 24000 or len(audio) < 4800 or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.01:
    raise RuntimeError("Kokoro did not return audible speech.")
print("Kokoro ready. Heart, 24 kHz, %.2f seconds of speech with phoneme durations." % (len(audio) / rate))`, ...Object.keys(files).map(name => path.join(root, name))]);
}
install().catch(error => { console.error(error.message); process.exitCode = 1; });
