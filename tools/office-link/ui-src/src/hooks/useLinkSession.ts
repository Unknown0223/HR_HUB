import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  callApi,
  waitForApi,
  type AlertPayload,
  type BootstrapData,
  type DeviceInfo,
  type DeviceRow,
  type LocationRow,
  type StatusPayload,
  type TunnelInfo,
} from "../bridge/linkApi";

export type ConnectStepState = "idle" | "running" | "done" | "error";

export type SyncFailure = {
  employeeId?: string;
  name?: string;
  error?: string;
  detail?: string;
  hint?: string;
  code?: string;
};

export type SyncProgress = {
  ok?: boolean;
  running?: boolean;
  phase?: string;
  percent?: number;
  synced?: number;
  total?: number;
  pending?: number;
  syncing?: number;
  failed?: number;
  message?: string;
  detail?: string;
  hint?: string;
  mode?: string;
  currentNames?: string[];
  failures?: SyncFailure[];
  logPath?: string;
  error?: {
    code?: string;
    title?: string;
    detail?: string;
    hint?: string;
  };
  done?: boolean;
};

export function useLinkSession() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgress | null>(null);
  const [token, setTokenRaw] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [ip, setIp] = useState("");
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [selectedHost, setSelectedHost] = useState<string | null>(null);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [adminPwd, setAdminPwdRaw] = useState("");
  const [pwdVerified, setPwdVerified] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [status, setStatus] = useState<StatusPayload>({
    title: "Загрузка…",
    sub: "Устройство: —",
    kind: "accent",
    badge: "…",
  });
  const [alert, setAlert] = useState<AlertPayload | null>(null);
  const [device, setDevice] = useState<DeviceInfo>({});
  const [tunnel, setTunnel] = useState<TunnelInfo>({});
  const [boundWeb, setBoundWeb] = useState("—");
  const [tenantLabel, setTenantLabel] = useState("");
  const [apiUrl, setApiUrl] = useState("");
  const [webUrl, setWebUrl] = useState("");
  const [tenantCode, setTenantCode] = useState("demo");
  const [hasLinkKey, setHasLinkKey] = useState(false);
  const [tokenOptional, setTokenOptional] = useState(false);
  const [serverSaved, setServerSaved] = useState(true);
  const [locked, setLocked] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectStep, setConnectStep] = useState(0);
  const [connectDone, setConnectDone] = useState(false);
  const [reconnectSteps, setReconnectSteps] = useState<
    { id?: string; label?: string; state?: string; detail?: string }[]
  >([]);
  const [scanMeta, setScanMeta] = useState("");
  const busyTimer = useRef<number | null>(null);
  const pollTimer = useRef<number | null>(null);
  const localSyncRef = useRef(false);

  const locationLabel = useMemo(() => {
    const row = locations.find((l) => l.id === locationId);
    return row?.label ?? null;
  }, [locations, locationId]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.host === selectedHost) ?? null,
    [devices, selectedHost],
  );

  const checks = useMemo(
    () => [
      {
        label: tokenOptional || hasLinkKey ? "Связь с сервером" : "Токен сохранён",
        ok:
          (tokenSaved && token.trim().length > 0) ||
          hasLinkKey ||
          tokenOptional,
      },
      { label: "Терминал выбран", ok: !!selectedHost },
      { label: "Локация выбрана", ok: !!locationId },
      { label: "Пароль проверен", ok: pwdVerified && adminPwd.trim().length > 0 },
    ],
    [
      tokenSaved,
      token,
      tokenOptional,
      hasLinkKey,
      selectedHost,
      locationId,
      pwdVerified,
      adminPwd,
    ],
  );
  const readyCount = checks.filter((c) => c.ok).length;
  const formReady = readyCount === checks.length;
  const nextHint = checks.find((c) => !c.ok)?.label;

  const clearBusyTimer = () => {
    if (busyTimer.current) {
      window.clearTimeout(busyTimer.current);
      busyTimer.current = null;
    }
  };

  const startBusy = useCallback((text: string) => {
    setBusy(true);
    setBusyText(text);
    clearBusyTimer();
    busyTimer.current = window.setTimeout(() => {
      setBusy(false);
      setAlert({
        text: "Операция слишком долгая. Попробуйте ещё раз или проверьте сеть/терминал.",
        kind: "warn",
      });
      setStatus({
        title: "Таймаут",
        sub: "Операция прервана",
        kind: "warn",
        badge: "TIMEOUT",
      });
    }, 90000);
  }, []);

  const stopBusy = useCallback(() => {
    clearBusyTimer();
    setBusy(false);
    setBusyText("");
  }, []);

  const applyDevices = useCallback((rows: DeviceRow[], preferHost?: string) => {
    setDevices(rows);
    if (!rows.length) {
      setSelectedHost(null);
      return;
    }
    const prefer =
      (preferHost && rows.find((d) => d.host === preferHost)?.host) ||
      rows.find((d) => d.ok === true || d.needPick)?.host ||
      rows[0]?.host ||
      null;
    setSelectedHost(prefer);
    if (prefer) setIp(prefer);
  }, []);

  const applyBootstrap = useCallback(
    (data: BootstrapData | null) => {
      if (!data) return;
      setTenantLabel(data.tenantName || data.tenantCode || "Офисный клиент");
      setBoundWeb(data.boundWeb || data.webUrl || "—");
      setWebUrl(data.webUrl || "");
      setApiUrl(data.apiUrl || "");
      setTenantCode(data.tenantCode || "demo");
      setHasLinkKey(!!data.hasLinkKey);
      setTokenOptional(!!data.tokenOptional || !!data.hasLinkKey);
      setServerSaved(true);
      const tok = data.token || "";
      setTokenRaw(tok);
      setTokenSaved(!!tok.trim() || !!data.hasLinkKey);
      if (data.ip) setIp(data.ip);
      setLocations(data.locations || []);
      setLocationId(data.locationId || null);
      if (data.status) setStatus(data.status);
      setAlert(data.alert || null);
      if (data.device) setDevice(data.device);
      if (data.tunnel) setTunnel(data.tunnel);
    },
    [],
  );

  const handlersRef = useRef<{
    onScanDone: (result: any) => void;
    onProbeDone: (result: any) => void;
    onConnectProgress: (result: any) => void;
    onConnectDone: (result: any) => void;
    onReconnectProgress: (steps: any) => void;
    onReconnectDone: (result: any) => void;
    onTunnelDone: (result: any) => void;
    onLocations: (result: any) => void;
    onSyncProgress: (result: any) => void;
    onSyncDone: (result: any) => void;
    onSyncClockDone: (result: any) => void;
  }>(null as any);

  handlersRef.current = {
    onScanDone(result: any) {
      stopBusy();
      if (!result) return;
      if (result.ok === false) {
        setAlert({ text: result.message || "Поиск не удался", kind: "danger" });
        setStatus({
          title: "Ошибка поиска",
          sub: result.message || "",
          kind: "danger",
          badge: "ОШИБКА",
        });
        applyDevices([]);
        return;
      }
      if (result.ip && !result.needPick) setIp(result.ip);
      applyDevices(result.devices || [], result.ip || "");
      const n = (result.devices || []).length;
      setScanMeta(n ? `Найдено: ${n}` : "Ничего не найдено");
      if (result.status) setStatus(result.status);
      if (result.device) setDevice(result.device);
      if (result.alert) setAlert(result.alert);
      else setAlert(null);
    },
    onProbeDone(result: any) {
      stopBusy();
      if (!result) return;
      if (result.ip && result.reason === "ok") setIp(result.ip);
      applyDevices(result.devices || [], result.ip || "");
      if (result.reason === "ok" || result.status?.kind === "ok") setPwdVerified(true);
      if (result.status) setStatus(result.status);
      if (result.alert) setAlert(result.alert);
      if (result.device) setDevice(result.device);
    },
    onConnectProgress(result: any) {
      if (result?.status) setStatus(result.status);
      setConnectStep((s) => Math.min(s + 1, 3));
    },
    onConnectDone(result: any) {
      stopBusy();
      if (!result) {
        setConnectOpen(false);
        return;
      }
      if (result.clearPassword) {
        setAdminPwdRaw("");
        setPwdVerified(false);
      }
      if (result.status) setStatus(result.status);
      if (result.alert) setAlert(result.alert);
      else setAlert(null);
      if (result.device) setDevice(result.device);
      if (result.tunnel) setTunnel(result.tunnel);
      if (result.devices) applyDevices(result.devices, result.ip || undefined);
      if (result.needPick && result.ip) setIp(result.ip);
      if (result.needPick && Array.isArray(result.matches)) {
        applyDevices(
          result.matches.map((m: DeviceRow) => ({ ...m, ok: true, needPick: true })),
          result.ip,
        );
      }
      setLocked(!!result.locked);
      const linkedOk =
        result.device?.state === "linked" ||
        result.status?.badge === "ОК" ||
        /подключено|привязка|подтвержден/i.test(String(result.status?.title || ""));
      if (linkedOk && !result.locked && !result.needPick) {
        setConnectDone(true);
        setConnectStep(4);
      } else {
        setConnectDone(false);
        setConnectOpen(false);
      }
    },
    onReconnectProgress(steps: any) {
      setReconnectSteps(Array.isArray(steps) ? steps : []);
    },
    onReconnectDone(result: any) {
      stopBusy();
      if (!result) return;
      if (result.status) setStatus(result.status);
      if (result.alert) setAlert(result.alert);
      if (result.device) setDevice(result.device);
      if (result.tunnel) setTunnel(result.tunnel);
      if (result.steps) setReconnectSteps(result.steps);
      if (result.needPick && Array.isArray(result.matches)) {
        applyDevices(
          result.matches.map((m: DeviceRow) => ({ ...m, ok: true, needPick: true })),
        );
      }
    },
    onTunnelDone(result: any) {
      stopBusy();
      if (!result) return;
      if (result.tunnel) setTunnel(result.tunnel);
      if (result.status) setStatus(result.status);
      if (result.alert) setAlert(result.alert);
    },
    onLocations(result: any) {
      stopBusy();
      if (!result) return;
      setLocations(result.locations || []);
      if (result.locationId) setLocationId(result.locationId);
      if (result.alert) setAlert(result.alert);
    },
    onSyncProgress(result: any) {
      if (!result) return;
      localSyncRef.current = true;
      setSyncBusy(true);
      setSyncProgress(result);
      if (result.status) setStatus(result.status);
    },
    onSyncDone(result: any) {
      localSyncRef.current = false;
      setSyncBusy(false);
      if (!result) return;
      if (result.progress) setSyncProgress(result.progress);
      if (result.alert) setAlert(result.alert);
      if (result.status) setStatus(result.status);
    },
    onSyncClockDone(result: any) {
      stopBusy();
      if (!result) return;
      if (result.alert) setAlert(result.alert);
    },
  };

  useEffect(() => {
    const map: Record<string, (p: any) => void> = {
      setBusy: (on: any) => (on ? startBusy(String(on)) : stopBusy()),
      setAlert: (a: any) => setAlert(a || null),
      setStatus: (s: any) => s && setStatus(s),
      fillBootstrap: applyBootstrap,
      fillLocations: (items: any, selectedId?: string) => {
        setLocations(items || []);
        if (selectedId) setLocationId(selectedId);
      },
      fillDevice: (d: any) => d && setDevice(d),
      fillDeviceList: (rows: any, host?: string) => applyDevices(rows || [], host),
      fillTunnel: (t: any) => t && setTunnel(t),
      onConnectProgress: (p) => handlersRef.current.onConnectProgress(p),
      onScanDone: (p) => handlersRef.current.onScanDone(p),
      onProbeDone: (p) => handlersRef.current.onProbeDone(p),
      onConnectDone: (p) => handlersRef.current.onConnectDone(p),
      onReconnectProgress: (p) => handlersRef.current.onReconnectProgress(p),
      onReconnectDone: (p) => handlersRef.current.onReconnectDone(p),
      onTunnelDone: (p) => handlersRef.current.onTunnelDone(p),
      onLocations: (p) => handlersRef.current.onLocations(p),
      onSyncProgress: (p) => handlersRef.current.onSyncProgress(p),
      onSyncDone: (p) => handlersRef.current.onSyncDone(p),
      onSyncClockDone: (p) => handlersRef.current.onSyncClockDone(p),
    };
    window.__hrhub = map;

    let cancelled = false;
    const drain = async () => {
      try {
        const batch = await callApi<any[]>("poll_events");
        if (!Array.isArray(batch)) return;
        for (const evt of batch) {
          if (!evt?.fn) continue;
          const fn = window.__hrhub?.[evt.fn];
          if (typeof fn === "function") fn(evt.payload);
        }
      } catch {
        /* ignore */
      }
    };

    (async () => {
      await waitForApi();
      if (cancelled) return;
      const data = await callApi<BootstrapData>("bootstrap");
      applyBootstrap(data);
      setReady(true);
      await drain();
      pollTimer.current = window.setInterval(drain, 200);
      // Face sync loader — same progress as Web, even if sync started from Web.
      const syncPoll = window.setInterval(() => {
        void (async () => {
          const sp = await callApi<SyncProgress>("sync_status");
          if (sp && typeof sp === "object") {
            setSyncProgress(sp);
            const active =
              localSyncRef.current ||
              !!sp.running ||
              (sp.pending || 0) > 0 ||
              (sp.syncing || 0) > 0 ||
              ["uploading", "purging", "queuing", "awaiting_office_agent"].includes(
                String(sp.phase || ""),
              );
            setSyncBusy(active);
          }
        })();
      }, 2000);
      (window as any).__hrhubSyncPoll = syncPoll;
    })();

    const onReady = () => {
      void (async () => {
        const data = await callApi<BootstrapData>("bootstrap");
        applyBootstrap(data);
        setReady(true);
        await drain();
      })();
    };
    window.addEventListener("pywebviewready", onReady);

    return () => {
      cancelled = true;
      window.removeEventListener("pywebviewready", onReady);
      if (pollTimer.current) window.clearInterval(pollTimer.current);
      const sp = (window as any).__hrhubSyncPoll;
      if (sp) window.clearInterval(sp);
      clearBusyTimer();
    };
  }, [applyBootstrap, applyDevices, startBusy, stopBusy]);

  const setToken = (v: string) => {
    setTokenRaw(v);
    setTokenSaved(false);
  };

  const setAdminPwd = (v: string) => {
    setAdminPwdRaw(v);
    setPwdVerified(false);
  };

  const pasteToken = async () => {
    const text = await callApi<string>("clipboard_text");
    if (text) setToken(String(text).trim());
  };

  const saveToken = async () => {
    const res = await callApi<any>("save_token", token);
    if (res?.alert) setAlert(res.alert);
    if (res?.status) setStatus(res.status);
    setTokenSaved(!!token.trim() || hasLinkKey);
    if (token.trim() || hasLinkKey) {
      startBusy("Локации…");
      await callApi("refresh_locations", token);
    }
  };

  const setApiUrlField = (v: string) => {
    setApiUrl(v);
    setServerSaved(false);
  };

  const setWebUrlField = (v: string) => {
    setWebUrl(v);
    setServerSaved(false);
  };

  const saveServerUrls = async () => {
    startBusy("Сервер saqlanmoqda…");
    // One field in UI: API URL (Web jufti serverda avtomatik).
    const res = await callApi<any>("save_server_urls", apiUrl, "", tenantCode);
    stopBusy();
    if (!res) {
      setAlert({
        text: "Серверni saqlab bo‘lmadi (Python bridge).",
        kind: "danger",
      });
      return;
    }
    if (res.alert) setAlert(res.alert);
    if (res.status) setStatus(res.status);
    if (res.ok) {
      setServerSaved(true);
      if (res.apiUrl) setApiUrl(res.apiUrl);
      if (res.webUrl) setWebUrl(res.webUrl);
      if (res.boundWeb) setBoundWeb(res.boundWeb);
      if (typeof res.hasLinkKey === "boolean") setHasLinkKey(res.hasLinkKey);
      if (typeof res.tokenOptional === "boolean") setTokenOptional(res.tokenOptional);
      if (res.tenantCode) setTenantCode(res.tenantCode);
    }
  };

  const scan = async () => {
    startBusy("Поиск терминала…");
    await callApi("scan", ip);
  };

  const chooseDevice = async (host: string, port = 80) => {
    setSelectedHost(host);
    setIp(host);
    const res = await callApi<any>("choose_device", host, port);
    if (res?.device) setDevice(res.device);
    if (res?.status) setStatus(res.status);
  };

  const refreshLocations = async () => {
    startBusy("Локации…");
    await callApi("refresh_locations", token);
  };

  const selectLocation = async (id: string) => {
    setLocationId(id);
    await callApi("set_location", id);
  };

  const probePasswords = async () => {
    if (!adminPwd.trim()) {
      setAlert({ text: "Введите текущий пароль администратора.", kind: "warn" });
      return;
    }
    startBusy("Проверка пароля на всех IP…");
    await callApi("probe_passwords", adminPwd, ip);
  };

  const startConnect = async () => {
    if (!adminPwd.trim()) {
      setAlert({ text: "Введите текущий пароль администратора.", kind: "warn" });
      return;
    }
    if (!serverSaved && apiUrl.trim()) {
      await saveServerUrls();
    }
    const ok = await callApi<boolean>(
      "confirm_connect",
      ip,
      locationLabel || "",
      adminPwd,
    );
    if (!ok) return;
    setConnectOpen(true);
    setConnectDone(false);
    setConnectStep(0);
    startBusy("Подключение…");
    await callApi("connect", {
      token,
      ip,
      locationId,
      password: adminPwd,
    });
  };

  const unlockAuth = async () => {
    const res = await callApi<any>("unlock_auth");
    setLocked(false);
    if (res?.alert) setAlert(res.alert);
    if (res?.status) setStatus(res.status);
  };

  const reconnect = async () => {
    startBusy("Восстановление сети…");
    await callApi("reconnect", { password: adminPwd, ip });
  };

  const checkTunnel = async () => {
    startBusy("Проверка туннеля…");
    await callApi("tunnel_status");
  };

  const restoreTunnel = async () => {
    startBusy("Восстановление туннеля…");
    await callApi("restore_tunnel");
  };

  const refreshSyncStatus = async () => {
    const sp = await callApi<SyncProgress>("sync_status");
    if (sp) setSyncProgress(sp);
  };

  const fetchRecentLogs = async () => {
    const res = await callApi<{ ok?: boolean; path?: string; lines?: string[]; message?: string }>(
      "recent_logs",
      80,
    );
    return {
      path: res?.path || "",
      lines: Array.isArray(res?.lines) ? res!.lines! : [],
      message: res?.message || "",
    };
  };

  const syncFaces = async (force = false) => {
    localSyncRef.current = true;
    setSyncBusy(true);
    setAlert(null);
    setStatus({
      title: "Синхронизация лиц",
      sub: "Очередь + LAN agent…",
      kind: "accent",
      badge: "SYNC",
    });
    const ok = await callApi<boolean>("sync_faces", force, false);
    if (ok === false) {
      // already running — keep polling
      return;
    }
  };

  const syncClock = async () => {
    startBusy("Синхронизация времени…");
    await callApi("sync_clock");
  };

  const windowMinimize = () => void callApi("window_minimize");
  const windowToggleMaximize = () => void callApi("window_toggle_maximize");
  const windowClose = () => void callApi("window_close");

  const cancelBusy = () => {
    stopBusy();
    setAlert({ text: "Ожидание отменено. Можно повторить действие.", kind: "warn" });
  };

  return {
    ready,
    busy,
    busyText,
    cancelBusy,
    token,
    setToken,
    tokenSaved,
    saveToken,
    pasteToken,
    ip,
    setIp,
    devices,
    selectedHost,
    selectedDevice,
    chooseDevice,
    scan,
    scanMeta,
    locations,
    locationId,
    locationLabel,
    selectLocation,
    refreshLocations,
    adminPwd,
    setAdminPwd,
    pwdVerified,
    showPwd,
    toggleShowPwd: () => setShowPwd((s) => !s),
    probePasswords,
    status,
    alert,
    setAlert,
    device,
    tunnel,
    boundWeb,
    tenantLabel,
    apiUrl,
    setApiUrl: setApiUrlField,
    webUrl,
    setWebUrl: setWebUrlField,
    tenantCode,
    setTenantCode: (v: string) => {
      setTenantCode(v);
      setServerSaved(false);
    },
    serverSaved,
    saveServerUrls,
    hasLinkKey,
    tokenOptional,
    locked,
    unlockAuth,
    checks,
    readyCount,
    formReady,
    nextHint,
    startConnect,
    connectOpen,
    setConnectOpen,
    connectStep,
    connectDone,
    reconnect,
    reconnectSteps,
    checkTunnel,
    restoreTunnel,
    syncProgress,
    syncBusy,
    refreshSyncStatus,
    fetchRecentLogs,
    syncFaces,
    syncClock,
    windowMinimize,
    windowToggleMaximize,
    windowClose,
  };
}

export type LinkSession = ReturnType<typeof useLinkSession>;
