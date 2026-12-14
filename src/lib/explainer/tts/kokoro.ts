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
import phonemizer
from kokoro_onnx import Kokoro
model, bank, output, voice, speed = sys.argv[1:]
engine = Kokoro(model, bank)
lang = "en-gb" if voice.startswith("b") else "en-us"
marks = []
for index, sentence in enumerate(json.load(sys.stdin)):
    # Preserve contextual pronunciation when each spoken word has one phoneme group.
    # Numbers, acronyms and identifiers can expand. In that case build explicit spans
    # before inference, still synthesizing the entire sentence in a single pass.
    words = sentence.split()
    groups = engine.tokenizer.phonemize(sentence, lang).split()
    if len(groups) != len(words):
        chunks = phonemizer.phonemize(words, lang, preserve_punctuation=True,
                                       with_stress=True, preserve_empty_lines=True)
        groups = [" ".join(engine.tokenizer.known(c).split()) for c in chunks]
    phones = " ".join(groups)
    audio, rate, timings = engine.create_timed(phones, voice=voice, speed=float(speed), lang=lang, is_phonemes=True)
    # The batched tokenizer may drop whitespace at a batch boundary. Do not guess
    # a boundary if any other phoneme is missing or the graph supplies no durations.
    spans = []
    events = [m for m in timings if not m.phoneme.isspace()]
    if "".join(m.phoneme for m in events) == phones.replace(" ", ""):
        cursor = 0
        for group in groups:
            end = cursor + len(group.replace(" ", ""))
            speech = [m for m in events[cursor:end] if m.end > m.start and m.phoneme not in ".,!?;:…—"]
            cursor = end
            if not speech:
                spans = []
                break
            spans.append([speech[0].start * 1000, speech[-1].end * 1000])
    marks.append(spans)
    if rate != 24000 or not audio.size or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.001:
        raise ValueError("Invalid audio from Kokoro")
    with wave.open(str(Path(output) / f"s{index}-raw.wav"), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
print(json.dumps(marks))
`;

export class KokoroProvider implements TTSProvider {
  readonly id = "kokoro";
  readonly label = "Kokoro neural voice";
  readonly defaultVoice = "af_heart";
  readonly usdPerMillionChars = 0;
  readonly capabilities = { supportsWordTimings: true, supportsSentenceTimings: true, supportsStreaming: false, supportsLocalInference: true, supportsVoiceClone: false, charLimit: 5000 };

  async unavailableReason(): Promise<string | null> {
    const cfg = paths();
    if (!Object.values(cfg).every(file => fs.existsSync(/*turbopackIgnore: true*/ file))) return "Run npm run kokoro:setup to install the Kokoro model and voices.";
    try {
      const probe = await run(cfg.python, ["-I", "-c", "import sys; from kokoro_onnx import Kokoro; sys.exit(0 if Kokoro(sys.argv[1], sys.argv[2]).has_timings else 2)", cfg.model, cfg.voices], { timeoutMs: 15000 });
      if (probe.code === 0) return null;
      if (probe.code === 2) return "Run npm run kokoro:setup to upgrade Kokoro for word timing.";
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
    const r = await run(python, ["-I", "-X", "utf8", "-c", synth, model, voices, req.workDir, voice, String(req.speed ?? 1)],
      { input: Buffer.from(JSON.stringify(sentences)), timeoutMs: explainerConfig().ttsTimeoutMs, signal: req.signal });
    if (r.code !== 0) throw new TTSError("Kokoro could not synthesize this section. Check the voice and run npm run kokoro:setup -- --check.", this.id, false);
    const marks = JSON.parse(r.stdout.toString("utf8")) as number[][][];
    return synthesizeBySentence(req, this.id, null, { model: "kokoro-v1.0", export: "model-files-v1.1", voice }, marks);
  }
}
