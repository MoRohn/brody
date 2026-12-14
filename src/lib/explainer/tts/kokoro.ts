import fs from "node:fs";
import path from "node:path";
import { explainerConfig } from "../config";
import { run } from "../media";
import { splitSentences } from "../speech";
import { synthesizeBySentence } from "./piper";
import { TTSError, type TTSProvider, type TTSRequest, type TTSResult } from "./types";

const paths = () => {
  const root = explainerConfig().kokoroDir;
  return {
    python: path.join(root, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"),
    model: path.join(root, "kokoro-v1.0.onnx"),
    voices: path.join(root, "voices-v1.0.bin"),
  };
};

// One ONNX session per section. Text is data on stdin, never interpolated into code or process arguments.
const synth = `import json, sys, wave
from pathlib import Path
import numpy as np
from kokoro_onnx import Kokoro
model, bank, output, voice = sys.argv[1:]
engine = Kokoro(model, bank)
for index, sentence in enumerate(json.load(sys.stdin)):
    audio, rate = engine.create(sentence, voice=voice, speed=1.0, lang="en-gb" if voice.startswith("b") else "en-us")
    if rate != 24000 or not audio.size or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.001:
        raise ValueError("Invalid audio from Kokoro")
    with wave.open(str(Path(output) / f"s{index}-raw.wav"), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
`;

export class KokoroProvider implements TTSProvider {
  readonly id = "kokoro";
  readonly label = "Kokoro neural voice";
  readonly defaultVoice = "af_heart";
  readonly usdPerMillionChars = 0;
  readonly capabilities = { supportsWordTimings: false, supportsSentenceTimings: true, supportsStreaming: false, supportsLocalInference: true, supportsVoiceClone: false, charLimit: 5000 };

  async unavailableReason(): Promise<string | null> {
    const cfg = paths();
    if (!Object.values(cfg).every(file => fs.existsSync(/*turbopackIgnore: true*/ file))) return "Run npm run kokoro:setup to install the Kokoro model and voices.";
    try {
      const probe = await run(cfg.python, ["-I", "-c", "from kokoro_onnx import Kokoro"], { timeoutMs: 15000 });
      if (probe.code === 0) return null;
    } catch { /* Give a recovery command without leaking paths. */ }
    return "Kokoro could not start. Run npm run kokoro:setup to repair the runtime.";
  }

  async synthesize(req: TTSRequest): Promise<TTSResult> {
    const { python, model, voices } = paths();
    const voice = req.voice || this.defaultVoice;
    if (!/^[ab][fm]_[a-z]+$/.test(voice)) throw new TTSError("Choose an English Kokoro voice.", this.id, false);
    const sentences = splitSentences(req.text);
    if (!sentences.length) throw new TTSError("No sentences to narrate.", this.id, false);
    fs.mkdirSync(req.workDir, { recursive: true });
    const r = await run(python, ["-I", "-X", "utf8", "-c", synth, model, voices, req.workDir, voice],
      { input: Buffer.from(JSON.stringify(sentences)), timeoutMs: explainerConfig().ttsTimeoutMs, signal: req.signal });
    if (r.code !== 0) throw new TTSError("Kokoro could not synthesize this section. Check the voice and run npm run kokoro:setup -- --check.", this.id, false);
    return synthesizeBySentence(req, this.id, null, { model: "kokoro-v1.0", voice });
  }
}
