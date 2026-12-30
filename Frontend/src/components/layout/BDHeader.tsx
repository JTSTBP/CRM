import { WorkspaceTools } from "../productivity/Tools"
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Calendar, Menu } from "lucide-react";

import { workspaceApi } from "../bd/workspaceApi";

export default function BDHeader({ onMenuClick }: { onMenuClick: () => void }) {
  const user = JSON.parse(localStorage.getItem("user") || "{}");
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);
  const [date, setDate] = useState(new Date());
  useEffect(() => {
    const controller = new AbortController();
    async function update() {
      setDate(new Date());
      try {
        const result = await workspaceApi<{ unread: number }>(
          "/notifications",
          "GET",
          undefined,
          controller.signal,
        );
        setUnread(result.unread);
      } catch {
        /* The dashboard displays connection failures. */
      }
    }
    void update();
    const timer = setInterval(update, 60000);
    return ()=>{controller.abort();clearInterval(timer)}
  },[])
  return (
    <header className="tf-header">
      <button
        type="button"
        aria-label="Open navigation"
        className="lg:hidden"
        onClick={onMenuClick}
      >
        <Menu size={20} />
      </button>
      <WorkspaceTools/>
      <p className="tf-header-date tf-small flex items-center gap-1 whitespace-nowrap">
        <Calendar size={14} />
        {date.toLocaleDateString("en-IN", {
          weekday: "long",
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Kolkata",
        })}
      </p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Urgent notifications"
          onClick={() => navigate("/bd/dashboard?notifications=1")}
          className="tf-icon-button relative"
        >
          <Bell size={18} />
          {unread > 0 && (
            <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1 text-[9px] text-white">
              {unread}
            </span>
          )}
        </button>
        <Link className="tf-header-user" to="/bd/profile">
          <div className="text-right">
            <strong>{user.name}</strong>
            <p className="text-[11px] text-slate-500">BD Executive</p>
          </div>
          <span className="tf-avatar">
            {user.name
              ?.split(" ")
              .map((part: string) => part[0])
              .slice(0, 2)
              .join("")}
          </span>
        </Link>
      </div>
    </header>
  );
}
