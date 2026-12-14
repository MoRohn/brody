import { beforeAll, describe, expect, it } from "vitest";
import { validateSpec } from "@/lib/explainer/spec";
import { projectStory } from "@/lib/explainer/project-story";
import type { DocReport } from "@/lib/docs/types";
import { createExplanation } from "@/lib/explainer";
import { createSchema } from "@/lib/explainer/schemas";
import { fittingSpeed, planDeterministic, planNarration } from "@/lib/explainer/narrate";
import { deckSlides, exportDeck } from "@/lib/deck";
import { videoSpec } from "@/lib/explainer/compile";
import { DURATION_WINDOWS } from "@/lib/explainer/router";
import { validateDuration } from "@/lib/explainer/validate";
import { slideText } from "@/lib/deck/scene";
import { analyze, fixtureFiles, freshDb, MockProvider, setAIProvider } from "./helpers";

let projectId: string;
let docs: DocReport;
beforeAll(async () => {
  freshDb();
  const result = await analyze(fixtureFiles(), "sample-shop");
  projectId = result.projectId;
  docs = result.project.analysis!.docs as DocReport;
});

describe("project briefings without an Ask answer", () => {
  it("builds distinct grounded stories, and reopens each tier independently", async () => {
    const ids = new Set<string>();
    let prior = 0;
    const input = { projectId, source: { kind: "system" as const }, useAI: false };
    for (const tier of ["quick", "standard", "deep"] as const) {
      const { explanation: e } = await createExplanation({ ...input, tier });
      expect(validateSpec(e.spec).ok).toBe(true);
      expect(e.spec.examples[0].description).toBe("The test expects 199 from toCents(1.99).");
      expect(e.spec.codeReferences?.[0].path).toBe("src/utils/pricing.ts");
      expect(e.router.suggestedDuration).toBe(tier);
      expect(e.clear.sections.length).toBeGreaterThan(prior);
      prior = e.clear.sections.length;
      ids.add(e.id);
      const text = e.clear.sections.flatMap(s => s.paragraphs);
      expect(text.every(p => p.sourceIds.length && p.sourceIds.every(id => e.spec.sources.some(s => s.id === id && s.path)))).toBe(true);
      expect(new Set(text.map(p => p.text)).size).toBe(text.length);
      expect(e.spec.processes[0].steps.every(s => s.claimIds.length)).toBe(true);
      const plan = planDeterministic(e.spec, { duration: tier, audience: e.audience, style: "brody" });
      expect(plan.sections.some(s => s.visualIntent.layout === "process")).toBe(true);
      expect(plan.sections.map(s => s.title)).not.toContain("The fix");
      if (tier === "deep") expect(plan.sections.some(s => s.visualIntent.layout === "code")).toBe(true);
    }
    expect(ids.size).toBe(3);
    expect((await createExplanation({ ...input, tier: "quick" })).created).toBe(false);
    expect(ids.has((await createExplanation(input)).explanation.id)).toBe(false);
  });

  it("rebuilds the selected video tier without changing the preview or mixing snapshots", async () => {
    const { explanation } = await createExplanation({ projectId, source: { kind: "system" }, tier: "quick" });
    const preview = explanation.spec;
    const deeper = await videoSpec(preview, "deep");
    expect(deeper.id).toBe(preview.id);
    expect(deeper.sourceRunId).toMatch(/^system:deep:/);
    expect(deeper.narrative.sections.length).toBeGreaterThan(preview.narrative.sections.length);
    expect(validateSpec(deeper).ok).toBe(true);
    expect(await videoSpec(preview, "quick")).toBe(preview);
    const stale = { ...preview, sourceRunId: "system:quick:v2:1" };
    expect(await videoSpec(stale, "deep")).toBe(stale);
  });

  it.each([
    ["quick", 30000, 60000], ["standard", 60000, 180000], ["deep", 180000, 600000],
  ] as const)("checks both advertised boundaries for %s against the audio", (mode, minMs, maxMs) => {
    const target = { mode, ...DURATION_WINDOWS[mode] };
    expect(validateDuration(target, minMs - 1).status).toBe("warn");
    expect(validateDuration(target, minMs).status).toBe("pass");
    expect(validateDuration(target, maxMs).status).toBe("pass");
    expect(validateDuration(target, maxMs + 1).status).toBe("warn");
    expect(fittingSpeed(target, minMs, minMs)).toBeUndefined();
    expect(fittingSpeed(target, minMs / 2, minMs / 2)).toBeUndefined();
    expect(fittingSpeed(target, minMs * 0.95, minMs * 0.9)).toBeCloseTo(0.923, 3);
    expect(fittingSpeed(target, maxMs * 1.03, maxMs)).toBeGreaterThan(1);
  });

  it("re-measures a near miss from the last rate and stops at the natural speech bounds", () => {
    const target = { mode: "quick" as const, minMs: 30000, maxMs: 60000 };
    const first = fittingSpeed(target, 28567, 26900);
    expect(first).toBeCloseTo(0.925, 3);
    expect(fittingSpeed(target, 29900, 28200, first)).toBe(0.9);
    expect(fittingSpeed(target, 29900, 28200, 0.9)).toBeUndefined();
    expect(fittingSpeed(target, 60100, 58000, 1.1)).toBeUndefined();
  });

  it("uses live questions without accepting invented runtime facts or losing checked examples", async () => {
    const { explanation: e } = await createExplanation({ projectId, source: { kind: "system" }, tier: "deep", useAI: false });
    const example = e.spec.narrative.sections.find(s => s.title === "A worked example")!;
    setAIProvider(new MockProvider(() => ({ sections: [
      { id: "hook", narration: "What happens in the first test?", beats: [] },
      { id: example.id, narration: "Which value does the test expect?", beats: [] },
      { id: "n1", narration: "Every input falls between zero and one.", beats: [] },
      { id: "outro", narration: "How does the actual result differ from the expected value?", beats: [] },
    ] })));
    try {
      const { plan } = await planNarration(e.spec, { duration: "deep", audience: e.audience, style: "brody" });
      expect(plan.sections[0].narration).toBe("What happens in the first test?");
      expect(plan.sections.find(s => s.id === example.id)?.narration).toContain("Which value does the test expect? The test expects 199");
      expect(plan.sections.map(s => s.narration).join(" ")).not.toMatch(/actual result differ|Every input/);
      expect(plan.rejected.some(r => r.sectionId === "outro")).toBe(true);
    } finally { setAIProvider(null); }
  });

  it("does not invent a call chain from a list of entry points", () => {
    const fallback = { ...docs, runtimeFlow: { ...docs.runtimeFlow, narrative: [] } };
    const story = projectStory(fallback, [], "deep", "shop");
    expect(story.steps).toEqual([]);
    expect(story.chapters?.some(c => c.visual === "process")).toBe(false);
  });

  it("rejects misspelled tiers and accepts a system request with no question ID", () => {
    const input = { projectId, source: { kind: "system" } };
    expect(createSchema.parse({ ...input, tier: "deep" }).tier).toBe("deep");
    expect(createSchema.safeParse({ ...input, tier: "other" }).success).toBe(false);
  });

  it("builds a short decision deck with traceable next steps and its own export cache", async () => {
    const full = await exportDeck(projectId, "html");
    const brief = deckSlides(projectId, { brief: true });
    expect(brief.slides.length).toBe(5);
    const decision = brief.slides.find(s => s.id === "decision")!;
    expect(slideText(decision).join(" ")).toContain("SEC-001");
    expect(decision.notes).toMatch(/verify/i);
    expect(decision.ref).toMatch(/^\u00a7/);
    const file = await exportDeck(projectId, "html", { brief: true });
    expect(file.body).not.toEqual(full.body);
    expect(file.body).toContain(decision.title);
    expect((await exportDeck(projectId, "html")).body).toEqual(full.body);
  });
});
