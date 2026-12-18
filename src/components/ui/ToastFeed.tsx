import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGameStore } from '../../store/useGameStore';

type ToastTimer = { deadline: number; handle: number };

export function ToastFeed() {
  const toasts = useGameStore((state) => state.toasts);
  const dismissToast = useGameStore((state) => state.dismissToast);
  const timers = useRef(new Map<number, ToastTimer>());
  const dismissRef = useRef(dismissToast);
  const [top, setTop] = useState(96);

  useEffect(() => { dismissRef.current = dismissToast; }, [dismissToast]);

  useEffect(() => {
    const activeIds = new Set(toasts.map((toast) => toast.id));
    for (const [id, timer] of timers.current) {
      if (activeIds.has(id)) continue;
      window.clearTimeout(timer.handle);
      timers.current.delete(id);
    }
    for (const toast of toasts) {
      if (timers.current.has(toast.id)) continue;
      const deadline = Date.now() + (toast.tone === 'warning' ? 5600 : 4300);
      const timer: ToastTimer = { deadline, handle: 0 };
      const expire = () => {
        const remaining = timer.deadline - Date.now();
        if (remaining > 0) {
          timer.handle = window.setTimeout(expire, remaining);
          return;
        }
        timers.current.delete(toast.id);
        dismissRef.current(toast.id);
      };
      timer.handle = window.setTimeout(expire, Math.max(0, deadline - Date.now()));
      timers.current.set(toast.id, timer);
    }
  }, [toasts]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer.handle);
    timers.current.clear();
  }, []);

  useLayoutEffect(() => {
    const ui = document.querySelector<HTMLElement>('.game-ui');
    const resize = new ResizeObserver(() => updateTop());
    const updateTop = () => {
      const anchor = ui?.querySelector<HTMLElement>('.tutorial') ?? ui?.querySelector<HTMLElement>('#game-hud');
      const offset = Math.max(8, Math.ceil((anchor?.getBoundingClientRect().bottom ?? 0) + 8));
      ui?.style.setProperty('--notices-top', offset + 'px');
      setTop(offset);
    };
    const observeAnchors = () => {
      resize.disconnect();
      const tutorial = ui?.querySelector<HTMLElement>('.tutorial');
      const hud = ui?.querySelector<HTMLElement>('#game-hud');
      if (tutorial) resize.observe(tutorial);
      if (hud) resize.observe(hud);
      updateTop();
    };
    const mutations = new MutationObserver(observeAnchors);
    if (ui) mutations.observe(ui, { childList: true, subtree: true });
    window.addEventListener('resize', updateTop);
    observeAnchors();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', updateTop);
    };
  }, []);

  const visibleToasts = toasts.slice(-2);
  return <div className="toast-feed" aria-label="游戏通知" style={{ top, pointerEvents: 'none' }}>
    {visibleToasts.map((toast) => <div key={toast.id} className={'toast ' + toast.tone} role={toast.tone === 'warning' ? 'alert' : 'status'} aria-live={toast.tone === 'warning' ? 'assertive' : 'polite'} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <span>{toast.message}</span>
      <button type="button" className="toast-close" aria-label="关闭通知" onClick={() => dismissToast(toast.id)}>×</button>
    </div>)}
  </div>;
}
