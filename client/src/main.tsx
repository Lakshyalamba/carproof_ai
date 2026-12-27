import { createRoot } from "react-dom/client";
import { AuthBoundary } from "./AuthBoundary";
import { Workspace } from "./Workspace";
import "./style.css";
import "./product.css";

createRoot(document.getElementById("root")!).render(
  <AuthBoundary>
    {(session, signOut) => (
      <Workspace
        demoMode={session.mode === "demo"}
        publicDemo={session.publicDemo}
        user={session.user}
        signOut={signOut}
      />
    )}
  </AuthBoundary>,
);
