import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Globe2, LoaderCircle, Mail, RefreshCw, ShieldCheck, ShoppingBag, Trophy, UserRound } from 'lucide-react';
import { ASSETS, PRODUCE_ICON } from '../../config/assets';
import { EQUIPMENT_CONFIG } from '../../config/gameConfig';
import { ITEM_IDS, ITEM_NAMES } from '../../engine/items';
import { applyCloudSave, authenticateOnline, buyMarketListing, cancelMarketListing, claimOnlineMail, createMarketListing, getMarketListings, getOnlineLeaderboard, getOnlineMail, readOnlineIdentity, refreshOnlineSave, syncOnlineSave, type OnlineMail } from '../../engine/onlineApi';
import { useGameStore } from '../../store/useGameStore';
import type { MarketIdentity } from '../../types/game';
import { number, PixelImage } from './uiShared';

type HubTab = 'boards' | 'market' | 'mail' | 'account';
type BoardTab = 'coins' | 'total' | 'level' | 'current' | 'best';
const boardLabels: Record<BoardTab, string> = { coins: '金币榜', total: '总收益榜', level: '等级榜', current: '当前存活', best: '历史最长' };
const categories = [{ id: '', label: '全部' }, { id: 'produce', label: '产物' }, { id: 'fruit', label: '水果' }, { id: 'golden', label: '黄金产物' }, { id: 'equipment', label: '装备' }];
const fruits = new Set(['apple', 'orange', 'coconut', 'peach']);
const categoryFor = (id: string) => id.startsWith('golden_') ? 'golden' : fruits.has(id) ? 'fruit' : 'produce';
const itemName = (id: string) => (ITEM_NAMES as Record<string, string>)[id] ?? EQUIPMENT_CONFIG[id]?.name ?? id;
const itemIcon = (id: string) => (PRODUCE_ICON as Record<string, string>)[id] ?? ASSETS.icons.chest;
const elapsed = (seconds: number) => { const value = Math.max(0, Math.floor(seconds)); return value >= 86400 ? Math.floor(value / 86400) + '天 ' + Math.floor(value % 86400 / 3600) + '小时' : value >= 3600 ? Math.floor(value / 3600) + '小时' : Math.floor(value / 60) + '分'; };

export function OnlineHubModal() {
  const playMode = useGameStore((state) => state.playMode);
  const identity = useGameStore((state) => state.marketIdentity);
  const inventory = useGameStore((state) => state.inventory);
  const equipmentBag = useGameStore((state) => state.equipmentBag);
  const coins = useGameStore((state) => state.coins);
  const level = useGameStore((state) => state.level);
  const [tab, setTab] = useState<HubTab>('boards');
  const [board, setBoard] = useState<BoardTab>('coins');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('price_asc');
  const [listings, setListings] = useState<Awaited<ReturnType<typeof getMarketListings>>['listings']>([]);
  const [mail, setMail] = useState<OnlineMail[]>([]);
  const [leaderboard, setLeaderboard] = useState<Awaited<ReturnType<typeof getOnlineLeaderboard>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [registering, setRegistering] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [listingItem, setListingItem] = useState('');
  const [listingQuantity, setListingQuantity] = useState(1);
  const [listingPrice, setListingPrice] = useState(20);
  const localIdentity = useMemo(() => identity ?? (playMode === 'online' ? readOnlineIdentity() : null), [identity, playMode]);

  const refresh = useCallback(async (target: MarketIdentity | null = localIdentity) => {
    if (!target) return;
    setLoading(true); setError('');
    try {
      if (tab === 'boards') {
        const kind = board === 'level' ? 'level' : board === 'current' || board === 'best' ? 'survival' : 'coins';
        const range = board === 'total' ? 'total' : board === 'best' ? 'best' : board === 'current' ? 'current' : undefined;
        setLeaderboard(await getOnlineLeaderboard(target, kind, range));
      } else if (tab === 'market') setListings((await getMarketListings(target, category || undefined)).listings);
      else if (tab === 'mail') setMail((await getOnlineMail(target)).mail);
      else if (tab === 'account') return;
    } catch (caught) { setError(caught instanceof Error ? caught.message : '读取联机数据失败'); }
    finally { setLoading(false); }
  }, [board, category, localIdentity, tab]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (playMode !== 'online' || identity) return;
    const saved = readOnlineIdentity();
    if (!saved) return;
    let cancelled = false;
    void refreshOnlineSave(saved).then(() => { if (!cancelled) setNotice('已载入 ' + saved.nickname + ' 的联机云档。'); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [identity, playMode]);
  useEffect(() => { if (localIdentity) void refresh(localIdentity); }, [localIdentity, tab, board, category, refresh]);
  useEffect(() => {
    if (playMode !== 'online' || !localIdentity) return;
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.type === 'mail_arrived' && detail.playerId === localIdentity.id) setNotice('市场商品已售出，款项已存入邮箱。');
      void refreshRef.current(localIdentity);
    };
    window.addEventListener('online-market-event', receive);
    return () => window.removeEventListener('online-market-event', receive);
  }, [localIdentity?.id, playMode]);

  const authenticate = async (event: React.FormEvent) => {
    event.preventDefault(); setBusyId('auth'); setError(''); setNotice('');
    try {
      const result = await authenticateOnline(username, password, nickname || username, registering);
      applyCloudSave(result.identity, result.save);
      useGameStore.getState().openPhase2Panel('online');
      setNotice('已安全载入 ' + result.identity.nickname + ' 的独立联机云档。');
      setTab('boards');
    } catch (caught) { setError(caught instanceof Error ? caught.message : '账号验证失败'); }
    finally { setBusyId(''); }
  };
  const doBuy = async (id: string) => {
    if (!localIdentity) return; setBusyId(id); setError('');
    try { const receipt = await buyMarketListing(localIdentity, id); setNotice('成交成功：支付 ' + number(receipt.gross) + ' 金币，含税 ' + number(receipt.tax) + '。'); await refresh(localIdentity); }
    catch (caught) { setError(caught instanceof Error ? caught.message : '购买失败'); } finally { setBusyId(''); }
  };
  const doCancel = async (id: string) => {
    if (!localIdentity) return; setBusyId(id); setError('');
    try { await cancelMarketListing(localIdentity, id); setNotice('挂单已撤销，商品已退回云档。'); await refresh(localIdentity); }
    catch (caught) { setError(caught instanceof Error ? caught.message : '撤单失败'); } finally { setBusyId(''); }
  };
  const doClaim = async (id: string) => {
    if (!localIdentity) return; setBusyId(id); setError('');
    try { const result = await claimOnlineMail(localIdentity, id); setNotice('已领取邮件，到账 ' + number(result.coins) + ' 金币。'); await refresh(localIdentity); }
    catch (caught) { setError(caught instanceof Error ? caught.message : '领取失败'); } finally { setBusyId(''); }
  };
  const createListing = async (event: React.FormEvent) => {
    event.preventDefault(); if (!localIdentity || !listingItem) return; setBusyId('listing'); setError('');
    const item = equipmentBag.find((entry) => entry.uid === listingItem);
    const id = item?.templateId ?? listingItem;
    try {
      await createMarketListing(localIdentity, { category: item ? 'equipment' : categoryFor(id), itemId: id, quantity: item ? 1 : listingQuantity, unitPrice: listingPrice, ...(item ? { itemPayload: item as unknown as Record<string, unknown> } : {}) });
      setNotice('挂单已发布，24 小时内可由其他岛主购买。'); setListingItem(''); await refresh(localIdentity);
    } catch (caught) { setError(caught instanceof Error ? caught.message : '挂单失败'); } finally { setBusyId(''); }
  };

  const visibleListings = listings.filter((entry) => (itemName(entry.itemId) + ' ' + entry.itemId + ' ' + entry.sellerNickname).toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => sort === 'created_desc' ? b.createdAt - a.createdAt : sort === 'price_desc' ? b.unitPrice - a.unitPrice : a.unitPrice - b.unitPrice);
  const claimMail = mail.filter((message) => !message.claimed).length;
  const tabs: Array<{ id: HubTab; label: string; icon: typeof Trophy }> = [
    { id: 'boards', label: '排行榜', icon: Trophy }, { id: 'market', label: '交易市场', icon: ShoppingBag },
    { id: 'mail', label: '邮箱' + (claimMail ? ' · ' + claimMail : ''), icon: Mail }, { id: 'account', label: '账号', icon: UserRound },
  ];

  return <div className="p2-content p2-online-hub">
    <nav className="p2-online-tabs" role="tablist" aria-label="联机中心分页">{tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}><Icon size={15} /><span>{label}</span></button>)}</nav>
    {localIdentity ? <div className="p2-online-status"><span><span className="p2-online-dot" />{localIdentity.nickname} · 云档已连接</span><button type="button" className="icon-button" aria-label="刷新联机数据" title="刷新联机数据" disabled={loading} onClick={() => void refresh(localIdentity)}><RefreshCw size={15} className={loading ? 'spinning' : ''} /></button></div> : <div className="p2-online-status"><span><Globe2 size={15} />{playMode === 'offline' ? '当前单机档与联机云档隔离' : '登录后载入独立联机云档'}</span></div>}
    {notice && <div className="p2-online-notice" role="status"><BadgeCheck size={15} />{notice}</div>}
    {error && <div className="p2-online-error" role="alert">{error}</div>}

    {tab === 'account' && <section className="p2-online-section">
      {localIdentity ? <div className="p2-account-card"><ShieldCheck size={28} /><div><strong>{localIdentity.nickname}</strong><span>@{localIdentity.username}</span><small>联机档与单机进度分别保存，不会互相覆盖。</small></div><button type="button" className="wood-button" onClick={() => { void syncOnlineSave(localIdentity).catch(() => undefined).finally(() => { localStorage.removeItem('create-world-online-auth-v1'); useGameStore.getState().restoreOfflineSave(); }); }}>退出联机</button></div> : <form className="p2-auth-form" onSubmit={(event) => void authenticate(event)}>
        <div className="p2-auth-heading"><Globe2 size={25} /><div><strong>{registering ? '创建联机账号' : '登录联机账号'}</strong><small>使用本地服务账号载入独立云端进度</small></div></div>
        {registering && <label>岛主昵称<input autoComplete="nickname" maxLength={24} value={nickname} onChange={(event) => setNickname(event.target.value)} required /></label>}
        <label>账号<input autoComplete="username" minLength={3} maxLength={24} value={username} onChange={(event) => setUsername(event.target.value)} required /></label>
        <label>密码<input type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={8} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        <button type="submit" className="wood-button primary" disabled={busyId === 'auth'}>{busyId === 'auth' ? <LoaderCircle className="spinning" size={16} /> : <ShieldCheck size={16} />}{registering ? '创建账号并载入云档' : '登录并载入云档'}</button>
        <button type="button" className="p2-text-button" onClick={() => setRegistering((value) => !value)}>{registering ? '已有账号？登录' : '首次联机？创建账号'}</button>
      </form>}
    </section>}

    {!localIdentity && tab !== 'account' && <div className="p2-online-empty"><ShieldCheck size={28} /><strong>登录后访问联机数据</strong><span>请先打开「账号」页登录或注册。</span><button type="button" className="wood-button" onClick={() => setTab('account')}>前往账号</button></div>}

    {localIdentity && tab === 'boards' && <section className="p2-online-section">
      <div className="p2-online-subtabs" role="tablist" aria-label="排行榜类型">{(['coins', 'total', 'level', 'current', 'best'] as BoardTab[]).map((id) => <button type="button" key={id} role="tab" aria-selected={board === id} className={board === id ? 'active' : ''} onClick={() => setBoard(id)}>{boardLabels[id]}</button>)}</div>
      {(board === 'current' || board === 'best') && <p className="p2-survival-guide">联机海域演进：未满 7 天 🟢治愈 → 7 天至未满 30 天 🟠普通 → 满 30 天起 🔴危险（服务端权威计时）</p>}
      {leaderboard?.entries.length ? <div className="p2-online-list">{leaderboard.entries.map((entry) => { const value = board === 'coins' ? number(entry.coins ?? 0) + ' 金币' : board === 'total' ? number(entry.totalEarned ?? 0) + ' 金币' : board === 'level' ? 'Lv.' + entry.level + ' · ' + number(entry.xp ?? 0) + ' XP' : elapsed(entry.survivalSeconds ?? 0); const modeIcon = ('mode_' + (entry.pirateStage ?? 'cozy')) as keyof typeof ASSETS.icons; const modeTitle = '当前阶段：' + (entry.pirateStage === 'danger' ? '危险' : entry.pirateStage === 'normal' ? '普通' : '治愈'); return <article className={'p2-online-row' + (entry.playerId === localIdentity.id ? ' mine' : '')} key={entry.playerId}><strong className="p2-rank">{entry.rank <= 3 ? <Trophy size={15} /> : '#' + entry.rank}</strong><span className="p2-player-name">{entry.nickname}{entry.playerId === localIdentity.id && <small>我</small>}{(board==='coins'||board==='total')&&<small>Lv.{entry.level} · {entry.islandsOwned} 座岛</small>}{board==='level'&&<small>最高 Tier {entry.maxIslandTier ?? 1} · 击退 {entry.piratesDefeated ?? 0}</small>}{(board==='current'||board==='best')&&<small>击退 {entry.piratesDefeated ?? 0} 次</small>}</span><strong>{value}</strong>{(board === 'current' || board === 'best') && <span className="p2-survival-stage" role="img" title={modeTitle} aria-label={modeTitle}><PixelImage src={ASSETS.icons[modeIcon]} size={20} /></span>}</article>; })}</div> : <div className="p2-online-empty">{loading ? '正在读取排行榜…' : '榜单暂无数据'}</div>}
      {leaderboard?.me && <div className="p2-online-footer">我的排名 #{leaderboard.me.rank}{leaderboard.me.differenceToPrevious > 0 ? ' · 距上一名 ' + number(leaderboard.me.differenceToPrevious) : ' · 当前榜首'}</div>}
    </section>}

    {localIdentity && tab === 'market' && <section className="p2-online-section">
      <form className="p2-market-create" onSubmit={(event) => void createListing(event)}><div className="p2-market-create-title"><strong>发布挂单</strong><small>销售云档库存，成交后扣除 {level >= 7 ? 3 : 5}% 税费</small></div>
        <select aria-label="选择挂单商品" value={listingItem} onChange={(event) => { const id = event.target.value; setListingItem(id); const item = equipmentBag.find((entry) => entry.uid === id); setListingPrice(item ? EQUIPMENT_CONFIG[item.templateId]?.price ?? 100 : 20); }} required><option value="">选择商品</option>{ITEM_IDS.filter((id) => (inventory[id] ?? 0) > 0).map((id) => <option value={id} key={id}>{itemName(id)} · 库存 {inventory[id]}</option>)}{equipmentBag.filter((item) => !item.equippedByWorkerId).map((item) => <option value={item.uid} key={item.uid}>{itemName(item.templateId)} · 装备</option>)}</select>
        {!equipmentBag.some((item) => item.uid === listingItem) && <label>数量<input type="number" min={1} max={999} value={listingQuantity} onChange={(event) => setListingQuantity(Math.max(1, Number(event.target.value)))} /></label>}
        <label>单价<input type="number" min={1} max={999999} value={listingPrice} onChange={(event) => setListingPrice(Math.max(1, Number(event.target.value)))} /></label><button type="submit" className="wood-button primary" disabled={!listingItem || busyId === 'listing'}>发布</button></form>
      <div className="p2-online-subtabs" role="tablist" aria-label="商品类型筛选">{categories.map((item) => <button type="button" role="tab" aria-selected={category === item.id} className={category === item.id ? 'active' : ''} key={item.id} onClick={() => setCategory(item.id)}>{item.label}</button>)}</div>
      <div className="p2-market-search"><input aria-label="搜索市场商品" placeholder="搜索商品或岛主" value={search} onChange={(event) => setSearch(event.target.value)} /><select aria-label="市场排序" value={sort} onChange={(event) => setSort(event.target.value)}><option value="price_asc">单价从低到高</option><option value="price_desc">单价从高到低</option><option value="created_desc">最新发布</option></select></div>
      <div className="p2-online-list">{visibleListings.map((listing) => <article className="p2-online-row p2-market-row" key={listing.id}><PixelImage src={itemIcon(listing.itemId)} size={34} /><span className="p2-player-name"><strong>{itemName(listing.itemId)}</strong><small>{listing.sellerNickname} · ×{listing.quantity}</small></span><strong>{number(listing.totalPrice)} 金</strong>{listing.sellerId === localIdentity.id ? <button type="button" className="wood-button" disabled={busyId === listing.id} onClick={() => void doCancel(listing.id)}>撤单</button> : <button type="button" className="wood-button primary" disabled={busyId === listing.id || coins < listing.totalPrice} onClick={() => void doBuy(listing.id)}>{busyId === listing.id ? '处理中' : '购买'}</button>}</article>)}{!visibleListings.length && <div className="p2-online-empty">{loading ? '正在读取市场…' : '此分类暂无挂单'}</div>}</div>
    </section>}

    {localIdentity && tab === 'mail' && <section className="p2-online-section"><div className="p2-mail-summary"><Mail size={17} />待领取邮件 {claimMail}</div><div className="p2-online-list">{mail.map((message) => <article className={'p2-online-row p2-mail-row' + (message.claimed ? ' claimed' : '')} key={message.id}><span className="p2-mail-mark"><Mail size={17} /></span><span className="p2-player-name"><strong>{message.title}</strong><small>{new Date(message.createdAt).toLocaleString('zh-CN')} · {message.items.map((item) => itemName(item.itemId) + ' ×' + item.quantity).join('、') || '金币附件'}</small></span><strong>{number(message.coins)} 金</strong>{message.claimed ? <span className="p2-claimed">已领取</span> : <button type="button" className="wood-button primary" disabled={busyId === message.id} onClick={() => void doClaim(message.id)}>领取</button>}</article>)}{!mail.length && <div className="p2-online-empty">邮箱暂无邮件</div>}</div></section>}
  </div>;
}
