import React, { Suspense, lazy } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Shell } from "./components/Shell";
import { useAuth } from "./lib/useAuth";
import { Empty, Spinner } from "./components/ui";

const Home = lazy(() => import("./pages/Home"));
const Chat = lazy(() => import("./pages/Chat"));
const Models = lazy(() => import("./pages/Models"));
const Codex = lazy(() => import("./pages/Codex"));
const Projects = lazy(() => import("./pages/Projects"));
const Repositories = lazy(() => import("./pages/Repositories"));
const Integrations = lazy(() => import("./pages/Integrations"));
const Deployments = lazy(() => import("./pages/Deployments"));
const Settings = lazy(() => import("./pages/Settings"));
const Admin = lazy(() => import("./pages/Admin"));
const Auth = lazy(() => import("./pages/Auth"));
const Status = lazy(() => import("./pages/Status"));

function Loading() {
  return <div className="flex h-full items-center justify-center gap-2 text-sm text-ink-400"><Spinner /> Loading…</div>;
}

function Protected({ children, admin }: { children: React.ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/auth" state={{ from: loc.pathname }} replace />;
  if (admin && user.role !== "admin") {
    return <Empty title="Administrator access required" hint="This area is restricted to Atlas administrators." />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/auth" element={<Suspense fallback={<Loading />}><Auth /></Suspense>} />
      <Route element={<Shell />}>
        <Route index element={<Suspense fallback={<Loading />}><Home /></Suspense>} />
        <Route path="chat" element={<Suspense fallback={<Loading />}><Chat /></Suspense>} />
        <Route path="chat/:conversationId" element={<Suspense fallback={<Loading />}><Chat /></Suspense>} />
        <Route path="models" element={<Suspense fallback={<Loading />}><Models /></Suspense>} />
        <Route path="status" element={<Suspense fallback={<Loading />}><Status /></Suspense>} />
        <Route path="codex" element={<Protected><Suspense fallback={<Loading />}><Codex /></Suspense></Protected>} />
        <Route path="projects" element={<Protected><Suspense fallback={<Loading />}><Projects /></Suspense></Protected>} />
        <Route path="projects/:projectId" element={<Protected><Suspense fallback={<Loading />}><Projects /></Suspense></Protected>} />
        <Route path="repositories" element={<Protected><Suspense fallback={<Loading />}><Repositories /></Suspense></Protected>} />
        <Route path="integrations" element={<Protected><Suspense fallback={<Loading />}><Integrations /></Suspense></Protected>} />
        <Route path="deployments" element={<Protected><Suspense fallback={<Loading />}><Deployments /></Suspense></Protected>} />
        <Route path="settings" element={<Protected><Suspense fallback={<Loading />}><Settings /></Suspense></Protected>} />
        <Route path="admin" element={<Protected admin><Suspense fallback={<Loading />}><Admin /></Suspense></Protected>} />
        <Route path="*" element={<Empty title="Page not found" hint="The page you requested does not exist." />} />
      </Route>
    </Routes>
  );
}
