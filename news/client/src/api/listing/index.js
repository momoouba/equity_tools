import axios from '../../utils/axios'
import { encodeSharePasswordHeader } from '../../utils/sharePasswordHeader'

const base = '/api/listing'

export function fetchIpoProjectList(params) {
  return axios.get(`${base}/ipo-project`, { params })
}

export function fetchIpoProgressList(params) {
  return axios.get(`${base}/ipo-progress`, { params })
}

export function fetchIpoProgressRecheck(fId) {
  return axios.get(`${base}/ipo-progress/${fId}/recheck`)
}

export function postIpoProgressBackfillTimeline(body) {
  return axios.post(`${base}/ipo-progress/backfill-timeline`, body)
}

export function fetchIpoProgressStats() {
  return axios.get(`${base}/ipo-progress/stats`)
}

export function fetchIpoProgressFilterOptions() {
  return axios.get(`${base}/ipo-progress/filter-options`)
}

export function fetchIpoProjectProgressList(params) {
  return axios.get(`${base}/ipo-project-progress`, { params })
}

export function postListingMatch(body) {
  return axios.post(`${base}/match`, body, { timeout: 60000 })
}

export function fetchListingConfig() {
  return axios.get(`${base}/listing-config`)
}

export function fetchListingContext() {
  return axios.get(`${base}/context`)
}

export function fetchListingRecipients() {
  return axios.get(`${base}/recipients`)
}

export function createListingRecipient(body) {
  return axios.post(`${base}/recipients`, body)
}

export function updateListingRecipient(id, body) {
  return axios.put(`${base}/recipients/${id}`, body)
}

export function deleteListingRecipient(id) {
  return axios.delete(`${base}/recipients/${id}`)
}

export function sendListingRecipientTest(id) {
  return axios.post(`${base}/recipients/${id}/send-test`)
}

export function fetchIpoProjectSqlSyncSetting(externalDbConfigId) {
  return axios.get(`${base}/ipo-project/sql-sync-setting`, {
    params: externalDbConfigId ? { external_db_config_id: externalDbConfigId } : undefined,
  })
}

export function putIpoProjectSqlSyncSetting(body) {
  return axios.put(`${base}/ipo-project/sql-sync-setting`, body)
}

export function postIpoProjectSqlSyncPreview(body) {
  return axios.post(`${base}/ipo-project/sql-sync-preview`, body)
}

export function postIpoProjectSqlSyncRun(body) {
  return axios.post(`${base}/ipo-project/sql-sync-run`, body, { timeout: 600000 })
}

export function postListingConfigSync(id, body) {
  return axios.post(`${base}/listing-config/${id}/sync`, body, { timeout: 600000 })
}

export function postListingConfigCopy(id) {
  return axios.post(`${base}/listing-config/${id}/copy`)
}

export function postListingConfigInitDefaults() {
  return axios.post(`${base}/listing-config/init-defaults`)
}

export function fetchListingDataChangeLog(params) {
  return axios.get(`${base}/listing-data-change-log`, { params })
}

export function fetchListingSyncExecutionLog(params) {
  return axios.get(`${base}/listing-sync-execution-log`, { params })
}

export function downloadIpoProjectProgressExport(params) {
  return axios.get(`${base}/ipo-project-progress/export`, { params, responseType: 'blob' })
}

export function downloadIpoProjectExport(params) {
  return axios.get(`${base}/ipo-project/export`, { params, responseType: 'blob' })
}

export function downloadIpoProgressExport(params) {
  return axios.get(`${base}/ipo-progress/export`, { params, responseType: 'blob' })
}

export function fetchNewShareList(params) {
  return axios.get(`${base}/new-share`, { params })
}

export function postNewShareSync(body) {
  return axios.post(`${base}/new-share/sync`, body, { timeout: 600000 })
}

export function postNewShareAiName(body) {
  return axios.post(`${base}/new-share/ai-name`, body, { timeout: 600000 })
}

export function downloadNewShareExport(params) {
  return axios.get(`${base}/new-share/export`, { params, responseType: 'blob' })
}

export function fetchGuidanceProgressList(params) {
  return axios.get(`${base}/guidance-progress`, { params })
}

export function postGuidanceProgressSync(body) {
  return axios.post(`${base}/guidance-progress/sync`, body, { timeout: 600000 })
}

export function downloadGuidanceProgressExport(params) {
  return axios.get(`${base}/guidance-progress/export`, { params, responseType: 'blob' })
}

export function fetchOverseasFilingList(params) {
  return axios.get(`${base}/overseas-filing`, { params })
}

export function postOverseasFilingSync(body) {
  return axios.post(`${base}/overseas-filing/sync`, body, { timeout: 600000 })
}

export function downloadOverseasFilingExport(params) {
  return axios.get(`${base}/overseas-filing/export`, { params, responseType: 'blob' })
}

export function putIpoProjectProgress(fId, body) {
  return axios.put(`${base}/ipo-project-progress/${fId}`, body)
}

export function deleteIpoProjectProgress(fId) {
  return axios.delete(`${base}/ipo-project-progress/${fId}`)
}

export function postIpoProjectBatchImport(body) {
  return axios.post(`${base}/ipo-project/batch-import`, body)
}

export function postIpoProjectBatchImportUpload(formData) {
  return axios.post(`${base}/ipo-project/batch-import/upload`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 600000,
  })
}

export function downloadIpoProjectBatchImportTemplate() {
  return axios.get(`${base}/ipo-project/batch-import/template`, { responseType: 'blob' })
}

export function createIpoProject(body) {
  return axios.post(`${base}/ipo-project`, body)
}

export function updateIpoProject(fId, body) {
  return axios.put(`${base}/ipo-project/${fId}`, body)
}

export function deleteIpoProject(fId) {
  return axios.delete(`${base}/ipo-project/${fId}`)
}

export function createIpoProgress(body) {
  return axios.post(`${base}/ipo-progress`, body)
}

export function updateIpoProgress(fId, body) {
  return axios.put(`${base}/ipo-progress/${fId}`, body)
}

export function deleteIpoProgress(fId) {
  return axios.delete(`${base}/ipo-progress/${fId}`)
}

export function getListingProjectProgressShareCurrent() {
  return axios.get('/api/listing-share/current')
}

export function createListingProjectProgressShare(body) {
  return axios.post('/api/listing-share/create', body)
}

export function verifyListingProjectProgressShare(token) {
  return axios.get(`/api/listing-share/verify/${token}`)
}

export function verifyListingProjectProgressSharePassword(token, body) {
  return axios.post(`/api/listing-share/verify-password/${token}`, body)
}

function shareRequest(params, extra = {}) {
  const query = { ...(params || {}) }
  const sharePassword = query.sharePassword
  delete query.sharePassword
  const headers = { ...(extra.headers || {}) }
  const encoded = encodeSharePasswordHeader(sharePassword)
  if (encoded) headers['x-share-password'] = encoded
  return { ...extra, params: query, headers }
}

export function fetchListingProjectProgressShareData(token, params) {
  return axios.get(`/api/listing-share/data/${token}`, shareRequest(params))
}

export function downloadListingProjectProgressShareExport(token, params) {
  return axios.get(`/api/listing-share/project-progress-export/${token}`, shareRequest(params, { responseType: 'blob' }))
}

export function fetchListingIpoProgressShareStats(token, params) {
  return axios.get(`/api/listing-share/ipo-progress-stats/${token}`, shareRequest(params))
}

export function fetchListingIpoProgressShareData(token, params) {
  return axios.get(`/api/listing-share/ipo-progress-data/${token}`, shareRequest(params))
}

export function downloadListingIpoProgressShareExport(token, params) {
  return axios.get(`/api/listing-share/ipo-progress-export/${token}`, shareRequest(params, { responseType: 'blob' }))
}
