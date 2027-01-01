import { useEffect, useState } from "react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { HeaderBar } from "./components/BrutalistUI";
import { loadRuns } from "./data/api";
import OverviewPage from "./pages/OverviewPage";
import RunDetailPage from "./pages/RunDetailPage";
import FailureViewPage from "./pages/FailureViewPage";
import LiveCheckPage from "./pages/LiveCheckPage";
import type { RunSummary } from "./types";

function AppShell() {
  const navigate = useNavigate();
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

  const handleSelectRun = (runId: string) => {
    setActiveRunId(runId);
    navigate(`/runs/${encodeURIComponent(runId)}`);
  };

  return (
    <div className="min-h-screen bg-[#F4F4F0] text-black">
      <HeaderBar
        runs={runs}
        activeRunId={activeRunId}
        onSelectRun={handleSelectRun}
        isSample={isSample}
      />
      <Routes>
        <Route
          path="/"
          element={
            <OverviewPage
              activeRunId={activeRunId}
              onRunCompleted={(newId) => {
                void refreshRuns(newId);
              }}
            />
          }
        />
        <Route path="/live" element={<LiveCheckPage />} />
        <Route path="/runs/:runId" element={<RunDetailPage />} />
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
