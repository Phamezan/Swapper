import { useRef, useState } from "react";
import { Bell, Info } from "@/components/icons/lucide";
import type { AnimatedIconHandle } from "@/components/icons/types";
import { Switch } from "@/components/ui/switch";

type Props = {
  notifications: boolean;
  readyCheck: boolean;
  busy: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onReadyCheckChange: (enabled: boolean) => void;
};

export function NotificationSettings({
  notifications,
  readyCheck,
  busy,
  onNotificationsChange,
  onReadyCheckChange,
}: Props) {
  const [openInfo, setOpenInfo] = useState<string | null>(null);
  const bellRef = useRef<AnimatedIconHandle>(null);
  const toggle = (key: string) => setOpenInfo(openInfo === key ? null : key);
  const handleNotificationsChange = (enabled: boolean) => {
    if (enabled) bellRef.current?.startAnimation();
    onNotificationsChange(enabled);
  };

  return (
    <>
      <div
        className="setting-row"
        onMouseEnter={() => bellRef.current?.startAnimation()}
        onMouseLeave={() => bellRef.current?.stopAnimation()}
      >
        <div className="setting-copy">
          <label htmlFor="notifications-switch" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Bell ref={bellRef} size={14} strokeWidth={1.75} trigger="manual" aria-hidden />
            <span>Notifications</span>
          </label>
          <button className="info-button" aria-label="About Notifications" aria-expanded={openInfo === "notifications"} onClick={() => toggle("notifications")}><Info size={13} /></button>
          {openInfo === "notifications" && <p>Windows notification when a ready check starts and when draft begins.</p>}
        </div>
        <Switch id="notifications-switch" checked={notifications} disabled={busy} onCheckedChange={handleNotificationsChange} aria-label="Notifications" />
      </div>

      <div className={`setting-row setting-dependent${notifications ? "" : " is-unavailable"}`}>
        <div className="setting-copy">
          <label htmlFor="ready-check-switch">Ready-check alerts</label>
          <button className="info-button" aria-label="About Ready-check alerts" aria-expanded={openInfo === "ready-check"} onClick={() => toggle("ready-check")}><Info size={13} /></button>
          {openInfo === "ready-check" && <p>Needs Notifications on. Alerts when a game is found so you can accept in time.</p>}
        </div>
        <Switch id="ready-check-switch" checked={readyCheck} disabled={busy || !notifications} onCheckedChange={onReadyCheckChange} aria-label="Ready-check alerts" />
      </div>
    </>
  );
}
