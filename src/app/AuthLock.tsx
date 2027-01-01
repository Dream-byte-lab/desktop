import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "@/entities/session";
import { getAuthSession, subscribeAuthSession } from "@/shared/api";
import AppFrame from "@/app/layout/AppFrame";
import { useWindowState } from "@/features/navigation";

export function AuthLock({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const status = useAuthStore((state) => state.status);
  const initialize = useAuthStore((state) => state.initialize);
  const { isEdgeToEdge } = useWindowState();

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(
    () =>
      subscribeAuthSession(() => {
        if (!getAuthSession()) void initialize();
      }),
    [initialize],
  );

  // Linerave is usable without an account: guests (and the legacy "anonymous"
  // state) go straight into the app. Signing in is optional — it only adds
  // sync (likes, history, cloud playlists). The login page stays reachable
  // for guests who want it, and signed-in users are bounced off it.
  useEffect(() => {
    if (status === "authenticated" && pathname === "/login") {
      navigate("/", { replace: true });
    }
  }, [pathname, navigate, status]);

  if (
    status === "initializing" ||
    (status === "authenticated" && pathname === "/login")
  ) {
    return (
      <div
        className={`h-full w-full bg-bg-canvas ${isEdgeToEdge ? "rounded-none" : "rounded-item"}`}
      />
    );
  }

  return pathname === "/login" ? children : <AppFrame>{children}</AppFrame>;
}

export default AuthLock;
