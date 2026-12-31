import { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, CheckCheck, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { formatHalifaxDateTime } from '../../shared/time.ts';
import type { AppNotification } from '../../shared/types.ts';

interface Props {
  notifications: AppNotification[];
  unreadCount: number;
  browserPermission: NotificationPermission | 'unsupported';
  soundEnabled: boolean;
  onToggleSound: () => void;
  onTestSound: () => void;
  onRequestBrowserPermission: () => Promise<void>;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onSelectNotification: (alert: AppNotification) => void;
}

const BADGE_STYLE: Record<AppNotification['type'], string> = {
  BUY: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  SELL: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  HOLD: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  WAIT: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  'NO TRADE': 'border-slate-600/60 bg-slate-800 text-slate-300',
  'NO TRADE TODAY': 'border-slate-600/60 bg-slate-800 text-slate-300',
  NEWS: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  WIN: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200',
  LOSS: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
  DRAW: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
};

export function NotificationCenter({
  notifications,
  unreadCount,
  browserPermission,
  soundEnabled,
  onToggleSound,
  onTestSound,
  onRequestBrowserPermission,
  onMarkAllRead,
  onClearAll,
  onSelectNotification,
}: Props) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent | TouchEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next && unreadCount > 0) {
      onMarkAllRead();
    }
  }

  return (
    <div ref={panelRef} className="relative shrink-0">
      <button
        type="button"
        onClick={handleToggle}
        aria-label={unreadCount > 0 ? `Alerts (${unreadCount} unread)` : 'Alerts'}
        className="relative inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-800 bg-[#111822] text-slate-200 hover:border-sky-500/60 transition-colors cursor-pointer"
      >
        {soundEnabled ? (
          <Bell className="w-4 h-4" />
        ) : (
          <VolumeX className="w-4 h-4 text-slate-500" />
        )}
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center tabular-nums leading-none">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Signal alerts"
          className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-12 z-50 sm:w-[360px] max-h-[75vh] rounded-2xl border border-slate-700 bg-[#111822] shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-sm font-semibold text-white truncate">Signal Alerts</span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                ({notifications.length})
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {notifications.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    title="Mark all read"
                    aria-label="Mark all read"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <CheckCheck className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onClearAll}
                    title="Clear alerts"
                    aria-label="Clear alerts"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close alerts"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Doorbell Chime Controls */}
          <div className="px-4 py-2.5 border-b border-slate-800/80 bg-[#0b1117] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <span className="text-[11px] text-slate-300 truncate">
                {soundEnabled ? 'Doorbell sound: ON (trades & news)' : 'Doorbell sound: Muted'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onTestSound}
                className="px-2 py-1 rounded-md border border-slate-700 bg-[#111822] text-[11px] font-medium text-sky-300 hover:border-sky-500/60 cursor-pointer whitespace-nowrap"
              >
                Test Bell
              </button>
              <button
                type="button"
                onClick={onToggleSound}
                className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                  soundEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {soundEnabled ? 'Mute' : 'Unmute'}
              </button>
            </div>
          </div>

          {/* Optional Browser Notification Permission Bar */}
          {browserPermission !== 'unsupported' && (
            <div className="px-4 py-2.5 border-b border-slate-800/80 bg-[#0b1117] flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-300 leading-snug">
                {browserPermission === 'granted'
                  ? 'Browser alerts active while ATLAS is open.'
                  : browserPermission === 'denied'
                    ? 'Browser alerts blocked in browser settings.'
                    : 'Get desktop/phone alerts while open'}
              </span>
              {browserPermission === 'default' && (
                <button
                  type="button"
                  onClick={() => void onRequestBrowserPermission()}
                  className="px-2.5 py-1 rounded-md bg-sky-500/20 border border-sky-500/40 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/30 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Enable
                </button>
              )}
            </div>
          )}

          {/* Alerts List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-1">
                <div className="text-xs font-medium text-slate-300">No alerts yet</div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Live BUY, SELL, HOLD, and NO TRADE signal changes (with Halifax entry times) plus MarketWatch, Finnhub, and Biquote news alerts appear here automatically.
                </p>
              </div>
            ) : (
              notifications.map((alert) => (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => {
                    onSelectNotification(alert);
                    setOpen(false);
                  }}
                  className="w-full text-left px-4 py-3 hover:bg-slate-800/50 transition-colors space-y-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${BADGE_STYLE[alert.type]}`}
                      >
                        {alert.type}
                      </span>
                      <span className="font-mono text-xs font-semibold text-white truncate">
                        {alert.symbol}
                      </span>
                      {typeof alert.price === 'number' && (
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                          {alert.price.toFixed(alert.digits ?? 2)}
                        </span>
                      )}
                    </div>
                    {!alert.read && (
                      <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" aria-label="Unread" />
                    )}
                  </div>
                  <p className="text-xs text-slate-300 leading-snug">{alert.message}</p>
                  <div className="text-[10px] font-mono text-slate-500">
                    {formatHalifaxDateTime(alert.createdAtIso)}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
