import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { loadSession, saveSession, setUnauthorizedHandler, type Session } from "./api";
import { Login } from "./pages/Login";
import { PracticePage } from "./pages/Practice";
import { EmployerPage } from "./pages/Employer";
import { AdminReports } from "./pages/AdminReports";
import { AdminSetup } from "./pages/AdminSetup";
import { AdminCases } from "./pages/AdminCases";

type AdminTab = "reports" | "cases" | "setup";

function App() {
  const [session, setSession] = useState<Session | null>(loadSession);
  const [adminTab, setAdminTab] = useState<AdminTab>("reports");

  useEffect(() => {
    setUnauthorizedHandler(() => {
      saveSession(null);
      setSession(null);
    });
  }, []);

  const signIn = (s: Session) => {
    saveSession(s);
    setSession(s);
  };
  const signOut = () => {
    saveSession(null);
    setSession(null);
  };

  if (!session) return <Login onSignedIn={signIn} />;

  const roleLabel = session.role === "practice" ? "Practice console" : session.role === "employer" ? "Employer dashboard" : "Admin";
  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">
          Project X<small>{roleLabel}</small>
        </span>
        {session.role === "admin" ? (
          <nav aria-label="Admin">
            {(
              [
                ["reports", "Endpoint reports"],
                ["cases", "Cases"],
                ["setup", "Practices and employers"],
              ] as const
            ).map(([key, text]) => (
              <button key={key} aria-current={adminTab === key ? "page" : undefined} onClick={() => setAdminTab(key)}>
                {text}
              </button>
            ))}
          </nav>
        ) : null}
        <span className="spacer" />
        <span className="muted small">{session.name}</span>
        <button className="btn small" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main>
        {session.role === "practice" ? <PracticePage session={session} /> : null}
        {session.role === "employer" ? <EmployerPage session={session} /> : null}
        {session.role === "admin" && adminTab === "reports" ? <AdminReports session={session} /> : null}
        {session.role === "admin" && adminTab === "cases" ? <AdminCases session={session} /> : null}
        {session.role === "admin" && adminTab === "setup" ? <AdminSetup session={session} /> : null}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
