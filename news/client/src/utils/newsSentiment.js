/**
 * 与邮件、手机端一致的情绪展示。
 * 破产重整 / 开庭公告 / 法院公告 / 送达公告里，申请人、上诉人一侧的历史 negative 显示为「关注」。
 */

const JUDICIAL_ATTENTION_ACCOUNTS = ['破产重整', '破产重组', '开庭公告', '法院公告', '送达公告']

const SENTIMENT_MAP = {
  positive: { text: '正面', tone: 'pos' },
  negative: { text: '负面', tone: 'neg' },
  neutral: { text: '中性', tone: 'neu' },
  attention: { text: '关注', tone: 'attention' },
  正面: { text: '正面', tone: 'pos' },
  负面: { text: '负面', tone: 'neg' },
  中性: { text: '中性', tone: 'neu' },
  关注: { text: '关注', tone: 'attention' }
}

export function resolveNewsSentiment(news) {
  const raw = news && news.news_sentiment
  if (raw && raw !== 'negative' && raw !== '负面') return raw
  const accountName = news && news.account_name ? String(news.account_name).trim() : ''
  if (!JUDICIAL_ATTENTION_ACCOUNTS.includes(accountName)) return raw
  const text = `${news.news_abstract || ''}\n${news.content || ''}\n${news.summary || ''}`
  if (/主体身份为被(?:申请人|上诉人)|作为被(?:申请人|上诉人)/.test(text)) return 'negative'
  if (
    /主体身份为(?:申请人|上诉人)/.test(text) ||
    /作为[^，,]{0,20}的(?:申请人|上诉人)/.test(text) ||
    /作为(?:申请人|上诉人)涉及/.test(text)
  ) {
    return 'attention'
  }
  return raw
}

export function formatNewsSentiment(news) {
  const key = resolveNewsSentiment(news)
  const mapped = SENTIMENT_MAP[key]
  if (mapped) return mapped
  const s = String(key || '').trim()
  if (!s) return { text: '未知', tone: 'neu' }
  if (s.includes('正')) return { text: '正面', tone: 'pos' }
  if (s.includes('负')) return { text: '负面', tone: 'neg' }
  if (s.includes('关注')) return { text: '关注', tone: 'attention' }
  if (s.includes('中')) return { text: '中性', tone: 'neu' }
  return { text: s, tone: 'neu' }
}
