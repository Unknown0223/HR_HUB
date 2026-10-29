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
  const pct = Math.max(0, Math.min(100, Number(p?.percent || 0)));
  const running = !!p?.running || s.syncBusy;
  const total = Number(p?.total || 0);
  const synced = Number(p?.synced || 0);
  const failed = Number(p?.failed || 0);
  const pending = Number(p?.pending || 0) + Number(p?.syncing || 0);
  const names = Array.isArray(p?.currentNames) ? p!.currentNames!.slice(0, 3) : [];
  const mode =
    p?.mode === "agent"
      ? "LAN agent"
      : p?.mode === "server"
        ? "Server / tunnel"
        : "";

  return (
    <Card
      title="Синхронизация лиц и времени"
      description="Работает вместе с Web «Синхронизировать» и без него: Link ускоряет загрузку по LAN. Loader тот же, что на сайте."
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

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button
            disabled={s.busy && !s.syncBusy}
            onClick={() => void s.refreshSyncStatus()}
          >
            Обновить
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
