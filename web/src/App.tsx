import { useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { HeaderBar } from "./components/BrutalistUI";
import { loadRuns } from "./data/api";
import OverviewPage from "./pages/OverviewPage";
import RunDetailPage from "./pages/RunDetailPage";
import FailureViewPage from "./pages/FailureViewPage";
import LiveCheckPage from "./pages/LiveCheckPage";
import type { RunSummary } from "./types";

function AppShell() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRunId, setActiveRunId] = useState<string>("latest");
  const [isSample, setIsSample] = useState(false);

  const refreshRuns = async (selectId?: string) => {
    try {
      const res = await loadRuns();
      setRuns(res.runs);
      setIsSample(res.isSample);
      if (selectId) {
        setActiveRunId(selectId);
      } else if (res.runs.length > 0) {
        setActiveRunId(res.runs[0].run_id);
      }
    } catch {
      // Individual pages handle and surface API fetch errors cleanly
    }
  };

  useEffect(() => {
    void refreshRuns();
  }, []);

  return (
    <div className="min-h-screen text-black">
      <HeaderBar activeRunId={activeRunId} isSample={isSample} />
      <Routes>
        <Route
          path="/"
          element={
            <OverviewPage
              activeRunId={activeRunId}
              runs={runs}
              onSelectRun={(id) => setActiveRunId(id)}
              onRunCompleted={(summary) => {
                setActiveRunId(summary.run_id);
                setIsSample(false);
                setRuns((prev) => [
                  summary,
                  ...prev.filter((r) => r.run_id !== summary.run_id && r.run_id !== "sample-001"),
                ]);
              }}
            />
          }
        />
        <Route path="/live" element={<LiveCheckPage />} />
        <Route
          path="/runs/:runId"
          element={
            <RunDetailPage
              runs={runs}
              onSelectRun={(id) => setActiveRunId(id)}
            />
          }
        />
        <Route path="/runs/:runId/cases/:caseId" element={<FailureViewPage />} />
      </Routes>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
