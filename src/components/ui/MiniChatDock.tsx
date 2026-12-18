import { useCallback, useEffect, useId, useState } from 'react';
import { ChevronDown, Globe2, Handshake, Maximize2, MessageCircle, Send, UserPlus, X } from 'lucide-react';
import type { ChatChannel, ChatMessage, PlayerProfile } from '../../../shared/protocol';
import { getChatConversations, getChatMessages, getOnlineFriends, markChatRead, refreshOnlineUnread, sendChatMessage, sendFriendRequest } from '../../engine/onlineApi';
import { useGameStore } from '../../store/useGameStore';
import '../../phase4.css';

const channelMeta = {
  world: { label: '世界', Icon: Globe2 },
  friends: { label: '好友', Icon: Handshake },
  dm: { label: '私聊', Icon: MessageCircle },
} satisfies Record<ChatChannel, { label: string; Icon: typeof MessageCircle }>;

/** Main-scene chat surface is strictly gated: offline play issues no social requests. */
export function MiniChatDock() {
  const dockId = useId();
  const panelId = `${dockId}-panel`;
  const titleId = `${dockId}-title`;
  const playMode = useGameStore(state => state.playMode);
  const identity = useGameStore(state => state.marketIdentity);
  const paletteOpen = useGameStore(({ toolMode, activeModal }) => activeModal === null &&
    (toolMode === 'build' || toolMode === 'livestock' || toolMode === 'orchard'));
  const unread = useGameStore(state => state.onlineUnread);
  const [collapsed, setCollapsed] = useState(false);
  const [channel, setChannel] = useState<ChatChannel>('world');
  const [peerId, setPeerId] = useState<string | undefined>();
  const [peerName, setPeerName] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [peers, setPeers] = useState<PlayerProfile[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<ChatMessage | null>(null);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (playMode !== 'online' || !identity) return;
    const query = channel === 'dm' && peerId
      ? getChatMessages(identity, channel, { peerId })
      : channel === 'dm' ? Promise.resolve({ messages: [], hasMore: false }) : getChatMessages(identity, channel);
    try {
      const [history, conversations, friends] = await Promise.all([query, getChatConversations(identity), getOnlineFriends(identity)]);
      const state = useGameStore.getState();
      if (state.playMode !== 'online' || state.marketIdentity?.id !== identity.id) return;
      setMessages(history.messages);
      setPeers([...friends.friends, ...conversations.conversations.map(entry => entry.peer)].filter((peer, index, list) => list.findIndex(entry => entry.id === peer.id) === index));
      useGameStore.setState(current => ({ onlineUnread: {
        ...current.onlineUnread, dm: conversations.unread.dmTotal, friendsChat: conversations.unread.friends,
      } }));
      const last = history.messages.at(-1);
      const key = channel === 'dm' && peerId ? `dm:${peerId}` : channel;
      if (last) await markChatRead(identity, key, last.id);
      await refreshOnlineUnread(identity);
    } catch { /* The dock is best-effort; the hall reports actionable errors. */ }
  }, [playMode, identity, channel, peerId]);

  useEffect(() => {
    if (playMode !== 'online' || !identity || collapsed) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [playMode, identity?.id, collapsed, refresh]);

  useEffect(() => {
    if (playMode !== 'online' || !identity || collapsed) return;
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; message?: ChatMessage }>).detail;
      if (detail?.type !== 'chat_message' || !detail.message) return;
      const message = detail.message;
      const relevant = message.channel === channel && (channel !== 'dm' || Boolean(peerId &&
        (message.senderId === peerId && message.recipientId === identity.id || message.senderId === identity.id && message.recipientId === peerId)));
      if (!relevant) return;
      setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message].slice(-50));
      if (message.senderId !== identity.id) {
        const key = channel === 'dm' && peerId ? `dm:${peerId}` : channel;
        void markChatRead(identity, key, message.id).then(() => refreshOnlineUnread(identity)).catch(() => undefined);
      }
    };
    window.addEventListener('online-market-event', receive);
    return () => window.removeEventListener('online-market-event', receive);
  }, [playMode, identity?.id, identity?.token, collapsed, channel, peerId]);

  if (playMode !== 'online' || !identity) return null;
  const openHall = () => useGameStore.getState().openOnlineModal('chat', channel === 'dm' ? peerId ?? null : null);
  const send = async () => {
    const content = draft.trim();
    if (!content || busy || channel === 'dm' && !peerId) return;
    setBusy(true); setError('');
    try {
      const result = await sendChatMessage(identity, { channel, ...(channel === 'dm' && peerId ? { recipientId: peerId } : {}), content });
      setMessages(current => current.some(item => item.id === result.message.id) ? current : [...current, result.message].slice(-50));
      setDraft('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : '消息发送失败'); }
    finally { setBusy(false); }
  };

  if (collapsed) return <button type="button" className="p4-dock-bubble p4-mini-chat__collapsed" aria-label={`展开港湾聊天，${unread.dm + unread.friendsChat} 条未读`}
    data-palette-open={paletteOpen} aria-controls={panelId} aria-expanded={false} title="港湾聊天" onClick={() => setCollapsed(false)}>
    <MessageCircle size={21} aria-hidden="true" />
    {unread.dm + unread.friendsChat > 0 && <b className="p4-mini-chat__collapsed-count">{Math.min(99, unread.dm + unread.friendsChat)}</b>}
  </button>;

  return <section id={panelId} className="p4-mini-chat p4-mini-chat--sea-glass" data-palette-open={paletteOpen} aria-labelledby={titleId}>
    <header className="p4-mini-chat__header">
      <div className="p4-mini-chat__identity">
        <span className="p4-mini-chat__mark" aria-hidden="true"><MessageCircle size={17} /></span>
        <span className="p4-mini-chat__heading">
          <strong id={titleId} className="p4-mini-chat__title">港湾聊天</strong>
          <span className="p4-mini-chat__subtitle">和岛主们打个招呼</span>
        </span>
      </div>
      <div className="p4-mini-chat__controls">
        <button type="button" className="p4-mini-chat__control p4-mini-chat__control--expand" aria-label="放大聊天" title="打开完整港湾聊天" onClick={openHall}><Maximize2 size={15} aria-hidden="true" /></button>
        <button type="button" className="p4-mini-chat__control p4-mini-chat__control--collapse" aria-label="折叠聊天" title="折叠" aria-controls={panelId} aria-expanded={true} onClick={() => setCollapsed(true)}><ChevronDown size={17} aria-hidden="true" /></button>
        <button type="button" className="p4-mini-chat__control p4-mini-chat__control--close" aria-label="关闭聊天" title="关闭" onClick={() => setCollapsed(true)}><X size={15} aria-hidden="true" /></button>
      </div>
    </header>
    <nav className="p4-mini-chat__channels" aria-label="聊天频道">{(['world', 'friends', 'dm'] as const).map(id => {
      const { label: channelLabel, Icon } = channelMeta[id];
      const unreadCount = id === 'friends' ? unread.friendsChat : id === 'dm' ? unread.dm : 0;
      return <button type="button" key={id} data-channel={id}
        className={`p4-mini-channel p4-mini-channel--${id}${channel === id ? ' active is-active' : ''}`}
        aria-pressed={channel === id} onClick={() => { setChannel(id); if (id !== 'dm') { setPeerId(undefined); setPeerName(''); } }}>
        <span className="p4-mini-channel__icon" aria-hidden="true"><Icon size={14} /></span>
        <span className="p4-mini-channel__label">{channelLabel}</span>
        {unreadCount > 0 && <span className="p4-mini-channel__unread" aria-label={`未读 ${unreadCount} 条`} title={`${unreadCount} 条未读`}>
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>}
      </button>;
    })}</nav>
    {channel === 'dm' && <select className="p4-mini-chat__peer-select" aria-label="私聊对象" value={peerId ?? ''} onChange={event => { setPeerId(event.target.value || undefined); setPeerName(''); }}>
      <option value="">选择好友私聊</option>
      {peerId && !peers.some(peer => peer.id === peerId) && <option value={peerId}>{peerName || peerId}</option>}
      {peers.map(peer => <option key={peer.id} value={peer.id}>{peer.nickname}{peer.online ? ' · 在线' : ''}</option>)}
    </select>}
    <div className="p4-mini-messages p4-mini-chat__messages" role="log" aria-label={`${channelMeta[channel].label}频道消息`} aria-live="polite" aria-relevant="additions text">
      {messages.slice(-8).map(message => <article key={message.id} className="p4-mini-message" data-own-message={message.senderId === identity.id ? 'true' : 'false'}>
        <button type="button" className="p4-mini-speaker p4-mini-message__speaker" aria-expanded={menu?.id === message.id && message.senderId !== identity.id}
          aria-label={`查看${message.senderNickname}的社交操作`} onClick={() => setMenu(menu?.id === message.id ? null : message)}>{message.senderNickname}</button>
        <span className="p4-mini-message__content">{message.content}</span>
        {menu?.id === message.id && message.senderId !== identity.id && <span className="p4-mini-player-actions p4-mini-message__actions" role="group" aria-label={`${message.senderNickname}的社交操作`}>
          <button type="button" className="p4-mini-message__action p4-mini-message__action--friend" onClick={() => { void sendFriendRequest(identity, message.senderId).then(() => setMenu(null)).catch(errorValue => setError(errorValue instanceof Error ? errorValue.message : '申请失败')); }}><UserPlus size={12} aria-hidden="true" />加好友</button>
          <button type="button" className="p4-mini-message__action p4-mini-message__action--dm" onClick={() => { setPeerId(message.senderId); setPeerName(message.senderNickname); setChannel('dm'); setMenu(null); }}><MessageCircle size={12} aria-hidden="true" />私聊</button>
        </span>}
      </article>)}
      {messages.length === 0 && <span className="p4-mini-empty p4-mini-chat__empty">{channel === 'dm' && !peerId ? '选择好友后开始私聊。' : '还没有消息，来打个招呼吧。'}</span>}
    </div>
    {error && <div className="p4-mini-error p4-mini-chat__error" role="status">{error}</div>}
    <form className="p4-mini-chat__compose" onSubmit={event => { event.preventDefault(); void send(); }}><input className="p4-mini-chat__input" aria-label="发送聊天消息" maxLength={300} value={draft} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="输入消息…" />
      <button className="p4-mini-chat__send" type="submit" aria-label="发送消息" disabled={busy || !draft.trim()}><Send size={15} aria-hidden="true" /></button></form>
  </section>;
}
