import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ASSETS } from '../../config/assets';
import { BUILD_CONFIG, ISLAND_CONFIG } from '../../config/gameConfig';
import { ITEM_NAMES } from '../../engine/items';
import type { BuildableType, IslandId, ProduceType } from '../../types/game';
export { animalQuote } from '../../engine/economy';

export const islandIds = Object.keys(ISLAND_CONFIG) as IslandId[];
export const buildItems = (Object.keys(BUILD_CONFIG) as BuildableType[]).filter(
  (key) => key !== 'ruin_damaged' && key !== 'tree_stump_damaged',
);
export const produceNames: Record<ProduceType, string> = ITEM_NAMES;
export const buildDescriptions: Record<BuildableType, string> = {
  fence: '围成闭合牧场，圈内产速 +25%',
  fence_gate: '保持围栏闭合，员工可进出，动物无法逃出',
  deco_golden_gate: '仅雇员通行，闭合圈内产速 ×1.35',
  deco_lighthouse_mini: '周围 2 格内动物心情恢复速度 +50%',
  hay_trough: '附近成长 +40%，产速 +20%',
  barn_shed: '每 8 秒自动收获本岛产物，每岛限一座',
  tree_oak: '为草地添一片树荫',
  tree_palm: '点缀海岛的热带风景',
  bush_flower: '用繁花装点牧场',
  rock_mossy: '铺陈自然的海岛景致',
  smithy: '打造人员专属装备',
  watchtower: '覆盖周围 5×5，自动发射椰子炮',
  ruin_damaged: '可支付原价 40% 修复',
  tree_stump_damaged: '清理后重新种植果树',
};
export const islandDescriptions: Record<IslandId, string> = {
  island_meadow: '海风轻拂的起点，商船停靠在东侧码头。',
  island_flower: '自带三处花丛与一棵橡树，扩展你的牧场。',
  island_tropical: '自带三棵椰子树，全岛产速 +15%。',
  island_snow: '雪地生态，羊驼与梅花鹿产速 +30%。',
};
export const islandArt: Record<IslandId, string> = {
  island_meadow: ASSETS.props.oak, island_flower: ASSETS.props.flower, island_tropical: ASSETS.props.palm, island_snow: ASSETS.textures.snow,
};
export const number = (value: number) => Math.round(value).toLocaleString('zh-CN');
export const duration = (seconds: number) => {
  const value = Math.max(0, Math.ceil(seconds));
  return value >= 60 ? Math.floor(value / 60) + '分' + (value % 60) + '秒' : value + '秒';
};
export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const rowStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 };

export function PixelImage({ src, alt = '', size = 25, className = 'pixel-icon' }: { src: string; alt?: string; size?: number; className?: string }) {
  return <img src={src} alt={alt} width={size} height={size} className={className} draggable={false} style={{ objectFit: 'contain', imageRendering: 'pixelated', flexShrink: 0 }} />;
}

export function Coin({ value }: { value: number }) {
  return <span className="palette-price tabular"><PixelImage src={ASSETS.icons.coin} className="coin-icon" size={18} />{number(value)} 金币</span>;
}

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export function useNow(enabled = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return now;
}

export function useHudBottom() {
  const [bottom, setBottom] = useState(96);
  useLayoutEffect(() => {
    const hud = document.getElementById('game-hud');
    if (!hud) return;
    const update = () => setBottom(hud.getBoundingClientRect().bottom);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(hud);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, []);
  return bottom;
}

export function ModalFrame({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const titleId = useId();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const background = Array.from(document.body.children).filter((item): item is HTMLElement => item instanceof HTMLElement && item !== backdrop.current && !item.contains(backdrop.current));
    const inertStates = background.map((item) => item.inert);
    background.forEach((item) => { item.inert = true; });
    const focusables = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') ?? []).filter((item) => !item.hidden && item.getClientRects().length > 0);
    const focusFirst = () => (panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[0] ?? panel.current)?.focus();
    focusFirst();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close.current(); }
      if (event.key !== 'Tab') return;
      const items = focusables();
      const first = items[0]; const last = items[items.length - 1];
      if (!first) { event.preventDefault(); panel.current?.focus(); return; }
      if (!panel.current?.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    };
    const onFocus = (event: FocusEvent) => { if (event.target instanceof Node && !panel.current?.contains(event.target)) focusFirst(); };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocus);
      background.forEach((item, index) => { item.inert = inertStates[index]; });
      if (previous?.isConnected && !previous.closest('[inert]')) previous.focus();
    };
  }, []);
  return createPortal(
    <motion.div ref={backdrop} className="modal-backdrop" style={{ position: 'fixed' }} initial={prefersReducedMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: 'easeOut' }} onPointerDown={(event) => { if (event.target === event.currentTarget) close.current(); }} onWheel={(event) => event.stopPropagation()}>
      <motion.div ref={panel} className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} style={{ overscrollBehavior: 'contain', overflowWrap: 'anywhere' }} initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: 'easeOut' }}>
        <header className="modal-header">
          <h2 id={titleId} className="modal-title">{title}</h2>
          <button type="button" className="modal-close" aria-label={'关闭' + title} onClick={onClose}>×</button>
        </header>
        {children}
      </motion.div>
    </motion.div>, document.body,
  );
}
