"use client";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ExplainerPanel } from "@/components/explainer/panel";
import { Chip, ErrorBox, Loading } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { api, useApi } from "@/lib/client";
import { openExplanation, errorText } from "@/components/explainer/hooks";
import type { DurationMode, ModeRecommendation } from "@/lib/explainer/types";

interface Row { id: string; sourceRunId: string; title: string; audience: string; router: ModeRecommendation; ready: { id: string; urls: Record<string, string | string[]>; durationMs?: number } | null; latest: { id: string; status: string } | null; updatedAt: number }
interface SetupInfo { ffmpeg: string | null; ffmpegProblem: string | null; venv: string; autoSetup: { run: boolean; reason: string }; setup: { state: string; outcome?: string; message?: string; log: string[]; trigger?: string } }
interface Settings { tools: SetupInfo; saved: Record<string, string>; effective: { execution: string; privacy: string; ttsProvider: string; renderer: string }; options: { execution: string[]; privacy: string[]; ttsProviders: string[] }; voices: { id: string; label: string; local: boolean; wordTimings: boolean; available: boolean; reason: string | null }[]; renderers: { id: string; label: string; available: boolean; reason: string | null }[] }

const SOURCE_LABEL: Record<string, string> = { question: "Ask answer", file: "File", area: "Functional area", module: "Folder", finding: "Finding", system: "Whole system" };
const EXEC: Record<string, string> = { local: "Local only: narration never leaves this machine", hybrid: "Hybrid: local voices first, cloud voices only when allowed", cloud: "Cloud: use a configured cloud voice when privacy allows" };
const PRIVACY: Record<string, string> = { "local-only": "Never send narration to a cloud service", ask: "Ask each time (a checkbox on the video form)", allow: "Allow configured cloud voices; secrets are always removed" };

function ToolsSetup({ tools, onChange }: { tools: SetupInfo; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const running = tools.setup.state === "checking" || tools.setup.state === "installing";
  const start = async () => { setBusy(true); setErr(""); try { await api("/api/explainer/setup", { method: "POST", body: "{}" }); onChange(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return (
    <div className="space-y-1.5 rounded-xl border border-line p-3" data-testid="explainer-tools">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Tools</span>
        <Chip tone={tools.ffmpeg && !tools.ffmpegProblem ? "ok" : "danger"}>FFmpeg {tools.ffmpeg ?? "missing"}</Chip>
        {running ? <span className="flex items-center gap-1.5 text-muted"><span className="spinner text-[var(--accent)]" />{tools.setup.message}</span> : tools.setup.message && <span className="text-muted">{tools.setup.message}</span>}
        <button className="btn ml-auto py-0.5 text-xs" onClick={start} disabled={busy || running} aria-busy={busy || running} data-testid="explainer-setup-run"><Icon name="refresh" size={13} />{running ? "Setting up" : "Check and set up now"}</button>
      </div>
      {tools.ffmpegProblem && <p className="text-xs" role="status" style={{ color: "var(--crit)" }}>{tools.ffmpegProblem}</p>}
      <p className="text-xs text-muted">Brody checks these when it starts and installs Manim into <span className="mono">{tools.venv}</span> by itself when it is missing ({tools.autoSetup.run ? "automatic setup is on here" : `automatic setup is off here: ${tools.autoSetup.reason}`}). It never installs system packages.</p>
      {tools.setup.log.length > 0 && <details><summary className="cursor-pointer text-xs text-muted">Setup log</summary><pre className="max-h-48 overflow-auto text-[11.5px]">{tools.setup.log.join("\n")}</pre></details>}
      {err && <div role="alert" style={{ color: "var(--crit)" }}>{err}</div>}
    </div>
  );
}

function RoutingSettings() {
  const [poll, setPoll] = useState(false);
  const s = useApi<Settings>(`/api/explainer/settings${poll ? "?k=1" : ""}`, { pollMs: poll ? 2000 : undefined, stop: (d) => !["checking", "installing"].includes(d.tools.setup.state), keepPrevious: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (s.error) return <ErrorBox error={s.error} />;
  if (!s.data) return <Loading label="Checking voices and renderers" />;
  const d = s.data;
  const save = async (patch: Record<string, string | null>) => { setBusy(true); setErr(""); try { await api("/api/explainer/settings", { method: "PUT", body: JSON.stringify(patch) }); s.reload(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return (
    <div className="card space-y-3 p-4 text-[13px]" data-testid="explainer-settings">
      <div className="font-serif text-[16px] font-bold">Voice, privacy and rendering</div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1"><span className="h-label">Where narration is spoken</span>
          <select className="input" value={d.effective.execution} disabled={busy} onChange={(e) => save({ execution: e.target.value })}>{d.options.execution.map((x) => <option key={x} value={x}>{EXEC[x]}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1"><span className="h-label">Cloud voices and private code</span>
          <select className="input" value={d.effective.privacy} disabled={busy} onChange={(e) => save({ privacy: e.target.value })}>{d.options.privacy.map((x) => <option key={x} value={x}>{PRIVACY[x]}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1"><span className="h-label">Preferred voice</span>
          <select className="input" value={d.effective.ttsProvider} disabled={busy} onChange={(e) => save({ ttsProvider: e.target.value === "auto" ? null : e.target.value })}><option value="auto">Best available for the mode</option>{d.voices.map((v) => <option key={v.id} value={v.id} disabled={!v.available}>{v.label}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1"><span className="h-label">Animation engine</span>
          <select className="input" value={d.effective.renderer} disabled={busy} onChange={(e) => save({ renderer: e.target.value === "auto" ? null : e.target.value })}><option value="auto">Automatic per scene</option>{d.renderers.map((r) => <option key={r.id} value={r.id} disabled={!r.available}>{r.label}</option>)}</select>
        </label>
      </div>
      <ToolsSetup tools={d.tools} onChange={() => { setPoll(true); s.reload(); }} />
      <table className="tbl">
        <thead><tr><th>Voice</th><th>Runs</th><th>Timing</th><th>Status</th></tr></thead>
        <tbody>{d.voices.map((v) => <tr key={v.id}><td>{v.label}</td><td>{v.local ? "on this machine" : "cloud"}</td><td>{v.wordTimings ? "word-level, measured" : "sentence-level"}</td><td>{v.available ? <Chip tone="ok">available</Chip> : <span className="text-muted">{v.reason}</span>}</td></tr>)}
          {d.renderers.map((r) => <tr key={r.id}><td>{r.label}</td><td>on this machine</td><td>renderer</td><td>{r.available ? <Chip tone="ok">available</Chip> : <span className="text-muted">{r.reason}</span>}</td></tr>)}</tbody>
      </table>
      <p className="text-xs text-muted">API keys are read from the environment only and are never shown, stored here or sent to the browser.</p>
      {err && <div role="alert" style={{ color: "var(--crit)" }}>{err}</div>}
    </div>
  );
}

const TIERS = [
  { id: "quick", name: "Quick brief", time: "30–60 seconds", detail: "See the main task, a short trace and one question to check." },
  { id: "standard", name: "Guided tour", time: "1–3 minutes", detail: "Follow the work through the system, its data and outside services." },
  { id: "deep", name: "Deep dive", time: "3–10 minutes", detail: "Inspect the entry point, follow handoffs and examine tests and deployment clues." },
] as const;

function ProjectBriefing({ projectId, onOpen }: { projectId: string; onOpen: (id: string) => void }) {
  const [tier, setTier] = useState<DurationMode>("standard");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const explanation = await openExplanation(projectId, { kind: "system" }, undefined, tier);
      onOpen(explanation.id);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  };
  return (
    <section className="card space-y-3 p-4" aria-label="Create a project explainer">
      <fieldset disabled={busy}>
        <legend className="font-serif text-xl font-bold text-deep">How much detail do you want?</legend>
        <p className="mt-1 text-sm text-muted">Start with the saved analysis. Preview the story and its sources before deciding whether to make a video.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {TIERS.map((t) => (
            <label key={t.id} className={`cursor-pointer rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-[var(--accent)] ${tier === t.id ? "border-[var(--accent)] bg-panel2" : "border-line hover:bg-panel2"}`}>
              <span className="flex items-center gap-2 font-semibold">
                <input type="radio" name="tier" value={t.id} checked={tier === t.id} onChange={() => setTier(t.id)} className="accent-[var(--accent)]" />
                {t.name}
              </span>
              <span className="my-2 block text-xs font-semibold text-muted">{t.time}</span>
              <span className="block text-sm">{t.detail}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={create} data-testid="create-project-explainer"><Icon name="sparkle" size={16} />{busy ? "Preparing preview" : "Preview explainer"}</button>
        <p className="max-w-prose text-xs text-muted">The preview is saved locally. Video times are targets. Brody skips chapters that lack evidence.</p>
      </div>
      {error && <p role="alert" className="text-sm" style={{ color: "var(--crit)" }}>{error}</p>}
    </section>
  );
}

export default function ExplainersPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const open = params.get("e");
  const list = useApi<{ explanations: Row[] }>(`/api/explanations?projectId=${id}`, { pollMs: 5000 });
  const [settings, setSettings] = useState(false);
  return (
    <div className="min-w-0 p-5">
      <div className="max-w-[1100px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-serif text-2xl font-bold">Explainers</h1>
          <button className="btn" aria-pressed={settings} onClick={() => setSettings(!settings)}><Icon name="gear" size={15} />Voice &amp; privacy</button>
        </div>
        {settings && <RoutingSettings />}
        {open ? <ExplainerPanel key={open} projectId={id} explanationId={open} initialTab={params.get("preview") ? "text" : "video"} onClose={() => router.push(`/p/${id}/explainers`)} />
          : <ProjectBriefing key={id} projectId={id} onOpen={(eid) => { list.reload(); router.push(`/p/${id}/explainers?e=${eid}&preview=1`); }} />}
        <h2 className="font-serif text-xl font-bold">Saved explainers</h2>
        {list.error && <ErrorBox error={list.error} />}
        {list.loading && !list.data && <Loading />}
        {list.data && list.data.explanations.length === 0 && <p className="text-sm text-muted">Your first preview will appear here. You can also choose Explain on a file, an area or an Ask answer.</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.data?.explanations.map((e) => (
            <button key={e.id} className={`card overflow-hidden text-left transition hover:border-[var(--accent)] ${open === e.id ? "!border-[var(--accent)]" : ""}`} onClick={() => router.push(`/p/${id}/explainers?e=${e.id}${e.latest || e.ready ? "" : "&preview=1"}`)} data-testid="explainer-card">
              <div className="flex aspect-video items-center justify-center bg-[#0B1822]">{typeof e.ready?.urls.thumbnail === "string" ? (
                // eslint-disable-next-line @next/next/no-img-element -- a generated thumbnail served by the API
                <img src={e.ready.urls.thumbnail} alt="" className="h-full w-full object-cover" />
              ) : <Icon name="video" size={28} className="text-[#5CC6F0] opacity-60" />}</div>
              <div className="space-y-1 p-3">
                <div className="line-clamp-2 font-semibold">{e.title}</div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>{SOURCE_LABEL[e.sourceRunId.split(":")[0]] ?? e.sourceRunId}</span>
                  {e.ready ? <Chip tone="ok">video ready</Chip> : e.latest ? <Chip tone={e.latest.status === "failed" ? "danger" : "info"}>{e.latest.status}</Chip> : <Chip>no video</Chip>}
                  {e.sourceRunId.startsWith("system:") && <Chip tone="info">{TIERS.find(t => t.id === e.sourceRunId.split(":")[1])?.name}</Chip>}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
