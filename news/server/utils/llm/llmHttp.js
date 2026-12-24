'use strict';

const { axiosPostLlm, axiosGetLlm } = require('../publicHttpUrl');

function providerOf(options) {
  return options && options.provider;
}

async function llmPost(url, data, options = {}) {
  const { provider, ...axiosOptions } = options;
  return axiosPostLlm(url, data, axiosOptions, provider);
}

async function llmGet(url, options = {}) {
  const { provider, ...axiosOptions } = options;
  return axiosGetLlm(url, axiosOptions, provider);
}

module.exports = {
  llmPost,
  llmGet,
  providerOf,
};
