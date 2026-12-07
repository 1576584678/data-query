import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpenCheck,
  Database,
  MessageSquareText,
  Moon,
  ScrollText,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api";
import { AuditPage } from "./pages/AuditPage";
import { AdminPage } from "./pages/AdminPage";
import { PermissionsPage } from "./pages/PermissionsPage";
import { SemanticPage } from "./pages/SemanticPage";
import { WorkbenchPage } from "./pages/WorkbenchPage";

const navigation = [
  { to: "/", label: "问数工作台", icon: MessageSquareText },
  { to: "/admin", label: "数据源与 Agent", icon: Database },
  { to: "/semantic", label: "语义中心", icon: BookOpenCheck },
  { to: "/permissions", label: "权限中心", icon: ShieldCheck },
  { to: "/audit", label: "审计中心", icon: ScrollText },
];

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    return (localStorage.getItem("dataquery-theme") as "light" | "dark") || "light";
  });
  const bootstrap = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("dataquery-theme", theme);
  }, [theme]);

  return (
    <div className="app-shell">
      <aside className="global-sidebar" aria-label="主导航">
        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            <Database size={20} />
          </div>
          <div className="brand-copy">
            <strong>数问</strong>
            <span>DataQuery Agent</span>
          </div>
        </div>

        <nav className="primary-nav">
          {navigation.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              aria-label={label}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="icon-button theme-button"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            aria-label={theme === "light" ? "切换到深色模式" : "切换到浅色模式"}
            title={theme === "light" ? "切换到深色模式" : "切换到浅色模式"}
          >
            {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
          </button>
          <div className="user-summary">
            <span className="avatar">{bootstrap.data?.user.name.slice(-1) ?? "林"}</span>
            <div>
              <strong>{bootstrap.data?.user.name ?? "当前用户"}</strong>
              <span>{bootstrap.data?.user.title ?? "加载中"}</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="app-main">
        <Routes>
          <Route path="/" element={<WorkbenchPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/semantic" element={<SemanticPage />} />
          <Route path="/permissions" element={<PermissionsPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

