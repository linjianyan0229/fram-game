/** Extend the default vocabulary through CHAT_BLOCKED_WORDS (comma-separated). */
const blockedWords = ['傻逼', '操你妈', 'fuck', ...((process.env.CHAT_BLOCKED_WORDS ?? '').split(',').filter(Boolean))];

export function moderateText(value: string): string {
  let text = value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  for (const word of blockedWords) {
    const pattern = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(pattern, 'giu'), '＊'.repeat([...word].length));
  }
  return text;
}
