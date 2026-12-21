import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import "./index.css";
import { CONFIGURED, supabase } from "./lib/supabase";
import { Layout } from "./components/Layout";
import { Loading, ToastProvider } from "./components/ui";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import InboxPage from "./pages/Inbox";
import RepliesPage from "./pages/Replies";
import FollowupsPage from "./pages/Followups";
import Queues from "./pages/Queues";
import Leads from "./pages/Leads";
import Campaigns, { CampaignEditor } from "./pages/Campaigns";
import Stores from "./pages/Stores";
import SettingsPage from "./pages/Settings";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true } },
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

function NotificationNavigator() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === "navigate" && typeof e.data.url === "string") {
        const u = new URL(e.data.url);
        navigate(u.pathname + u.search);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [navigate]);
  return null;
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!CONFIGURED) {
    return (
      <div className="mx-auto max-w-md p-8 text-sm">
        <h1 className="font-serif text-3xl text-maroon">SUTRA</h1>
        <p className="mt-3">This app isn't connected yet. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see <code>app/.env.example</code>) and rebuild.</p>
      </div>
    );
  }
  if (session === undefined) return <Loading />;
  if (!session) return <Login />;
  return (
    <Layout>
      <NotificationNavigator />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/replies" element={<RepliesPage />} />
        <Route path="/followups" element={<FollowupsPage />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/queues" element={<Queues />} />
        <Route path="/leads" element={<Leads />} />
        <Route path="/campaigns" element={<Campaigns />} />
        <Route path="/campaigns/:id" element={<CampaignEditor />} />
        <Route path="/stores" element={<Stores />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
