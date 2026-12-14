import { beforeAll, describe, expect, it } from "vitest";
import { validateSpec } from "@/lib/explainer/spec";
import { projectStory } from "@/lib/explainer/project-story";
import type { DocReport } from "@/lib/docs/types";
import { createExplanation } from "@/lib/explainer";
import { createSchema } from "@/lib/explainer/schemas";
import { planDeterministic, planNarration } from "@/lib/explainer/narrate";
import { deckSlides, exportDeck } from "@/lib/deck";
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
