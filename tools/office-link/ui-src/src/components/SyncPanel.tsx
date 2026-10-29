import { useState } from "react";
import { Button, Card } from "./ui";
import { RefreshIcon } from "./icons";
import type { LinkSession, SyncProgress } from "../hooks/useLinkSession";

function barColor(p: SyncProgress | null): string {
  if (!p) return "bg-[#2563EB]";
  if (p.failed && !p.running && (p.pending || 0) === 0) return "bg-[#A4262C]";
  if (p.running || (p.pending || 0) > 0) return "bg-[#2563EB]";
  return "bg-[#0F5F0F]";
}

export function SyncPanel({ session }: { session: LinkSession }) {
  const s = session;
  const p = s.syncProgress;
  const [logsOpen, setLogsOpen] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logPath, setLogPath] = useState("");
  const pct = Math.max(0, Math.min(100, Number(p?.percent || 0)));
  const running = !!p?.running || s.syncBusy;
  const total = Number(p?.total || 0);
  const synced = Number(p?.synced || 0);
  const failed = Number(p?.failed || 0);
  const pending = Number(p?.pending || 0) + Number(p?.syncing || 0);
  const names = Array.isArray(p?.currentNames) ? p!.currentNames!.slice(0, 3) : [];
  const failures = Array.isArray(p?.failures) ? p!.failures! : [];
  const err = p?.error;
  const mode =
    p?.mode === "agent"
      ? "LAN agent"
      : p?.mode === "server"
        ? "Server / tunnel"
        : "";

  const loadLogs = async () => {
    const res = await s.fetchRecentLogs();
    setLogLines(res.lines || []);
    setLogPath(res.path || p?.logPath || "");
    setLogsOpen(true);
  };

  return (
    <Card
      title="Синхронизация лиц и времени"
      description="Работает вместе с Web «Синхронизировать» и без него: Link ускоряет загрузку по LAN. Loader тот же, что на сайте. Ошибки — с пояснением и логом."
      action={
        <span className="mt-0.5 text-[#1E3A5F]">
          <RefreshIcon width={20} height={20} />
        </span>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#605E5C]">
          <span className="truncate">
            {p?.message || (running ? "Синхронизация…" : "Ожидание")}
            {mode ? ` · ${mode}` : ""}
          </span>
          <span className="shrink-0 font-medium tabular-nums text-[#1A1A1A]">
            {total > 0 ? `${synced}/${total}` : `${pct}%`}
            {failed > 0 ? ` · ✕${failed}` : ""}
          </span>
        </div>

        <div
          className="h-2 overflow-hidden rounded-full bg-[#E5E5E5]"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${barColor(p)} ${
              running ? "animate-pulse" : ""
            }`}
            style={{ width: `${running && pct < 4 ? 8 : pct}%` }}
          />
        </div>

        {(names.length > 0 || pending > 0) && (
          <p className="text-[12px] text-[#605E5C]">
            {pending > 0 ? `В очереди: ${pending}. ` : ""}
            {names.length ? `Сейчас: ${names.join(", ")}` : ""}
          </p>
        )}

        {(err || p?.detail || p?.hint) && (
          <div className="rounded-md border border-[#F1A9A9] bg-[#FDE7E9] px-3 py-2 text-[12px] text-[#A4262C]">
            <div className="font-medium">{err?.title || p?.message || "Ошибка"}</div>
            {(err?.detail || p?.detail) && (
              <div className="mt-1 whitespace-pre-wrap opacity-90">
                {err?.detail || p?.detail}
              </div>
            )}
            {(err?.hint || p?.hint) && (
              <div className="mt-1 opacity-80">→ {err?.hint || p?.hint}</div>
            )}
            {(p?.logPath || logPath) && (
              <div className="mt-1 font-mono text-[11px] opacity-70">
                Log: {p?.logPath || logPath}
              </div>
            )}
          </div>
        )}

        {failures.length > 0 && (
          <div className="rounded-md border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-2 text-[12px]">
            <div className="mb-1 font-medium text-[#1A1A1A]">
              Ошибки по сотрудникам ({failures.length})
            </div>
            <ul className="max-h-36 space-y-2 overflow-y-auto">
              {failures.slice(0, 12).map((f, i) => (
                <li key={f.employeeId || i} className="text-[#605E5C]">
                  <span className="font-medium text-[#1A1A1A]">
                    {f.name || f.employeeId || "—"}
                  </span>
                  {": "}
                  {f.error || f.detail || "ошибка"}
                  {f.hint ? (
                    <div className="text-[11px] text-[#835C00]">→ {f.hint}</div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}

        {logsOpen && (
          <div className="rounded-md border border-[#E5E5E5] bg-[#1A1A1A] px-3 py-2 font-mono text-[10.5px] leading-relaxed text-[#E5E5E5]">
            <div className="mb-1 truncate text-[#8A8886]">{logPath || "log"}</div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap">
              {(logLines.length ? logLines : ["(пусто)"]).join("\n")}
            </pre>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button
            disabled={s.busy && !s.syncBusy}
            onClick={() => void s.refreshSyncStatus()}
          >
            Обновить
          </Button>
          <Button
            disabled={s.busy && !s.syncBusy}
            onClick={() => void loadLogs()}
          >
            {logsOpen ? "Обновить лог" : "Логи"}
          </Button>
          <Button disabled={s.busy || s.syncBusy} onClick={() => void s.syncClock()}>
            Синхр. время
          </Button>
          <Button
            variant="accent"
            icon={<RefreshIcon />}
            disabled={s.busy || s.syncBusy}
            onClick={() => void s.syncFaces(false)}
          >
            {s.syncBusy ? "Синхронизация…" : "Синхронизировать лица"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
