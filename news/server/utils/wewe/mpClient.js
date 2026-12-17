'use strict';

/**
 * 私有公众号采集只走 we-mp-rss。
 * 调用方仍 require('./mpClient')。
 */

const mpRssClient = require('./mpRssClient');
const {
  normalizeArticles,
  pickArticleFields,
  htmlToPlainText,
  htmlToTextPreview
} = require('./articleText');

function setCollectorProviderOverride() {}

function resolveProviderSync() {
  return 'werss';
}

async function resolveProvider() {
  return 'werss';
}

function setWeweBaseUrlOverride(url) {
  mpRssClient.setWeweBaseUrlOverride(url);
}

async function applyBaseUrlFromConfig(cfg) {
  setCollectorProviderOverride('werss');
  const url = cfg && cfg.wewe_base_url ? String(cfg.wewe_base_url).trim() : '';
  mpRssClient.setWeweBaseUrlOverride(url);
}

async function getWeweConfig() {
  return mpRssClient.getWeweConfig();
}

async function probeHealth() {
  const r = await mpRssClient.probeHealth();
  return { ...r, provider: 'werss' };
}

module.exports = {
  setCollectorProviderOverride,
  resolveProvider,
  resolveProviderSync,
  applyBaseUrlFromConfig,
  setWeweBaseUrlOverride,
  getWeweConfig,
  probeHealth,
  fetchAllFeedsJson: (...args) => mpRssClient.fetchAllFeedsJson(...args),
  fetchFeedJson: (...args) => mpRssClient.fetchFeedJson(...args),
  normalizeArticles,
  pickArticleFields,
  htmlToPlainText,
  htmlToTextPreview,
  listWeweFeeds: (...args) => mpRssClient.listWeweFeeds(...args),
  listWeweAccounts: (...args) => mpRssClient.listWeweAccounts(...args),
  hasEnabledWeweAccount: (...args) => mpRssClient.hasEnabledWeweAccount(...args),
  getMpInfoByArticleUrl: (...args) => mpRssClient.getMpInfoByArticleUrl(...args),
  ensureWeweFeedSubscribed: (...args) => mpRssClient.ensureWeweFeedSubscribed(...args),
  deleteWeweFeed: (...args) => mpRssClient.deleteWeweFeed(...args),
  refreshMpArticles: (...args) => mpRssClient.refreshMpArticles(...args),
  getMpArticles: (...args) => mpRssClient.getMpArticles(...args),
  createLoginUrl: (...args) => mpRssClient.createLoginUrl(...args),
  getLoginResult: (...args) => mpRssClient.getLoginResult(...args),
  addWeweAccount: (...args) => mpRssClient.addWeweAccount(...args)
};
