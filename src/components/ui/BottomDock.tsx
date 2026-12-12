import { Hand, Hammer, PawPrint, Trash2, Map, Users, type LucideIcon } from 'lucide-react';
import { useGameStore } from '../../store/useGameStore';
import type { ToolMode } from '../../types/game';

const tools: Array<{ mode: ToolMode | 'workers'; name: string; icon: LucideIcon }> = [
  { mode: 'interact', name: '互动', icon: Hand },
  { mode: 'build', name: '建造', icon: Hammer },
  { mode: 'livestock', name: '养殖与果园', icon: PawPrint },
  { mode: 'workers', name: '人员装备', icon: Users },
  { mode: 'demolish', name: '拆除', icon: Trash2 },
  { mode: 'buy-island', name: '海图/升阶', icon: Map },
];

export function BottomDock() {
  const mode = useGameStore((state) => state.toolMode);
  const modal = useGameStore((state) => state.activeModal);
  const setMode = useGameStore((state) => state.setMode);
  
  return <div className="dock-wrap">
    <nav className="dock" aria-label="牧场工具栏">
      {tools.map((tool) => {
        const active = tool.mode === 'workers' ? modal === 'phase2' && useGameStore.getState().phase2Panel === 'workers' : tool.mode === 'buy-island' ? modal === 'map' : tool.mode === mode || (tool.mode === 'interact' && mode === 'harvest');
        return <button key={tool.mode} type="button" className={'dock-button' + (active ? ' active' : '')} aria-pressed={active} title={tool.mode === 'demolish' ? '点击设施拆除并获得配置中的回收金币，按 Esc 退出' : tool.name} onClick={() => {
          if (tool.mode === 'workers') { setMode('interact'); useGameStore.getState().openPhase2Panel('workers'); }
          else if (tool.mode === 'buy-island') { setMode('interact'); useGameStore.getState().openPhase2Panel('island'); }
          else setMode(active && tool.mode !== 'interact' ? 'interact' : tool.mode);
        }}>
          <tool.icon aria-hidden="true" />
          <span>{tool.name}</span>
        </button>;
      })}
    </nav>
  </div>;
}
