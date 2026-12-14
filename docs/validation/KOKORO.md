# Kokoro word timing and tier lengths

December 14, 2026 · [Measurements and video hashes](kokoro-timing.json) · [Voice setup](../EXPLAINER.md#kokoro-neural-speech)

All six combinations met the advertised length and reported provider word timing in two live runs. The repeat used the final duration correction logic. At [the baseline](https://github.com/MoRohn/brody/commit/b765152759659c3aeca06bc2e326a3d373c83b77), two of six met the range and all six used sentence timing.

| Repository | Tier | Range | Before | First pass | Repeat | Words, repeat | Beats, repeat |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| date-fns | Quick brief | 30–60 s | 36.6 s | 39.6 s | 38.4 s | 75 | 8 |
| date-fns | Guided tour | 60–180 s | 67.7 s | 83.6 s | 82.9 s | 156 | 18 |
| date-fns | Deep dive | 180–600 s | 93.6 s | 237.2 s | 225.5 s | 498 | 53 |
| D3 Ease | Quick brief | 30–60 s | 27.0 s | 33.8 s | 35.1 s | 79 | 10 |
| D3 Ease | Guided tour | 60–180 s | 56.0 s | 79.4 s | 82.0 s | 177 | 21 |
| D3 Ease | Deep dive | 180–600 s | 65.5 s | 194.7 s | 193.9 s | 451 | 49 |

## What the viewer sees

* In D3 Ease, the cubic and quadratic functions agree at zero and one. The walkthrough derives different values at 0.5 from the two return expressions. It distinguishes the calculation from assertions Brody verified in tests.
* In date-fns, the walkthrough follows the division in `daysToWeeks`, explains truncation toward zero and asks what changes for negative arguments. The longer version also compares two contracts and traces a dependency.
* The original model returned audio only. The [new export](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) also returns phoneme durations. Brody maps those to spoken words, then to display tokens such as `daysToWeeks(7)`. During development a standalone dash caused a sentence fallback. Keeping the dash with its preceding caption fixed that case.

## How we checked

1. Use clean archives of [date-fns v4.1.0](https://github.com/date-fns/date-fns/tree/313b902b9a72c64501074db9bc2b9897d2db5140) and [D3 Ease v3.0.1](https://github.com/d3/d3-ease/tree/a0919680efc6f8e667275ba1d6330bf6a4cc9301). Run Brody's `analyze` helper with `freshDb()`, then `createExplanation` with a system source and each tier. Analysis and preview use no provider. Imported code never runs.
2. Enable live Anthropic `claude-haiku-4-5-20251001` only for narration. Enqueue each video with its tier, local speech, automatic voice selection and HTML rendering. The baseline includes the three [previous measurements](BRIEFINGS.md) and three additional renders on the same revision to complete the matrix. Each baseline and final job logged one provider call. The two sets of six new calls totaled an estimated $0.02225 at Brody's recorded rates, excluding baseline and development runs. The grounding checks rejected four suggested questions in the first pass and five in the repeat.
3. Confirm every final job is ready, every plan has AI origin and every manifest records Kokoro Heart. Inspect the actual section, beat and word files. All 94 sections across both passes reported provider word timing. All 2,890 word intervals were positive, in bounds and non-overlapping. None of the 319 visual beats needed sentence fallback. FFprobe confirmed H.264 and AAC streams within 1 ms of the recorded durations.
4. Baseline validation reported 27 passes and one timing warning per video. The final version adds `duration.target` and passed 29 checks per video with zero warnings. Check `npm run kokoro:setup -- --check` and run `npm run validate` with `REQUIRE_KOKORO=1` for the local regression suite. Normal tests do not send paid requests.

## Tests at the duration boundary

A separate offline sample-shop check removed two chapters from the Quick brief. The first synthesis ran 28.60 seconds. A native Kokoro rate of 0.926 produced 29.90 seconds. A second pass at 0.9 produced 30.27 seconds with new word timings. A more severe edit left 18.73 seconds of material. Brody kept that version short and displayed a duration warning. Neither stress test is included in the six repository measurements.

We also switched a Quick brief preview to a Guided tour in the production app. The new version used Emma, ran 95.63 seconds and reported provider word timing. The player loaded the caption and chapter tracks.

## Limits

Model timestamps describe how Kokoro scheduled the phonemes. This is a coverage and consistency check, without independent human labeling of acoustic boundaries. A different source snapshot, voice or generated question can change the runtime. The player reports an out-of-range result if the available evidence and bounded rate adjustment cannot meet the requested length. Brody retains a clearly labeled sentence fallback for unusable timing data.
