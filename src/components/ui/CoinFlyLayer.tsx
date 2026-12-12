import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ASSETS } from '../../config/assets';
import { useGameStore } from '../../store/useGameStore';
import { useMediaQuery } from './uiShared';

interface CoinFlight { id: number; left: number; top: number; dx: number; dy: number; p1x: number; p1y: number; p2x: number; p2y: number; p3x: number; p3y: number; delay: number; size: number }

function curvePoint(dx: number, dy: number, controlX: number, controlY: number, t: number) {
  const inverse = 1 - t;
  return { x: 2 * inverse * t * controlX + t * t * dx, y: 2 * inverse * t * controlY + t * t * dy };
}

export function CoinFlyLayer() {
  const [flights, setFlights] = useState<CoinFlight[]>([]);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  useEffect(() => {
    let previousCoins = useGameStore.getState().coins;
    let sequence = 0;
    return useGameStore.subscribe((state) => {
      const increase = state.coins - previousCoins;
      previousCoins = state.coins;
      if (increase <= 0 || reduced) return;
      const origin = document.querySelector<HTMLElement>('.hud-action.trade')?.getBoundingClientRect();
      const target = document.getElementById('hud-coin-target')?.getBoundingClientRect();
      if (!origin || !target) return;
      const startX = origin.left + origin.width / 2;
      const startY = origin.top + origin.height / 2;
      const endX = target.left + target.width / 2;
      const endY = target.top + target.height / 2;
      const amount = Math.min(10, Math.max(3, Math.ceil(Math.log10(increase + 1) * 3)));
      const flightsNow = Array.from({ length: amount }, (_, index) => {
        const dx = endX - startX + (Math.random() - 0.5) * 20;
        const dy = endY - startY + (Math.random() - 0.5) * 16;
        const controlX = dx / 2 + (Math.random() - 0.5) * 70;
        const controlY = dy / 2 - Math.max(36, Math.min(100, Math.hypot(dx, dy) * 0.18)) * 2;
        const p1 = curvePoint(dx, dy, controlX, controlY, 0.25);
        const p2 = curvePoint(dx, dy, controlX, controlY, 0.5);
        const p3 = curvePoint(dx, dy, controlX, controlY, 0.75);
        const size = 19 + Math.round(Math.random() * 8);
        return {
          id: ++sequence,
          left: startX + (Math.random() - 0.5) * Math.min(46, origin.width) - size / 2,
          top: startY + (Math.random() - 0.5) * Math.min(30, origin.height) - size / 2,
          dx, dy, p1x: p1.x, p1y: p1.y, p2x: p2.x, p2y: p2.y, p3x: p3.x, p3y: p3.y,
          delay: index * 42,
          size,
        };
      });
      setFlights((current) => [...current, ...flightsNow].slice(-30));
      window.setTimeout(() => setFlights((current) => current.filter((flight) => !flightsNow.some((created) => created.id === flight.id))), 1150 + amount * 42);
    });
  }, [reduced]);
  if (reduced || flights.length === 0) return null;
  return createPortal(<div className="coin-fly-layer" aria-hidden="true" style={{ position: 'fixed', zIndex: 12 }}>
    {flights.map((flight) => <img key={flight.id} className="coin-fly" src={ASSETS.icons.coin} alt="" style={{ left: flight.left, top: flight.top, width: flight.size, height: flight.size, '--dx': flight.dx + 'px', '--dy': flight.dy + 'px', '--p1x': flight.p1x + 'px', '--p1y': flight.p1y + 'px', '--p2x': flight.p2x + 'px', '--p2y': flight.p2y + 'px', '--p3x': flight.p3x + 'px', '--p3y': flight.p3y + 'px', animationDelay: flight.delay + 'ms', imageRendering: 'pixelated' } as React.CSSProperties} />)}
  </div>, document.body);
}
