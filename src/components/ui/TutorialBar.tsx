import { useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useGameStore } from '../../store/useGameStore';
import { ISLAND_CONFIG } from '../../config/gameConfig';
import { useHudBottom, useNow } from './uiShared';

const steps = [
  { title: '铺设至少 4 根木栅栏，围出一片牧场。', action: '开始建造', run: () => useGameStore.getState().setMode('build') },
  { title: '购买第一只绵羊或奶牛，让牧场热闹起来。', action: '挑选牛羊', run: () => useGameStore.getState().setMode('livestock') },
  { title: '收下牛羊产出的第一份羊毛或牛奶。', action: '一键收获', run: () => useGameStore.getState().harvestAll() },
  { title: '把牧场产物卖给商船上的老船长。', action: '打开商船', run: () => useGameStore.getState().setModal('merchant') },
  { title: '升至 Lv.2 后打开海图，购入你的第二座岛。', action: '查看海图', run: () => useGameStore.getState().setModal('map') },
];

export function TutorialBar() {
  const step = useGameStore((state) => state.tutorialStep);
  const dismissed = useGameStore((state) => state.tutorialDismissed);
  const [collapsed, setCollapsed] = useState(false);
  const hudBottom = useHudBottom();
  const raid=useGameStore(state=>state.pirateRaid);const clockOffset=useGameStore(state=>state.playMode==='online'?state.serverClockOffsetMs:0);const now=useNow();
  if(raid.phase==='warning'||raid.phase==='raiding')return <aside className={'tutorial raid-banner '+raid.effectiveMode} aria-label="海盗预警" style={{zIndex:8,top:hudBottom+8,maxWidth:'min(680px, calc(100vw - 28px))'}}><strong>{raid.phase==='warning'?'黑帆海盗接近':'海盗正在登岛'} · {Math.max(0,Math.ceil(((raid.phase==='warning'?raid.warningEndsAt:raid.raidEndsAt)-now-clockOffset)/1000))}s</strong><span>{ISLAND_CONFIG[raid.targetIslandId??'island_meadow'].name}</span><button className="wood-button" type="button" onClick={()=>{const s=useGameStore.getState();s.setActiveIsland(raid.targetIslandId??'island_meadow');s.openPhase2Panel('pirates');}}>前往迎战</button>{raid.phase==='warning'&&raid.effectiveMode!=='danger'&&<button className="wood-button" type="button" onClick={()=>useGameStore.getState().payPirateToll()}>付买路钱</button>}</aside>;
  if (dismissed) return null;
  const complete = step >= steps.length;
  const current = steps[Math.min(step, steps.length - 1)];
  return <aside className="tutorial" aria-label="新手任务" style={{ zIndex: 8, top: hudBottom + 8, maxWidth: 'min(680px, calc(100vw - 28px))', whiteSpace: 'normal' }}>
    <span className="tutorial-progress" aria-label={complete ? '新手任务已完成' : '第 ' + (step + 1) + ' 步，共 5 步'}>
      {steps.map((item, index) => <span key={item.title} className={'tutorial-dot' + (index < step ? ' done' : '')} style={index === step && !complete ? { background: 'var(--gold-coin)', outline: '1px solid var(--wood-dark)' } : undefined} />)}
    </span>
    {!collapsed && <>
      <span style={{ flex: '1 1 180px', minWidth: 0 }}>{complete ? '🎉 新手任务完成！继续扩建你的海岛牧场。' : '新手 ' + (step + 1) + '/5 · ' + current.title}</span>
      {!complete && <button type="button" className="wood-button" style={{ minHeight: 30, padding: '3px 8px', fontSize: 11 }} onClick={current.run}>{current.action}</button>}
    </>}
    <button type="button" className="icon-button" aria-expanded={!collapsed} aria-label={collapsed ? '展开新手任务' : '折叠新手任务'} title={collapsed ? '展开任务' : '折叠任务'} onClick={() => setCollapsed((value) => !value)} style={{ flex: '0 0 auto', width: 27, height: 27, border: '1px solid #a47b4a', borderBottomWidth: 2, borderRadius: 7, background: '#fffdf4', cursor: 'pointer' }}>{collapsed ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}</button>
    <button type="button" className="icon-button" aria-label="关闭新手任务" title="关闭新手任务" onClick={() => useGameStore.setState({ tutorialDismissed: true })} style={{ flex: '0 0 auto', width: 27, height: 27, border: '1px solid #a47b4a', borderBottomWidth: 2, borderRadius: 7, background: '#fffdf4', cursor: 'pointer' }}><X size={15} aria-hidden="true" /></button>
  </aside>;
}
