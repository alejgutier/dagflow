import { Users } from "lucide-react";

import { useLanguage } from "../../../../lib/i18n";
import type { PresenceMode, PresenceUser } from "../../../../lib/types";

function initialsForPresence(user: PresenceUser) {
  const source = user.full_name?.trim() || user.email;
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

function visiblePresenceUsers(users: PresenceUser[]) {
  const byUser = new Map<number, PresenceUser>();
  for (const user of users) {
    const current = byUser.get(user.user_id);
    if (!current) {
      byUser.set(user.user_id, user);
      continue;
    }
    const shouldReplace =
      (current.mode !== "editing" && user.mode === "editing") ||
      new Date(user.last_seen).getTime() > new Date(current.last_seen).getTime();
    if (shouldReplace) byUser.set(user.user_id, user);
  }
  return [...byUser.values()];
}

export function PresencePill({
  users,
  currentMode,
}: {
  users: PresenceUser[];
  currentMode: PresenceMode | null;
}) {
  const { t } = useLanguage();
  const visibleUsers = visiblePresenceUsers(users);
  const editors = visibleUsers.filter((user) => user.mode === "editing");
  const viewers = visibleUsers.filter((user) => user.mode === "viewing");

  return (
    <div className="pointer-events-auto glass flex items-center gap-2 rounded-lg px-2 py-1.5">
      <Users className="h-4 w-4 text-ink-secondary" />
      <div className="flex -space-x-2">
        {visibleUsers.slice(0, 4).map((user) => (
          <div
            key={user.session_id}
            className="flex h-7 w-7 items-center justify-center rounded-full border border-bg-panel text-[10px] font-semibold text-white"
            title={`${user.full_name || user.email} · ${user.mode === "editing" ? t("flow.editing") : t("flow.viewing")}`}
            style={{
              background:
                user.mode === "editing"
                  ? "linear-gradient(135deg, #10b981, #059669)"
                  : "linear-gradient(135deg, #6366f1, #4338ca)",
            }}
          >
            {initialsForPresence(user)}
          </div>
        ))}
      </div>
      <div className="text-[11px] leading-tight text-ink-secondary">
        <div>
          {editors.length} {t("flow.editing")} · {viewers.length} {t("flow.viewing")}
        </div>
        <div className={currentMode === "editing" ? "text-emerald-300" : "text-ink-muted"}>
          {currentMode === "editing" ? t("flow.live") : t("flow.readOnly")}
        </div>
      </div>
    </div>
  );
}
