import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, ChevronDown, Globe2, LoaderCircle, Mail, MessageCircle, RefreshCw, Search, Send, ShieldCheck, ShoppingBag, Trophy, UserPlus, Users, UserRound, X } from 'lucide-react';
import { AVATAR_IDS, type AvatarId, type ChatChannel, type ChatMessage, type ConversationsResponse, type FriendRequestItem, type FriendSummary, type FriendsResponse, type ListingCard, type MarketCategory, type OnlineRealtimeEvent, type PlayerProfile } from '../../../shared/protocol';
import { ASSETS } from '../../config/assets';
import { EQUIPMENT_CONFIG } from '../../config/gameConfig';
import { ITEM_IDS, ITEM_NAMES } from '../../engine/items';
import { blockOnlinePlayer, buyMarketListing, cancelMarketListing, claimOnlineMail, createMarketListing, getChatConversations, getChatMessages, getMarketListings, getOnlineFriends, getOnlineLeaderboard, getOnlineMail, getOnlineProfile, markChatRead, readOnlineIdentity, refreshOnlineUnread, removeOnlineFriend, respondFriendRequest, searchOnlinePlayers, sendChatMessage, sendFriendRequest, syncOnlineSave, authenticateOnline, applyCloudSave, unblockOnlinePlayer, updateOnlineAvatar, type OnlineMail } from '../../engine/onlineApi';
import { useGameStore } from '../../store/useGameStore';
import type { MarketIdentity } from '../../types/game';
import { ItemIconBadge } from './ItemIconBadge';
import { ModalFrame, number, PixelImage } from './uiShared';
import '../../phase4.css';

type Tab = 'overview' | 'market' | 'boards' | 'social' | 'chat' | 'mail' | 'account';
type Board = 'coins' | 'total' | 'level' | 'current' | 'best';
type ChatTarget = { channel: ChatChannel; peerId?: string; label?: string };
type InventoryChoice = { key: string; itemId: string; category: MarketCategory; quantity: number; equipmentUid?: string; name: string };

const tabs: Array<{ id: Tab; label: string; icon: typeof Globe2 }> = [
  { id: 'overview', label: '港湾总览', icon: Globe2 }, { id: 'market', label: '海港交易所', icon: ShoppingBag },
  { id: 'boards', label: '海域榜单', icon: Trophy }, { id: 'social', label: '社交与好友', icon: Users },
  { id: 'chat', label: '港湾聊天', icon: MessageCircle }, { id: 'mail', label: '港湾邮箱', icon: Mail },
  { id: 'account', label: '账号与云档', icon: UserRound },
];
const boardTabs: Array<{ id: Board; label: string }> = [
  { id: 'coins', label: '现持金币' }, { id: 'total', label: '累计收益' }, { id: 'level', label: '岛主等级' },
  { id: 'current', label: '当前存活' }, { id: 'best', label: '历史最长' },
];
const categories: Array<{ id: MarketCategory | ''; label: string }> = [
  { id: '', label: '全部' }, { id: 'produce', label: '畜牧产物' }, { id: 'fruit', label: '水果' },
  { id: 'golden', label: '黄金产物' }, { id: 'equipment', label: '装备' },
];
const avatarLabels: Record<AvatarId, string> = { merchant_captain: '船长', rancher: '牧工', gardener: '园丁', guard: '卫兵', sheep: '绵羊', cow: '奶牛', alpaca: '羊驼', deer: '梅花鹿' };
const avatarIcons: Record<AvatarId, string> = { merchant_captain: ASSETS.captain, rancher: ASSETS.workers.rancher, gardener: ASSETS.workers.gardener, guard: ASSETS.workers.guard, sheep: ASSETS.animals.sheep.adultIdle, cow: ASSETS.animals.cow.adultIdle, alpaca: ASSETS.animals.alpaca.adultIdle, deer: ASSETS.animals.deer.adultIdle };
const rarityLabels: Record<string, string> = { common: '普通', uncommon: '精良', rare: '稀有', epic: '史诗' };
const dmKey = (peerId: string) => `dm:${peerId}`;
const displayName = (id: string) => (ITEM_NAMES as Record<string, string>)[id] ?? EQUIPMENT_CONFIG[id]?.name ?? id;
const categoryFor = (id: string): MarketCategory => id.startsWith('golden_') ? 'golden' : ['apple', 'orange', 'coconut', 'peach'].includes(id) ? 'fruit' : 'produce';
const basePrices: Record<string, number> = { egg: 14, wool: 25, milk: 55, truffle: 95, alpaca_wool: 170, dewdrop: 310, fertilizer: 20, golden_egg: 28, golden_wool: 50, golden_milk: 110, golden_truffle: 190, golden_alpaca_wool: 340, golden_dewdrop: 620, apple: 24, orange: 36, coconut: 62, peach: 145, golden_apple: 48, golden_orange: 72, golden_coconut: 124, golden_peach: 290, oak_crook: 120, golden_shears: 550, copper_can: 220, spirit_can: 800, iron_sword: 260, pirate_cutlass: 900, straw_hat: 90, captain_hat: 600, oak_shield: 200, clover_charm: 420 };
const boardFor = (board: Board) => board === 'level' ? ['level', undefined] as const : board === 'current' ? ['survival', 'current'] as const : board === 'best' ? ['survival', 'best'] as const : ['coins', board === 'total' ? 'total' : undefined] as const;
const stageLabel = (stage: string) => stage === 'danger' ? '🔴 危险海域' : stage === 'normal' ? '🟠 普通海域' : '🟢 治愈海域';
const elapsed = (seconds: number) => seconds >= 86400 ? `${Math.floor(seconds / 86400)}天 ${Math.floor(seconds % 86400 / 3600)}小时` : seconds >= 3600 ? `${Math.floor(seconds / 3600)}小时 ${Math.floor(seconds % 3600 / 60)}分` : `${Math.floor(seconds / 60)}分`;

function PlayerAvatar({ id, avatarId, size = 42 }: { id: string; avatarId?: AvatarId; size?: number }) {
  const avatar = avatarId ?? 'merchant_captain';
  return <span className="p4-avatar" style={{ width: size, height: size }}><PixelImage src={avatarIcons[avatar]} alt={id} size={size - 8} /></span>;
}

function PlayerActions({ player, identity, onDone, onOpenChat }: { player: { id: string; nickname: string; avatarId?: AvatarId }; identity: MarketIdentity; onDone: (text: string) => void; onOpenChat: (peerId: string) => void }) {
  const [busy, setBusy] = useState(false);
  const invite = async () => {
    setBusy(true);
    try { await sendFriendRequest(identity, player.id); onDone(`已向 ${player.nickname} 发送好友申请。`); }
    catch (error) { onDone(error instanceof Error ? error.message : '好友申请发送失败。'); }
    finally { setBusy(false); }
  };
  return <div className="p4-player-actions"><button className="p4-small-button" type="button" disabled={busy} onClick={() => void invite()}><UserPlus size={14} />加好友</button><button className="p4-small-button" type="button" onClick={() => onOpenChat(player.id)}><MessageCircle size={14} />私聊</button></div>;
}

export function OnlineWorldModal() {
  const active = useGameStore((state) => state.activeModal === 'online');
  const tab = useGameStore((state) => state.onlineTab);
  const peerId = useGameStore((state) => state.onlineChatPeerId);
  const identityInStore = useGameStore((state) => state.marketIdentity);
  const playMode = useGameStore((state) => state.playMode);
  const identity = useMemo(() => identityInStore ?? (playMode === 'online' ? readOnlineIdentity() : null), [identityInStore, playMode]);
  const coins = useGameStore((state) => state.coins);
  const level = useGameStore((state) => state.level);
  const xp = useGameStore((state) => state.xp);
  const islands = useGameStore((state) => state.islands);
  const inventory = useGameStore((state) => state.inventory);
  const equipmentBag = useGameStore((state) => state.equipmentBag);
  const survival = useGameStore((state) => state.survival);
  const serverStage = useGameStore((state) => state.serverPirateMode);
  const connected = useGameStore((state) => state.onlineConnected);
  const unread = useGameStore((state) => state.onlineUnread);
  const setModal = useGameStore((state) => state.setModal);
  const openOnlineModal = useGameStore((state) => state.openOnlineModal);
  const [board, setBoard] = useState<Board>('coins');
  const [leaderboard, setLeaderboard] = useState<Awaited<ReturnType<typeof getOnlineLeaderboard>> | null>(null);
  const [overviewRanks, setOverviewRanks] = useState<{ coins: number | null; level: number | null; survival: number | null }>({ coins: null, level: null, survival: null });
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [listings, setListings] = useState<Awaited<ReturnType<typeof getMarketListings>>['listings']>([]);
  const [mail, setMail] = useState<OnlineMail[]>([]);
  const [friendsData, setFriendsData] = useState<FriendsResponse | null>(null);
  const [conversations, setConversations] = useState<ConversationsResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [chatShareOpen, setChatShareOpen] = useState(false);
  const [chatShareListings, setChatShareListings] = useState<Awaited<ReturnType<typeof getMarketListings>>['listings']>([]);
  const [chatTarget, setChatTarget] = useState<ChatTarget>({ channel: 'world' });
  const [messageMenu, setMessageMenu] = useState<{ id: string; nickname: string; avatarId: AvatarId } | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<MarketCategory | ''>('');
  const [marketScope, setMarketScope] = useState<'all' | 'mine'>('all');
  const [marketSearch, setMarketSearch] = useState('');
  const [searchPlayer, setSearchPlayer] = useState('');
  const [players, setPlayers] = useState<FriendSummary[]>([]);
  const [searchedPlayers, setSearchedPlayers] = useState(false);
  const [managingFriendId, setManagingFriendId] = useState<string | null>(null);
  const [listingPicker, setListingPicker] = useState(false);
  const [listingItem, setListingItem] = useState('');
  const [listingCategory, setListingCategory] = useState<MarketCategory | ''>('');
  const [listingQuantity, setListingQuantity] = useState(1);
  const [listingPrice, setListingPrice] = useState(20);
  const [shareListingId, setShareListingId] = useState<string | null>(null);
  const [targetListingId, setTargetListingId] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [registering, setRegistering] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [order, setOrder] = useState('price_asc');
  const messageListRef = useRef<HTMLDivElement>(null);
  const scrollAnchorRef = useRef<{ height: number; top: number } | null>(null);
  const readQueueRef = useRef(new Map<string, Promise<unknown>>());
  const readTargetRef = useRef(new Map<string, number>());

  const showNotice = (message: string) => { setNotice(message); setError(''); };
  const showError = (message: unknown) => { setError(message instanceof Error ? message.message : '联机操作失败'); setNotice(''); };
  const chooseTab = (next: Tab) => { openOnlineModal(next, next === 'chat' ? peerId : null); };

  const chatConversationKey = (target: ChatTarget) => target.channel === 'dm' && target.peerId ? dmKey(target.peerId) : target.channel;
  const readThrough = useCallback((messageId: number, target = chatTarget) => {
    if (!identity || !messageId) return Promise.resolve();
    const key = chatConversationKey(target);
    const lastReadMessageId = Math.max(readTargetRef.current.get(key) ?? 0, messageId);
    readTargetRef.current.set(key, lastReadMessageId);
    const previous = readQueueRef.current.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => markChatRead(identity, key, lastReadMessageId)).then(() => refreshOnlineUnread(identity));
    readQueueRef.current.set(key, next);
    return next;
  }, [identity, chatTarget]);

  const refreshTab = useCallback(async () => {
    if (!identity) return;
    setLoading(true);
    try {
      if (tab === 'overview') {
        const [profileResult, friendsResult, coinResult, levelResult, survivalResult] = await Promise.all([
          getOnlineProfile(identity), getOnlineFriends(identity), getOnlineLeaderboard(identity, 'coins'),
          getOnlineLeaderboard(identity, 'level'), getOnlineLeaderboard(identity, 'survival', 'current'),
        ]);
        setProfile(profileResult.player);
        setFriendsData(friendsResult);
        setOverviewRanks({ coins: coinResult.me?.rank ?? null, level: levelResult.me?.rank ?? null, survival: survivalResult.me?.rank ?? null });
      } else if (tab === 'account') {
        setProfile((await getOnlineProfile(identity)).player);
      } else if (tab === 'market') {
        const response = await getMarketListings(identity, selectedCategory || undefined);
        setListings(response.listings);
        if (targetListingId) {
          const found = response.listings.some((listing) => listing.id === targetListingId);
          if (found) {
            window.setTimeout(() => document.getElementById(`market-listing-${targetListingId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
          } else showNotice('该分享挂单已售出、撤销或过期，已显示当前在售商品。');
          setTargetListingId(null);
        }
      } else if (tab === 'boards') {
        const [kind, range] = boardFor(board);
        setLeaderboard(await getOnlineLeaderboard(identity, kind, range));
      } else if (tab === 'mail') setMail((await getOnlineMail(identity)).mail);
      else if (tab === 'social') setFriendsData(await getOnlineFriends(identity));
      else if (tab === 'chat') {
        const [result, friendsResult] = await Promise.all([getChatConversations(identity), getOnlineFriends(identity).catch(() => null)]);
        setConversations(result);
        if (friendsResult) setFriendsData(friendsResult);
        if (chatTarget.channel === 'dm' && !chatTarget.peerId) {
          const preferred = peerId ?? result.conversations[0]?.peer.id;
          if (preferred) setChatTarget({ channel: 'dm', peerId: preferred, label: result.conversations.find((item) => item.peer.id === preferred)?.peer.nickname });
          else setChatTarget({ channel: 'world' });
        }
      }
      await refreshOnlineUnread(identity);
    } catch (caught) { showError(caught); }
    finally { setLoading(false); }
  }, [identity, tab, selectedCategory, board, chatTarget.channel, chatTarget.peerId, peerId, targetListingId]);

  useEffect(() => { if (active && identity) void refreshTab(); }, [active, refreshTab, identity]);
  useEffect(() => {
    if (!identity || playMode !== 'online') { setProfile(null); return; }
    let cancelled = false;
    void getOnlineProfile(identity).then(({ player }) => {
      if (!cancelled && useGameStore.getState().playMode === 'online' && useGameStore.getState().marketIdentity?.id === identity.id) setProfile(player);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [identity, playMode]);
  useEffect(() => {
    if (!active || !identity) return;
    const handleEvent = (event: Event) => {
      const detail = (event as CustomEvent<OnlineRealtimeEvent>).detail;
      if (detail.type === 'mail_arrived' && detail.playerId === identity.id) void refreshOnlineUnread(identity);
      if (detail.type === 'chat_message') {
        const message = detail.message;
        const relevant = chatTarget.channel === message.channel && (message.channel !== 'dm' || message.senderId === chatTarget.peerId || message.recipientId === chatTarget.peerId);
        if (relevant) {
          setMessages((current) => current.some((entry) => entry.id === message.id) ? current : [...current, message].sort((a, b) => a.id - b.id));
          if (message.senderId !== identity.id) void readThrough(message.id, chatTarget).catch(showError);
        } else if (message.senderId !== identity.id) void refreshOnlineUnread(identity);
        if (message.channel !== 'world') void getChatConversations(identity).then(setConversations).catch(() => undefined);
      }
      if (detail.type === 'friend_request' || detail.type === 'friend_updated' || detail.type === 'presence_update') {
        if (tab === 'social' || tab === 'overview' || tab === 'chat') void getOnlineFriends(identity).then(setFriendsData).catch(showError);
        void refreshOnlineUnread(identity);
      }
      if (detail.type === 'listing_created' || detail.type === 'listing_sold') void getMarketListings(identity, selectedCategory || undefined).then((result) => setListings(result.listings)).catch(showError);
    };
    window.addEventListener('online-market-event', handleEvent);
    return () => window.removeEventListener('online-market-event', handleEvent);
  }, [active, identity, tab, chatTarget, selectedCategory, readThrough]);

  useEffect(() => {
    if (!active || tab !== 'chat' || !identity) return;
    setMessages([]);
    setHasMoreMessages(false);
    let cancelled = false;
    void getChatMessages(identity, chatTarget.channel, { peerId: chatTarget.peerId }).then(async (result) => {
      if (cancelled) return;
      setMessages(result.messages);
      setHasMoreMessages(result.hasMore);
      const last = result.messages.at(-1);
      if (last) await readThrough(last.id, chatTarget);
    }).catch(showError);
    return () => { cancelled = true; };
  }, [active, tab, identity, chatTarget.channel, chatTarget.peerId, readThrough]);

  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list) return;
    if (scrollAnchorRef.current) {
      const anchor = scrollAnchorRef.current;
      list.scrollTop = anchor.top + (list.scrollHeight - anchor.height);
      scrollAnchorRef.current = null;
    } else list.scrollTop = list.scrollHeight;
  }, [messages]);

  const inventoryChoices = useMemo<InventoryChoice[]>(() => [
    ...ITEM_IDS.filter((id) => (inventory[id] ?? 0) > 0).map((itemId) => ({ key: itemId, itemId, category: categoryFor(itemId), quantity: inventory[itemId] ?? 0, name: displayName(itemId) })),
    ...equipmentBag.filter((item) => !item.equippedByWorkerId).map((item) => ({ key: `equipment:${item.templateId}:${item.uid}`, itemId: item.templateId, category: 'equipment' as const, quantity: 1, equipmentUid: item.uid, name: displayName(item.templateId) })),
  ], [inventory, equipmentBag]);
  const selectedListing = inventoryChoices.find((item) => item.key === listingItem);
  const listingBase = selectedListing ? basePrices[selectedListing.itemId] ?? 1 : 1;
  const minPrice = Math.ceil(listingBase * 0.8);
  const maxPrice = Math.floor(listingBase * 3.5);
  const taxRate = level >= 7 ? 0.03 : 0.05;
  const listingTotal = listingPrice * listingQuantity;
  const expectedNet = listingTotal - Math.floor(listingTotal * taxRate);
  const visibleListings = listings.filter((entry) => (marketScope === 'all' || entry.sellerId === identity?.id)
    && (displayName(entry.itemId) + entry.itemId + entry.sellerNickname).toLowerCase().includes(marketSearch.trim().toLowerCase()))
    .sort((a, b) => order === 'price_asc' ? a.unitPrice - b.unitPrice : order === 'price_desc' ? b.unitPrice - a.unitPrice : b.createdAt - a.createdAt);
  const oldestTier = Math.max(1, ...Object.values(islands).filter((island) => island.unlocked).map((island) => island.tier));
  const ownedIslands = Object.values(islands).filter((island) => island.unlocked).length;
  const survivalSeconds = survival.currentSurvivalSeconds;
  const nextStageSeconds = serverStage === 'cozy' ? 7 * 86400 : serverStage === 'normal' ? 30 * 86400 : 0;
  const nextStageRemaining = Math.max(0, nextStageSeconds - survivalSeconds);
  const directMessageContacts = useMemo(() => {
    const contacts = new Map<string, { peer: PlayerProfile; unread: number; lastMessage?: ChatMessage }>();
    conversations?.conversations.forEach((conversation) => contacts.set(conversation.peer.id, {
      peer: conversation.peer, unread: conversation.unread, lastMessage: conversation.lastMessage,
    }));
    friendsData?.friends.forEach((friend) => {
      const existing = contacts.get(friend.id);
      contacts.set(friend.id, { peer: friend, unread: existing?.unread ?? 0, lastMessage: existing?.lastMessage });
    });
    return [...contacts.values()];
  }, [conversations, friendsData]);
  const podiumEntries = (leaderboard?.entries.slice(0, 3) ?? []).sort((left, right) => {
    const podiumOrder: Record<number, number> = { 2: 0, 1: 1, 3: 2 };
    return (podiumOrder[left.rank] ?? left.rank) - (podiumOrder[right.rank] ?? right.rank);
  });

  const authenticate = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await authenticateOnline(username, password, nickname || username, registering);
      applyCloudSave(result.identity, result.save);
      showNotice(`已载入 ${result.identity.nickname} 的联机云档。`);
    } catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const openChat = (targetPeerId?: string, label?: string) => {
    useGameStore.getState().openOnlineModal('chat', targetPeerId ?? null);
    setChatTarget(targetPeerId ? { channel: 'dm', peerId: targetPeerId, label } : { channel: 'world' });
  };

  const selectChatChannel = (channel: 'world' | 'friends') => {
    setMessageMenu(null);
    setChatTarget({ channel, label: channel === 'world' ? '世界频道' : '好友频道' });
  };

  const selectDirectMessage = (targetPeerId: string, label?: string) => {
    setMessageMenu(null);
    setChatTarget({ channel: 'dm', peerId: targetPeerId, label });
  };

  const selectDirectMessageChannel = () => {
    const current = chatTarget.channel === 'dm' ? directMessageContacts.find((contact) => contact.peer.id === chatTarget.peerId) : undefined;
    const contact = current ?? directMessageContacts[0];
    if (contact) selectDirectMessage(contact.peer.id, contact.peer.nickname);
  };

  const openSharedListing = (listingId: string, category: MarketCategory) => {
    setMarketScope('all'); setMarketSearch(''); setSelectedCategory(category); setTargetListingId(listingId);
    chooseTab('market');
  };

  const submitListing = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!identity || !selectedListing || listingPrice < minPrice || listingPrice > maxPrice || listingQuantity < 1 || listingQuantity > selectedListing.quantity) return;
    setBusy(true);
    try {
      const equipment = equipmentBag.find((item) => item.uid === selectedListing.equipmentUid);
      await createMarketListing(identity, { category: selectedListing.category, itemId: selectedListing.itemId, quantity: equipment ? 1 : listingQuantity, unitPrice: listingPrice, ...(equipment ? { itemPayload: equipment as unknown as Record<string, unknown> } : {}) });
      showNotice('挂单已发布，24 小时内可由其他岛主购买。'); setListingPicker(false); setListingItem(''); await refreshTab();
    } catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const buy = async (listingId: string) => {
    if (!identity) return; setBusy(true);
    try { const receipt = await buyMarketListing(identity, listingId); showNotice(`成交成功，支付 ${number(receipt.gross)} 金币，含税 ${number(receipt.tax)}。`); await refreshTab(); }
    catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const cancel = async (listingId: string) => {
    if (!identity) return; setBusy(true);
    try { await cancelMarketListing(identity, listingId); showNotice('挂单已撤销，商品已退回云档。'); await refreshTab(); }
    catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const shareListing = async (listing: typeof listings[number], channel: 'world' | 'friends') => {
    if (!identity) return;
    const payload: ListingCard = { type: 'listing_card', listingId: listing.id, itemId: listing.itemId, category: listing.category, quantity: listing.quantity, unitPrice: listing.unitPrice, totalPrice: listing.totalPrice };
    setBusy(true);
    try { await sendChatMessage(identity, { channel, content: `分享挂单：${displayName(listing.itemId)}`, payload }); showNotice(`商品已分享到${channel === 'world' ? '世界' : '好友'}频道。`); setShareListingId(null); }
    catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const shareListingInCurrentChat = async (listing: typeof listings[number]) => {
    if (!identity) return;
    const payload: ListingCard = { type: 'listing_card', listingId: listing.id, itemId: listing.itemId, category: listing.category, quantity: listing.quantity, unitPrice: listing.unitPrice, totalPrice: listing.totalPrice };
    setBusy(true);
    try {
      const result = await sendChatMessage(identity, { channel: chatTarget.channel, ...(chatTarget.peerId ? { recipientId: chatTarget.peerId } : {}), content: `分享挂单：${displayName(listing.itemId)}`, payload });
      setMessages((current) => current.some((message) => message.id === result.message.id) ? current : [...current, result.message]);
      showNotice('挂单卡片已发送到当前会话。');
    } catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const openChatSharePicker = async () => {
    if (!identity) return;
    setChatShareOpen((open) => !open);
    if (chatShareListings.length) return;
    try { setChatShareListings((await getMarketListings(identity)).listings.filter((listing) => listing.sellerId === identity.id)); }
    catch (caught) { showError(caught); }
  };

  const sendChat = async () => {
    const content = chatDraft.trim();
    if (!identity || !content || content.length > 300) return;
    setBusy(true);
    try {
      const response = await sendChatMessage(identity, { channel: chatTarget.channel, ...(chatTarget.peerId ? { recipientId: chatTarget.peerId } : {}), content });
      setMessages((current) => current.some((item) => item.id === response.message.id) ? current : [...current, response.message]);
      setChatDraft('');
    } catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const loadOlderMessages = async () => {
    if (!identity || !hasMoreMessages || loadingOlder || !messages.length) return;
    const firstId = messages[0].id;
    const list = messageListRef.current;
    if (list) scrollAnchorRef.current = { height: list.scrollHeight, top: list.scrollTop };
    setLoadingOlder(true);
    try {
      const result = await getChatMessages(identity, chatTarget.channel, { peerId: chatTarget.peerId, beforeId: firstId });
      setMessages((current) => {
        const seen = new Set(current.map((message) => message.id));
        return [...result.messages.filter((message) => !seen.has(message.id)), ...current].sort((a, b) => a.id - b.id);
      });
      setHasMoreMessages(result.hasMore);
    } catch (caught) { scrollAnchorRef.current = null; showError(caught); }
    finally { setLoadingOlder(false); }
  };

  const addEmoji = (emoji: string) => setChatDraft((current) => (current + emoji).slice(0, 300));

  const search = async (event: React.FormEvent) => {
    event.preventDefault(); if (!identity || !searchPlayer.trim()) return;
    setBusy(true);
    try { setPlayers((await searchOnlinePlayers(identity, searchPlayer.trim())).players); setSearchedPlayers(true); }
    catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const actOnFriendRequest = async (request: FriendRequestItem, action: 'accept' | 'reject') => {
    if (!identity) return;
    try { await respondFriendRequest(identity, request.id, action); showNotice(action === 'accept' ? `已与 ${request.player.nickname} 成为好友。` : '好友申请已拒绝。'); await refreshTab(); }
    catch (caught) { showError(caught); }
  };

  const removeFriend = async (player: FriendSummary) => {
    if (!identity) return;
    try { await removeOnlineFriend(identity, player.id); showNotice(`已移除好友 ${player.nickname}。`); await refreshTab(); }
    catch (caught) { showError(caught); }
  };

  const toggleBlock = async (player: PlayerProfile, blocked: boolean) => {
    if (!identity) return;
    try {
      if (blocked) await unblockOnlinePlayer(identity, player.id);
      else await blockOnlinePlayer(identity, player.id);
      showNotice(blocked ? `已解除对 ${player.nickname} 的屏蔽。` : `已屏蔽 ${player.nickname}。`); await refreshTab();
    } catch (caught) { showError(caught); }
  };

  const claim = async (message: OnlineMail) => {
    if (!identity) return;
    try {
      const result = await claimOnlineMail(identity, message.id);
      const items = message.items.map((item) => `${displayName(item.itemId)} ×${item.quantity}`).join('、');
      showNotice(`邮件已领取，到账 ${number(result.coins)} 金币${items ? `，物品：${items}` : ''}。`);
      await refreshOnlineUnread(identity); await refreshTab();
    }
    catch (caught) { showError(caught); }
  };

  const claimAll = async () => {
    if (!identity) return;
    setBusy(true); let coinsReceived = 0; let claimed = 0; const itemTotals = new Map<string, number>();
    try {
      for (const message of mail.filter((entry) => !entry.claimed)) {
        const result = await claimOnlineMail(identity, message.id);
        coinsReceived += result.coins; claimed++;
        for (const item of message.items) itemTotals.set(item.itemId, (itemTotals.get(item.itemId) ?? 0) + item.quantity);
      }
      const itemsSummary = [...itemTotals].map(([itemId, quantity]) => `${displayName(itemId)} ×${quantity}`).join('、');
      showNotice(claimed ? `已领取 ${claimed} 封邮件，共到账 ${number(coinsReceived)} 金币${itemsSummary ? `；物品：${itemsSummary}` : ''}。` : '没有待领取的邮件。');
      await refreshOnlineUnread(identity);
      await refreshTab();
    } catch (caught) { showError(caught); await refreshTab(); }
    finally { setBusy(false); }
  };

  const updateAvatar = async (avatarId: AvatarId) => {
    if (!identity) return;
    try {
      const result = await updateOnlineAvatar(identity, avatarId);
      setProfile(result.player);
      window.dispatchEvent(new CustomEvent('online-profile-updated', { detail: result.player }));
      showNotice(`头像已更换为${avatarLabels[avatarId]}。`);
    }
    catch (caught) { showError(caught); }
  };

  const signOut = async () => {
    if (!identity) return;
    setBusy(true);
    try {
      await syncOnlineSave(identity);
      localStorage.removeItem('create-world-online-auth-v1');
      useGameStore.getState().restoreOfflineSave();
      setNotice('已退出联机并返回本机存档。');
    } catch (caught) { showError(caught); }
    finally { setBusy(false); }
  };

  const selectedChatLabel = chatTarget.channel === 'world' ? '世界频道' : chatTarget.channel === 'friends' ? '好友频道' : chatTarget.label ?? conversations?.conversations.find((entry) => entry.peer.id === chatTarget.peerId)?.peer.nickname ?? '私聊';

  const content = !identity ? <div className="p4-landing">
    <section className="p4-landing-copy"><h2>扬帆进入群岛海域</h2><p>独立云档、自由交易与实时社交，一起认识更多岛主。</p>
      <div className="p4-feature-grid"><article><ShieldCheck /><strong>独立云档</strong><span>联机进度与本机存档分开管理</span></article><article><ShoppingBag /><strong>港湾交易所</strong><span>发布商品、寻找合适报价</span></article><article><Trophy /><strong>海域榜单</strong><span>查看岛主成长与生存记录</span></article><article><MessageCircle /><strong>实时互动</strong><span>好友、世界与私聊频道</span></article></div>
      <div className="p4-risk-guide"><span>0–7 天　🟢 治愈</span><i /><span>7–30 天　🟠 普通</span><i /><span>30 天后　🔴 危险</span></div>
    </section>
    <form className="p4-auth-card" onSubmit={(event) => void authenticate(event)}><div className="p4-auth-icon"><Globe2 size={25} /></div><h2>{registering ? '创建岛主账号' : '登录联机海域'}</h2><p>登录后载入与单机进度独立的云端海岛。</p>
      {registering && <label>岛主昵称<input autoComplete="nickname" maxLength={24} value={nickname} onChange={(event) => setNickname(event.target.value)} required /></label>}
      <label>账号<input aria-label="账号" autoComplete="username" minLength={3} maxLength={24} value={username} onChange={(event) => setUsername(event.target.value)} required /></label>
      <label>密码<input aria-label="密码" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={8} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
      <button className="p4-primary-button" type="submit" disabled={busy}>{busy ? <LoaderCircle className="p4-spin" size={17} /> : <ShieldCheck size={17} />}{registering ? '创建账号并载入云档' : '登录并载入云档'}</button>
      <button className="p4-link-button" type="button" onClick={() => setRegistering((value) => !value)}>{registering ? '已有账号？登录' : '首次联机？创建账号'}</button>
      <small>密码至少 8 位，账号为 3–24 位</small>
    </form>
  </div> : <>
    <header className="p4-account-strip"><PlayerAvatar id={identity.nickname} avatarId={profile?.avatarId} size={48} /><div className="p4-account-name"><strong>{identity.nickname}</strong><span>@{identity.username}</span></div><span className={'p4-connection ' + (connected ? 'is-online' : 'is-waiting')}><i />{connected ? 'WebSocket 已连接' : '联机重连中'}</span><span className="p4-stage-chip">{stageLabel(serverStage)}<small>{elapsed(survivalSeconds)} 存活</small></span><strong className="p4-balance"><PixelImage src={ASSETS.icons.coin} size={21} />{number(coins)}</strong><button type="button" className="p4-icon-button" aria-label="同步云档" title="同步云档" disabled={busy} onClick={() => void syncOnlineSave(identity).then(() => showNotice('云档已同步。')).catch(showError)}><ShieldCheck size={17} /></button><button type="button" className="p4-icon-button" aria-label="刷新数据" title="刷新当前页面数据" disabled={loading} onClick={() => void refreshTab()}><RefreshCw className={loading ? 'p4-spin' : ''} size={17} /></button></header>
    <div className="p4-main-layout"><nav className="p4-sidebar" role="tablist" aria-label="联机大厅分页">{tabs.map(({ id, label, icon: Icon }) => <button type="button" role="tab" key={id} aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => chooseTab(id)}><Icon size={18} /><span>{label}</span>{id === 'mail' && unread.mail > 0 && <b>{unread.mail}</b>}{id === 'social' && unread.friendRequests > 0 && <b>{unread.friendRequests}</b>}{id === 'chat' && unread.dm + unread.friendsChat > 0 && <b>{unread.dm + unread.friendsChat}</b>}</button>)}</nav>
      <section className="p4-canvas" role="tabpanel" aria-label={tabs.find((entry) => entry.id === tab)?.label}>
        {notice && <div className="p4-feedback success" role="status"><BadgeCheck size={16} />{notice}<button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}{error && <div className="p4-feedback error" role="alert">{error}<button aria-label="关闭提示" onClick={() => setError('')}><X size={14} /></button></div>}

        {tab === 'overview' && <section className="p4-page"><div className="p4-page-heading"><div><h2>欢迎回到港湾，{identity.nickname}</h2><p>海风正好，看看群岛近况。</p></div><span className="p4-stage-chip">{stageLabel(serverStage)}</span></div><div className="p4-overview-profile"><PlayerAvatar id={identity.nickname} avatarId={profile?.avatarId} size={64} /><div><strong>{identity.nickname}</strong><span>@{identity.username} · Lv.{level}</span><small>{ownedIslands} 座岛屿 · 最高岛阶 Tier {oldestTier} · 击退海盗 {useGameStore.getState().stats.piratesDefeated} 次</small></div><span className="p4-best-survival">历史最长<br /><b>{elapsed(survival.bestSurvivalSeconds)}</b></span></div><div className="p4-progress-card"><div className="p4-progress-copy"><div><strong>海域生存演进</strong><span>{stageLabel(serverStage)}</span></div><span>{nextStageSeconds ? `距下一海域 ${elapsed(nextStageRemaining)}` : '已抵达最高风险阶段'}</span></div><div className="p4-survival-track"><span style={{ width: `${Math.min(serverStage === 'cozy' ? 33.3 : serverStage === 'normal' ? 66.7 : 100, Math.max(4, survivalSeconds / (30 * 86400) * 100))}%` }} /></div><div className="p4-progress-labels"><span>0 天</span><span>7 天</span><span>30 天</span></div></div><div className="p4-metric-grid p4-overview-metrics">
          <article className="p4-overview-card p4-overview-rank-card"><div className="p4-overview-card-heading"><Trophy size={22} /><span><strong>海域排名</strong><small>查看群岛中的经营与远航名次</small></span></div><div className="p4-overview-rank-links">
            <button type="button" className="p4-overview-rank-link" onClick={() => { setBoard('coins'); chooseTab('boards'); }}><span>金币榜</span><strong>{overviewRanks.coins ? `#${overviewRanks.coins}` : '未上榜'}</strong><small>{number(coins)} 金币</small></button>
            <button type="button" className="p4-overview-rank-link" onClick={() => { setBoard('level'); chooseTab('boards'); }}><span>等级榜</span><strong>{overviewRanks.level ? `#${overviewRanks.level}` : '未上榜'}</strong><small>Lv.{level} · {xp} XP</small></button>
            <button type="button" className="p4-overview-rank-link" onClick={() => { setBoard('current'); chooseTab('boards'); }}><span>存活榜</span><strong>{overviewRanks.survival ? `#${overviewRanks.survival}` : '未上榜'}</strong><small>{elapsed(survivalSeconds)}</small></button>
          </div></article>
          <article className="p4-overview-card"><button type="button" className="p4-overview-quick-card" onClick={() => chooseTab('mail')}><span className="p4-overview-card-heading"><Mail size={22} /><span><strong>待领取邮箱收益</strong><small>领取售出货款与物品附件</small></span></span><strong className="p4-overview-card-value">{unread.mail} 封</strong></button></article>
          <article className="p4-overview-card"><button type="button" className="p4-overview-quick-card" onClick={() => chooseTab('social')}><span className="p4-overview-card-heading"><Users size={22} /><span><strong>在线社交动态</strong><small>{unread.friendRequests} 项好友申请 · {unread.dm + unread.friendsChat} 条新消息</small></span></span><strong className="p4-overview-card-value">{friendsData?.friends.filter((friend) => friend.online).length ?? '—'} 位好友在线</strong></button></article>
        </div><div className="p4-shortcuts"><button type="button" onClick={() => chooseTab('market')}><ShoppingBag size={18} />逛交易所<ChevronDown size={15} /></button><button type="button" onClick={() => chooseTab('chat')}><MessageCircle size={18} />进入港湾聊天<ChevronDown size={15} /></button></div></section>}

        {tab === 'market' && <section className="p4-page"><div className="p4-page-heading"><div><h2>海港交易所</h2><p>查看岛主挂单，或为云档库存发布报价。</p></div><button className="p4-primary-button p4-publish-button" type="button" onClick={() => setListingPicker((open) => !open)}><span>＋ 发布挂单</span></button></div><div className="p4-toolbar"><div className="p4-segment"><button type="button" aria-pressed={marketScope === 'all'} onClick={() => setMarketScope('all')}>全部在售</button><button type="button" aria-pressed={marketScope === 'mine'} onClick={() => setMarketScope('mine')}>我的挂单</button></div><div className="p4-category-strip" role="tablist" aria-label="商品分类">{categories.map((category) => <button type="button" role="tab" aria-selected={selectedCategory === category.id} key={category.id} onClick={() => setSelectedCategory(category.id)}>{category.label}</button>)}</div></div><div className="p4-market-tools"><label className="p4-search"><Search size={16} /><input aria-label="搜索市场商品" placeholder="商品或岛主" value={marketSearch} onChange={(event) => setMarketSearch(event.target.value)} /></label><select aria-label="市场排序" value={order} onChange={(event) => setOrder(event.target.value)}><option value="price_asc">单价从低到高</option><option value="price_desc">单价从高到低</option><option value="created_desc">最新发布</option></select></div>
          {listingPicker && <form className="p4-listing-drawer" onSubmit={(event) => void submitListing(event)}><div className="p4-drawer-head"><div><strong>选择云档库存</strong><span>可售产物、水果与未穿戴装备</span></div><button type="button" aria-label="关闭发布挂单" onClick={() => setListingPicker(false)}><X size={17} /></button></div><div className="p4-choice-categories">{categories.map((category) => <button type="button" key={category.id} aria-pressed={listingCategory === category.id} onClick={() => { setListingCategory(category.id); setListingItem(''); }}>{category.label}</button>)}</div><div className="p4-choice-grid">{inventoryChoices.filter((item) => !listingCategory || item.category === listingCategory).map((item) => <button type="button" key={item.key} aria-pressed={listingItem === item.key} onClick={() => { setListingItem(item.key); setListingCategory(item.category); setListingPrice(Math.min(Math.floor((basePrices[item.itemId] ?? 20) * 1.5), Math.floor((basePrices[item.itemId] ?? 20) * 3.5))); setListingQuantity(1); }}><ItemIconBadge itemId={item.itemId} quantity={item.quantity} size={42} /><span>{item.name}</span><small>库存 ×{item.quantity}</small></button>)}{!inventoryChoices.filter((item) => !listingCategory || item.category === listingCategory).length && <p className="p4-subtle" style={{ gridColumn: '1 / -1', margin: '8px 0' }}>当前分类下暂无可上架的云档库存，先回岛收获产物或打造装备吧。</p>}</div>{selectedListing && <div className="p4-price-editor"><div className="p4-selected-item"><ItemIconBadge itemId={selectedListing.itemId} size={55} /><span><strong>{selectedListing.name}</strong><small>NPC 基础价 {number(listingBase)} 金 · 合法范围 {minPrice}–{maxPrice} 金</small></span></div><div className="p4-quick-prices">{[0.8, 1, 1.5, 2.5].map((multiplier) => <button type="button" key={multiplier} onClick={() => setListingPrice(Math.max(minPrice, Math.min(maxPrice, Math.round(listingBase * multiplier))))}>{multiplier.toFixed(1)}×</button>)}</div><div className="p4-price-fields"><label>单价<input aria-label="单价" type="number" min={minPrice} max={maxPrice} value={listingPrice} onChange={(event) => setListingPrice(Number(event.target.value))} /></label>{selectedListing.category !== 'equipment' && <label>数量<input aria-label="数量" type="number" min={1} max={Math.min(10000, selectedListing.quantity)} value={listingQuantity} onChange={(event) => setListingQuantity(Number(event.target.value))} /></label>}<div className="p4-price-receipt"><span>成交总额 <b>{number(listingTotal)}</b></span><span>交易税 ({Math.round(taxRate * 100)}%) <b>−{number(Math.floor(listingTotal * taxRate))}</b></span><strong>预计到手 {number(expectedNet)} 金</strong></div></div><button type="submit" className="p4-primary-button" disabled={busy || !listingItem || listingPrice < minPrice || listingPrice > maxPrice || listingQuantity < 1 || listingQuantity > selectedListing.quantity}>{busy ? '正在发布…' : '确认发布挂单'}</button></div>}</form>}
          <div className="p4-listing-grid">{visibleListings.map((listing) => {
            const itemBase = basePrices[listing.itemId] ?? 1;
            const ratio = listing.unitPrice / itemBase;
            const priceTone = ratio <= 1 ? 'good' : ratio >= 2 ? 'high' : 'fair';
            return <article id={`market-listing-${listing.id}`} data-listing-id={listing.id} className={`p4-listing-card p2-market-row${targetListingId === listing.id ? ' is-highlighted' : ''}`} key={listing.id}>
              <header className="p4-listing-heading"><div className="p4-listing-name"><strong>{displayName(listing.itemId)}</strong><span className={`p4-price-tag ${priceTone}`}>{ratio.toFixed(1)}× {ratio <= 1 ? '划算' : ratio >= 2 ? '高溢价' : '市场价'}</span></div></header>
              <div className="p4-listing-main"><ItemIconBadge itemId={listing.itemId} size={60} /><div className="p4-listing-copy">
                <span className="p4-listing-quantity">×{listing.quantity}</span>
                <strong className="p4-listing-price">{number(listing.unitPrice)} 金币</strong>
                <span>{listing.category === 'equipment' ? rarityLabels[EQUIPMENT_CONFIG[listing.itemId]?.rarity ?? 'common'] + '装备' : categories.find((item) => item.id === listing.category)?.label}</span>
              </div></div>
              <footer className="p4-listing-footer"><div className="p4-listing-seller"><PlayerAvatar id={listing.sellerNickname} size={34} /><span>卖家 <strong>{listing.sellerNickname}</strong><small>剩余 {Math.max(0, Math.ceil((listing.expiresAt - Date.now()) / 3600000))} 小时</small></span>
                {listing.sellerId !== identity.id && <PlayerActions player={{ id: listing.sellerId, nickname: listing.sellerNickname, avatarId: 'merchant_captain' }} identity={identity} onDone={showNotice} onOpenChat={(id) => openChat(id, listing.sellerNickname)} />}
              </div><div className="p4-listing-actions"><span className="p4-listing-total">共 {number(listing.totalPrice)} 金币</span><div>
                {listing.sellerId === identity.id ? <button type="button" className="p4-small-button" disabled={busy} onClick={() => void cancel(listing.id)}>撤单</button> : <button type="button" className="p4-buy-button" disabled={busy || coins < listing.totalPrice} onClick={() => void buy(listing.id)}>购买</button>}
                <button type="button" className="p4-small-button" disabled={busy} aria-expanded={shareListingId === listing.id} onClick={() => { setShareListingId((current) => current === listing.id ? null : listing.id); if (!friendsData) void getOnlineFriends(identity).then(setFriendsData).catch(showError); }}><MessageCircle size={14} />分享</button>
              </div></div></footer>
              {shareListingId === listing.id && <div className="p4-share-picker"><span>选择分享频道</span><button type="button" className="p4-small-button" disabled={busy} onClick={() => void shareListing(listing, 'world')}>🌍 世界频道</button><button type="button" className="p4-small-button" disabled={busy || !friendsData?.friends.length} title={!friendsData?.friends.length ? '需要先添加好友' : '分享给所有好友'} onClick={() => void shareListing(listing, 'friends')}>🤝 好友频道</button></div>}
            </article>;
          })}{!visibleListings.length && <div className="p4-empty">{loading ? '正在载入交易所…' : '暂时没有符合条件的挂单。'}</div>}</div></section>}

        {tab === 'boards' && <section className="p4-page"><div className="p4-page-heading"><div><h2>海域榜单</h2><p>记录每位岛主的经营与远航历程。</p></div></div><div className="p4-board-tabs" role="tablist" aria-label="榜单类型">{boardTabs.map((entry) => <button type="button" role="tab" aria-selected={board === entry.id} key={entry.id} onClick={() => setBoard(entry.id)}>{entry.label}</button>)}</div><div className="p4-podium-stage" aria-label="前三名领奖台"><div className="p4-podium">{podiumEntries.map((entry) => <article className={`p4-podium-card place-${entry.rank}`} key={entry.playerId}><span className="p4-medal">{entry.rank === 1 ? '冠' : entry.rank === 2 ? '亚' : '季'}</span><PlayerAvatar id={entry.nickname} avatarId={entry.avatarId as AvatarId | undefined} size={54} /><strong>{entry.nickname}</strong><span>{board === 'coins' ? `${number(entry.coins ?? 0)} 金币` : board === 'total' ? `${number(entry.totalEarned ?? 0)} 累计收益` : board === 'level' ? `Lv.${entry.level} · ${number(entry.xp ?? 0)} XP` : elapsed(entry.survivalSeconds ?? 0)}</span><div className="p4-board-actions">{identity && entry.playerId !== identity.id && <PlayerActions player={{ id: entry.playerId, nickname: entry.nickname, avatarId: entry.avatarId as AvatarId | undefined }} identity={identity} onDone={showNotice} onOpenChat={openChat} />}</div></article>)}</div></div><div className="p4-board-list">{(leaderboard?.entries.slice(3) ?? []).map((entry) => <article className="p4-board-row" key={entry.playerId}><b>#{entry.rank}</b><PlayerAvatar id={entry.nickname} avatarId={entry.avatarId as AvatarId | undefined} size={36} /><strong>{entry.nickname}</strong><span>{board === 'coins' ? `${number(entry.coins ?? 0)} 金币` : board === 'total' ? `${number(entry.totalEarned ?? 0)} 金币` : board === 'level' ? `Lv.${entry.level}` : elapsed(entry.survivalSeconds ?? 0)}</span><div className="p4-board-actions">{identity && entry.playerId !== identity.id && <PlayerActions player={{ id: entry.playerId, nickname: entry.nickname, avatarId: entry.avatarId as AvatarId | undefined }} identity={identity} onDone={showNotice} onOpenChat={openChat} />}</div></article>)}</div>{leaderboard?.me && <footer className="p4-my-rank">我的排名 <strong>#{leaderboard.me.rank}</strong><span>{leaderboard.me.differenceToPrevious > 0 ? `距上一名 ${number(leaderboard.me.differenceToPrevious)}` : '已在榜首'}</span></footer>}{!leaderboard?.entries.length && <div className="p4-empty">{loading ? '正在读取海域榜单…' : '榜单暂无记录。'}</div>}</section>}

        {tab === 'social' && <section className="p4-page"><div className="p4-page-heading"><div><h2>社交与好友</h2><p>认识岛主、管理好友申请与屏蔽名单。</p></div><span className="p4-count-chip">{friendsData?.friends.length ?? 0} / 100 好友</span></div><form className="p4-player-search" onSubmit={(event) => void search(event)}><Search size={17} /><input aria-label="搜索岛主" placeholder="搜索昵称或账号" value={searchPlayer} onChange={(event) => setSearchPlayer(event.target.value)} /><button className="p4-primary-button" type="submit" disabled={busy}>搜索岛主</button></form>{players.length > 0 ? <section className="p4-social-block"><h3>搜索结果</h3>{players.map((player) => <article className="p4-person-row" key={player.id}><PlayerAvatar id={player.nickname} avatarId={player.avatarId} /><div><strong>{player.nickname}</strong><span>@{player.username} · Lv.{player.level} · {player.online ? '在线' : '离线'}</span></div><span className="p4-relation">{player.relation === 'friend' ? '已是好友' : player.relation === 'outgoing' ? '已发送申请' : player.relation === 'incoming' ? '待处理申请' : player.relation === 'blocked' ? '已屏蔽' : ''}</span>{player.relation === 'none' && identity && <PlayerActions player={player} identity={identity} onDone={showNotice} onOpenChat={openChat} />}{player.relation === 'friend' && <button type="button" className="p4-small-button" onClick={() => openChat(player.id, player.nickname)}><MessageCircle size={14} />私聊</button>}{player.relation === 'blocked' && identity && <button type="button" className="p4-small-button" onClick={() => void toggleBlock(player, true)}>解除屏蔽</button>}</article>)}</section> : searchedPlayers && <section className="p4-social-block"><p className="p4-subtle" style={{ margin: 0 }}>未找到匹配的岛主，请换个昵称或账号关键词试试。</p></section>}
          <div className="p4-social-grid"><section className="p4-social-block"><h3>收到的申请 <span>{friendsData?.incomingRequests.length ?? 0}</span></h3>{friendsData?.incomingRequests.map((request) => <article className="p4-person-row" key={request.id}><PlayerAvatar id={request.player.nickname} avatarId={request.player.avatarId} /><div><strong>{request.player.nickname}</strong><span>{request.message || '想与你成为好友'} · Lv.{request.player.level}</span></div><div className="p4-inline-actions"><button type="button" className="p4-primary-button" onClick={() => void actOnFriendRequest(request, 'accept')}>接受</button><button type="button" className="p4-small-button" onClick={() => void actOnFriendRequest(request, 'reject')}>拒绝</button></div></article>)}{!friendsData?.incomingRequests.length && <p className="p4-subtle">暂无新的好友申请。</p>}<h3 className="p4-subheading">已发出的申请</h3>{friendsData?.outgoingRequests.map((request) => <article className="p4-person-row compact" key={request.id}><PlayerAvatar id={request.player.nickname} avatarId={request.player.avatarId} size={34} /><div><strong>{request.player.nickname}</strong><span>等待对方回应</span></div><span className="p4-relation">待回应</span></article>)}</section>
            <section className="p4-social-block"><h3>我的好友 <span>{friendsData?.friends.length ?? 0}</span></h3>{friendsData?.friends.map((friend) => <article className="p4-person-row" key={friend.id}><PlayerAvatar id={friend.nickname} avatarId={friend.avatarId} /><div><strong>{friend.nickname}</strong><span>@{friend.username} · Lv.{friend.level} · {friend.online ? '在线' : '离线'}</span></div><span className={'p4-presence ' + (friend.online ? 'online' : '')}>{friend.online ? '在线' : '离线'}</span><div className="p4-inline-actions"><button type="button" className="p4-small-button" onClick={() => openChat(friend.id, friend.nickname)}><MessageCircle size={14} />私聊</button><button type="button" className="p4-small-button" aria-label={`管理 ${friend.nickname}`} aria-expanded={managingFriendId === friend.id} aria-controls={`friend-menu-${friend.id}`} onClick={() => setManagingFriendId((current) => current === friend.id ? null : friend.id)}>管理</button></div>{managingFriendId === friend.id && <div id={`friend-menu-${friend.id}`} className="p4-friend-menu" role="group" aria-label={`${friend.nickname} 的好友管理操作`}><button type="button" onClick={() => { setManagingFriendId(null); void removeFriend(friend); }}>移除好友</button><button type="button" onClick={() => { setManagingFriendId(null); void toggleBlock(friend, false); }}>屏蔽此人</button></div>}</article>)}{!friendsData?.friends.length && <p className="p4-subtle">还没有好友，搜索岛主来认识新伙伴。</p>}<h3 className="p4-subheading">已屏蔽</h3>{friendsData?.blocked.map((player) => <article className="p4-person-row compact" key={player.id}><PlayerAvatar id={player.nickname} avatarId={player.avatarId} size={34} /><div><strong>{player.nickname}</strong><span>@{player.username}</span></div><button type="button" className="p4-small-button" onClick={() => void toggleBlock(player, true)}>解除屏蔽</button></article>)}</section></div></section>}

        {tab === 'chat' && <section className="p4-page p4-chat-page"><div className="p4-page-heading"><div><h2>港湾聊天</h2><p>世界、好友与私聊消息实时送达。</p></div></div>
          <div className="p4-chat-layout">
            <div className="p4-mobile-channel-tabs" role="tablist" aria-label="聊天频道">
              <button type="button" role="tab" aria-selected={chatTarget.channel === 'world'} className={chatTarget.channel === 'world' ? 'active' : ''} onClick={() => selectChatChannel('world')}>🌍 世界{(conversations?.unread.world ?? 0) > 0 && <b>{conversations?.unread.world}</b>}</button>
              <button type="button" role="tab" aria-selected={chatTarget.channel === 'friends'} className={chatTarget.channel === 'friends' ? 'active' : ''} onClick={() => selectChatChannel('friends')}>🤝 好友{unread.friendsChat > 0 && <b>{unread.friendsChat}</b>}</button>
              <button type="button" role="tab" aria-selected={chatTarget.channel === 'dm'} className={chatTarget.channel === 'dm' ? 'active' : ''} disabled={!directMessageContacts.length && chatTarget.channel !== 'dm'} onClick={selectDirectMessageChannel}>💬 私聊{unread.dm > 0 && <b>{unread.dm}</b>}</button>
            </div>
            {chatTarget.channel === 'dm' && <nav className="p4-dm-contact-strip" aria-label="私聊联系人">{directMessageContacts.map((contact) => <button type="button" className={`p4-dm-contact${chatTarget.peerId === contact.peer.id ? ' active' : ''}`} aria-pressed={chatTarget.peerId === contact.peer.id} aria-label={`私聊 ${contact.peer.nickname}${contact.unread > 0 ? `，${contact.unread} 条未读` : ''}`} key={contact.peer.id} onClick={() => selectDirectMessage(contact.peer.id, contact.peer.nickname)}><PlayerAvatar id={contact.peer.nickname} avatarId={contact.peer.avatarId} size={42} /><span>{contact.peer.nickname}</span>{contact.peer.online && <i className="p4-presence-dot" aria-label="在线" />}{contact.unread > 0 && <b>{contact.unread}</b>}</button>)}{!directMessageContacts.length && <span className="p4-subtle">暂无私聊联系人。</span>}</nav>}
            <aside className="p4-conversation-list" aria-label="聊天会话">
              <div className="p4-chat-channel-cards" role="tablist" aria-label="公开频道">
                <button type="button" role="tab" aria-selected={chatTarget.channel === 'world'} className={chatTarget.channel === 'world' ? 'active' : ''} onClick={() => selectChatChannel('world')}><span className="p4-channel-icon">🌍</span><span><strong>世界频道</strong><small>所有岛主都能参与</small></span>{conversations?.unread.world ? <b>{conversations.unread.world}</b> : null}</button>
                <button type="button" role="tab" aria-selected={chatTarget.channel === 'friends'} className={chatTarget.channel === 'friends' ? 'active' : ''} onClick={() => selectChatChannel('friends')}><span className="p4-channel-icon">🤝</span><span><strong>好友频道</strong><small>与所有双向好友交谈</small></span>{unread.friendsChat > 0 && <b>{unread.friendsChat}</b>}</button>
              </div>
              <h3>私聊会话</h3>{directMessageContacts.map((contact) => <button type="button" className={`p4-conversation-contact${chatTarget.channel === 'dm' && chatTarget.peerId === contact.peer.id ? ' active' : ''}`} key={contact.peer.id} onClick={() => selectDirectMessage(contact.peer.id, contact.peer.nickname)}><PlayerAvatar id={contact.peer.nickname} avatarId={contact.peer.avatarId} size={36} /><span><strong>{contact.peer.nickname}</strong><small>{contact.lastMessage?.content ?? '开始一段私聊'}</small></span>{contact.peer.online && <i className="p4-presence-dot" />}{contact.unread > 0 && <b>{contact.unread}</b>}</button>)}{!directMessageContacts.length && <p className="p4-subtle">添加好友后即可开始私聊。</p>}
            </aside><div className="p4-chat-room"><header><span><strong>{selectedChatLabel}</strong><small>{chatTarget.channel === 'world' ? '全服联机玩家' : chatTarget.channel === 'friends' ? '仅自己与双向好友可见' : '仅会话双方可见'}</small></span>{chatTarget.channel !== 'dm' && <span className="p4-live-label"><i />实时</span>}</header>
            <div className="p4-message-list" ref={messageListRef} aria-live="polite">{hasMoreMessages && <button type="button" className="p4-load-history" disabled={loadingOlder} onClick={() => void loadOlderMessages()}>{loadingOlder ? '正在加载历史…' : '↑ 加载更早消息'}</button>}
              {messages.map((message) => <article className={'p4-message ' + (message.senderId === identity.id ? 'mine' : '')} key={message.id}>
                <button type="button" className="p4-message-avatar-button" aria-label={`查看 ${message.senderNickname} 的社交操作`} disabled={message.senderId === identity.id} onClick={() => setMessageMenu((current) => current?.id === message.senderId ? null : { id: message.senderId, nickname: message.senderNickname, avatarId: message.senderAvatar })}><PlayerAvatar id={message.senderNickname} avatarId={message.senderAvatar} size={32} /></button>
                <div><div className="p4-message-meta"><button type="button" className="p4-inline-link" disabled={message.senderId === identity.id} onClick={() => setMessageMenu((current) => current?.id === message.senderId ? null : { id: message.senderId, nickname: message.senderNickname, avatarId: message.senderAvatar })}>{message.senderNickname}</button><small>Lv.{message.senderLevel} · {new Date(message.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</small></div>
                  {messageMenu?.id === message.senderId && message.senderId !== identity.id && <PlayerActions player={messageMenu} identity={identity} onDone={showNotice} onOpenChat={(id) => openChat(id, message.senderNickname)} />}
                  {message.payload?.type === 'listing_card' && <button type="button" className="p4-shared-listing" onClick={() => openSharedListing(message.payload!.listingId, message.payload!.category)}><ItemIconBadge itemId={message.payload.itemId} quantity={message.payload.quantity} size={43} /><span><strong>{displayName(message.payload.itemId)}</strong><small>挂单 #{message.payload.listingId.slice(0, 8)} · ×{message.payload.quantity} · 单价 {number(message.payload.unitPrice)} · 总价 {number(message.payload.totalPrice)} 金</small></span><ShoppingBag size={15} /></button>}
                  <p>{message.content}</p>
                </div>
              </article>)}{!messages.length && <div className="p4-empty">{loading ? '正在读取消息…' : '这里还没有消息，发出第一条问候吧。'}</div>}
            </div>
            <form className="p4-chat-compose" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}><textarea aria-label="聊天消息" maxLength={300} rows={2} value={chatDraft} onChange={(event) => setChatDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendChat(); } }} placeholder={`发送至${selectedChatLabel}…`} />
              <div className="p4-emoji-row" aria-label="快捷表情">{['👋', '😀', '🌊', '🏝️', '✨', '🐑'].map((emoji) => <button key={emoji} type="button" aria-label={`插入 ${emoji}`} onClick={() => addEmoji(emoji)}>{emoji}</button>)}</div>
              {chatShareOpen && <div className="p4-chat-share-picker"><label htmlFor="chat-listing-share">分享我的在售挂单</label><select id="chat-listing-share" aria-label="选择在售挂单" value="" onChange={(event) => { const listing = chatShareListings.find((item) => item.id === event.target.value); if (listing) void shareListingInCurrentChat(listing); }}><option value="">选择商品…</option>{chatShareListings.map((listing) => <option key={listing.id} value={listing.id}>{displayName(listing.itemId)} ×{listing.quantity} · {number(listing.totalPrice)} 金</option>)}</select>{!chatShareListings.length && <small>当前没有在售挂单</small>}</div>}
              <div><span>{chatDraft.length}/300</span><button className="p4-small-button" type="button" onClick={() => void openChatSharePicker()}>分享挂单</button><button className="p4-primary-button" type="submit" disabled={busy || !chatDraft.trim()}><Send size={15} />发送</button></div>
            </form>
          </div></div></section>}

        {tab === 'mail' && <section className="p4-page"><div className="p4-page-heading"><div><h2>港湾邮箱</h2><p>市场成交款项与退回物品会送达这里。</p></div><button type="button" className="p4-primary-button" disabled={busy || !mail.some((entry) => !entry.claimed)} onClick={() => void claimAll()}>{busy ? '领取中…' : '一键全部领取'}</button></div><div className="p4-mail-summary"><Mail size={17} />待领取 {mail.filter((entry) => !entry.claimed).length} 封 <span>·</span> 金币与物品附件</div><div className="p4-mail-list">{mail.map((message) => <article className={'p4-mail-card p2-mail-row' + (message.claimed ? ' claimed' : '')} key={message.id}><div className="p4-mail-title"><span className="p4-mail-icon"><Mail size={18} /></span><div><strong>{message.title}</strong><small>{new Date(message.createdAt).toLocaleString('zh-CN')} · {message.kind}</small></div><strong className="p4-mail-coins"><PixelImage src={ASSETS.icons.coin} size={19} />{number(message.coins)}</strong></div>{message.items.length > 0 && <div className="p4-mail-items">{message.items.map((item, index) => <span key={`${item.itemId}-${index}`}><ItemIconBadge itemId={item.itemId} quantity={item.quantity} size={40} /><small>{displayName(item.itemId)}</small></span>)}</div>}<footer>{message.claimed ? <span className="p4-claimed">已领取</span> : <button type="button" className="p4-primary-button" disabled={busy} onClick={() => void claim(message)}>领取附件</button>}</footer></article>)}{!mail.length && <div className="p4-empty">邮箱暂时没有新邮件。</div>}</div></section>}

        {tab === 'account' && <section className="p4-page"><div className="p4-page-heading"><div><h2>账号与云档</h2><p>管理岛主名片与云端进度。</p></div></div><section className="p4-account-card"><div className="p4-avatar-picker"><strong>选择岛主头像</strong><div>{AVATAR_IDS.map((avatar) => <button type="button" key={avatar} aria-label={avatarLabels[avatar]} title={avatarLabels[avatar]} onClick={() => void updateAvatar(avatar)}><PixelImage src={avatarIcons[avatar]} alt={avatarLabels[avatar]} size={43} /></button>)}</div></div><div className="p4-account-profile"><strong>{identity.nickname}</strong><span>@{identity.username}</span><small>Lv.{level} · {ownedIslands} 座岛屿 · {xp} XP</small></div></section><section className="p4-cloud-card"><div><ShieldCheck size={19} /><strong>独立联机云档</strong><span>与本机单机进度分开保存</span></div><dl><div><dt>存档修订</dt><dd>{localStorage.getItem(`create-world-online-revision-v1:${identity.id}`) ?? '—'}</dd></div><div><dt>最近同步</dt><dd>{useGameStore.getState().lastSavedAt ? new Date(useGameStore.getState().lastSavedAt).toLocaleString('zh-CN') : '尚未同步'}</dd></div><div><dt>连接状态</dt><dd>{connected ? '已连接' : '重连中'}</dd></div></dl><button type="button" className="p4-primary-button" disabled={busy} onClick={() => void syncOnlineSave(identity).then(() => showNotice('云档已同步。')).catch(showError)}>立即同步云档</button></section><button type="button" className="p4-signout-button" disabled={busy} onClick={() => void signOut()}><ShieldCheck size={16} />退出联机并返回单机</button></section>}
      </section>
    </div>
  </>;

  if (!active) return null;
  return <ModalFrame title="创世界 · 联机大厅" wide onClose={() => setModal(null)}><div className="p4-hall">{content}</div></ModalFrame>;
}
