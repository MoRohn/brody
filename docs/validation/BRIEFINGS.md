# Project explainers and decision briefs

This page records the first release of tiered explainers. [The follow-up validation](KOKORO.md) covers the timed Kokoro model and all six public repository and tier combinations. The linked site sample now uses the new model.

Measured on December 14, 2026 against [4d7f353](https://github.com/MoRohn/brody/commit/4d7f3531c94f1960fbdaa19ff47cd62ea0f057b4). [Watch the sample](https://morohn.github.io/brody/#explainer) or [set up Kokoro](../EXPLAINER.md#kokoro-neural-speech).

## What changed

The previous Explainers page listed saved work. An answer in Ask and the separate System Explanation controls could start an explainer. The new project page also starts directly from the saved analysis. Previewing a tier saves its own cited story without creating a question, sending an AI request or queuing video.

The following counts are in **Quick brief / Guided tour / Deep dive** order. The baseline used the same whole-system story with three video duration settings. The new version selects material at preview time.

| Project | Body chapters before | Body chapters after | Script words before | Script words after |
| --- | --- | --- | --- | --- |
| Sample shop | 2 / 2 / 2 | 4 / 6 / 9 | 86 / 98 / 98 | 91 / 146 / 258 |
| date-fns | 2 / 2 / 2 | 3 / 5 / 7 | 61 / 61 / 61 | 71 / 117 / 156 |
| D3 Ease | 2 / 2 / 2 | 3 / 5 / 6 | 31 / 31 / 31 | 59 / 103 / 120 |

Counts measure scope. In the shop, the viewer can compare `toCents(1.99)` with the expected 199 and follow the route through the order service to pricing. D3 Ease illustrates a different case. Without a supported call chain, Brody compares checked examples for `cubicIn` and `quadIn`. The test results cover only the supported inputs.

Each baseline deck contained 14 slides. The full deck remains available. For each project the new decision brief exported five HTML slides, five PDF pages and five PowerPoint slides with five notes pages. Counts were checked in the exported files. We inspected the shop decision slide in the HTML presenter. We did not review the files in desktop PowerPoint. [See the slide](../screenshots/decision-brief.png).

## Live narration and video

The three public repository runs used Anthropic `claude-haiku-4-5-20251001` for guiding questions, one request per video. The sample shop ran entirely offline. All four jobs used the HTML renderer and automatic local voice selection. Each manifest identified Kokoro Heart (`af_heart`). FFprobe confirmed 1280 × 720 H.264 video and AAC audio of equal duration.

| Project | Tier | Seconds | Model requests | Media checks |
| --- | --- | ---: | ---: | --- |
| Sample shop | Quick brief | 48.9 | 0 | 27 pass, 1 warning |
| D3 Ease | Quick brief | 27.0 | 1 | 27 pass, 1 warning |
| date-fns | Guided tour | 67.7 | 1 | 27 pass, 1 warning |
| D3 Ease | Deep dive | 65.5 | 1 | 27 pass, 1 warning |

Every warning concerns timing precision. Kokoro measures sentences and Brody estimates word positions within them. Both D3 videos ran short of their target ranges. The deeper story has more evidence and avoids padding. No listening panel or comparative voice score was used.

During testing, a Deep dive exposed rounded cues with zero duration and a blank transition. We replayed the original timings after fixing both issues. A transcript review also caught unsupported claims about animation ranges and production dependencies that passed media validation. Project narration now preserves the factual script and restricts generated text to questions, with a fallback for rejected questions. Review the actual transcript for meaning before presenting.

## Method

* Analyze the bundled `fixtures/sample-shop` and clean archives of [date-fns v4.1.0](https://github.com/date-fns/date-fns/tree/313b902b9a72c64501074db9bc2b9897d2db5140) and [D3 Ease v3.0.1](https://github.com/d3/d3-ease/tree/a0919680efc6f8e667275ba1d6330bf6a4cc9301) with the test helper in a fresh database per project. Imported code was never executed.
* Disable AI for analysis, preview and the before/after counts. For each tier call `createExplanation` with `source: {kind: "system"}`. Count body sections and whitespace-separated words across the entire `planDeterministic` script before speech fitting. Export the three deck formats with `brief: true` on the new version.
* For separate live runs use the public project names, enable the model only after preview, request local speech with no named provider, then inspect each job's plan, manifest, validation report, transcript and MP4. The provider may return different questions on another run.
* Regression tests are in [briefings](../../tests/briefings.test.ts), [voice routing](../../tests/explainer-voices.test.ts), [explainer browser flows](../../e2e/explainer.spec.ts) and [deck browser flows](../../e2e/deck.spec.ts). Run `npm run kokoro:setup` and `npm run validate`. Set `REQUIRE_KOKORO=1` to make the real voice test mandatory. The normal suite does not send paid AI requests.
