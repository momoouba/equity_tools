import React, { useState, useEffect } from 'react'
import { Button, Space, Pagination, Modal, Message, Skeleton, Tag, Input, Select, InputNumber, Switch, Tabs, Card } from '@arco-design/web-react'
import axios from '../utils/axios'
import PromptConfig from './PromptConfig'
import AdminListTable, { AdminOps } from '../components/AdminListTable'
import SheetModal, { SheetActions, sheetPopupContainer } from '../components/SheetModal'
import './AIConfig.css'

const Option = Select.Option
const TabPane = Tabs.TabPane

function AIConfig() {
  const [activeSubTab, setActiveSubTab] = useState('model')
  const [configs, setConfigs] = useState([])
  const [loading, setLoading] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [currentConfig, setCurrentConfig] = useState(null)
  const [availableModels, setAvailableModels] = useState({})
  const [testLoading, setTestLoading] = useState(null)
  const [testResult, setTestResult] = useState(null)
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 10,
    total: 0
  })
  const [formData, setFormData] = useState({
    config_name: '',
    provider: 'alibaba',
    model_name: '',
    api_type: 'chat',
    api_key: '',
    api_endpoint: '',
    temperature: 0.7,
    max_tokens: 2000,
    top_p: 1.0,
    application_type: 'news_analysis',
    usage_type: 'content_analysis',
    is_active: 1,
    enable_thinking: 0,
    wire_protocol: '',
    web_search_mode: '',
    reasoning_effort: '',
  })

  const [providers, setProviders] = useState([])

  const apiTypes = [
    { value: 'chat', label: 'Chat API' },
    { value: 'completion', label: 'Completion API' },
    { value: 'chat_completion', label: 'Chat Completion API' }
  ]

  const wireProtocols = [
    { value: '', label: '自动推断' },
    { value: 'chat_completions', label: 'Chat Completions (/v1/chat/completions)' },
    { value: 'responses', label: 'Responses API (/v1/responses，GPT 联网推荐)' },
    { value: 'anthropic_messages', label: 'Anthropic Messages (/v1/messages，Claude)' },
    { value: 'gemini_generate_content', label: 'Gemini generateContent (Google 原生)' },
    { value: 'volcengine_bot', label: '火山 Bot 应用 (bots/chat/completions，bot-xxx)' },
    { value: 'alibaba_native', label: '阿里云原生 Chat' },
  ]

  const webSearchModes = [
    { value: '', label: '自动推断' },
    { value: 'off', label: '不联网' },
    { value: 'dashscope_enable_search', label: 'DashScope enable_search' },
    { value: 'openai_web_search_tool', label: 'OpenAI web_search 工具（Responses）' },
    { value: 'openai_web_search_options', label: 'OpenAI web_search_options（Chat）' },
    { value: 'anthropic_web_search', label: 'Anthropic web_search（Messages）' },
    { value: 'gemini_google_search', label: 'Gemini google_search（Grounding）' },
    { value: 'volcengine_web_search_tool', label: '火山 web_search 工具（Responses/Chat）' },
    { value: 'volcengine_bot', label: '火山 Bot 应用联网（控制台配置）' },
  ]

  const reasoningEfforts = [
    { value: '', label: '默认' },
    { value: 'low', label: 'low' },
    { value: 'medium', label: 'medium' },
    { value: 'high', label: 'high' },
    { value: 'xhigh', label: 'xhigh' },
  ]

  const [applicationTypes, setApplicationTypes] = useState([])
  const [usageTypes, setUsageTypes] = useState([])

  useEffect(() => {
    fetchConfigs()
    fetchAvailableModels()
    fetchMetaOptions()
  }, [pagination.page, pagination.pageSize])

  useEffect(() => {
    if (showModal) {
      fetchMetaOptions()
      fetchAvailableModels()
    }
  }, [showModal])

  const fetchConfigs = async () => {
    setLoading(true)
    try {
      const response = await axios.get('/api/ai-config', {
        params: {
          page: pagination.page,
          pageSize: pagination.pageSize
        }
      })
      
      if (response.data.success) {
        setConfigs(response.data.data)
        setPagination(prev => ({
          ...prev,
          total: response.data.total
        }))
      }
    } catch (err) {
      Message.error(err.response?.data?.message || '获取配置列表失败')
    } finally {
      setLoading(false)
    }
  }

  const fetchAvailableModels = async () => {
    try {
      const response = await axios.get('/api/ai-config/models/available')
      if (response.data.success) {
        setAvailableModels(response.data.data)
      }
    } catch (err) {
      console.error('获取可用模型列表失败:', err)
    }
  }

  const fetchMetaOptions = async () => {
    try {
      const response = await axios.get('/api/ai-config/meta/options')
      if (response.data.success) {
        const data = response.data.data || {}
        setApplicationTypes(data.applicationTypes || [])
        setUsageTypes(data.usageTypes || [])
        setProviders(data.providers || [])
      }
    } catch (err) {
      console.error('获取应用/使用类型字典失败:', err)
    }
  }

  const handleAdd = () => {
    setCurrentConfig(null)
    const defaultProvider = providers[0]?.value || 'alibaba'
    const initial = {
      config_name: '',
      provider: defaultProvider,
      model_name: '',
      api_type: 'chat',
      api_key: '',
      api_endpoint: '',
      temperature: 0.7,
      max_tokens: 2000,
      top_p: 1.0,
      application_type: 'news_analysis',
      usage_type: 'content_analysis',
      is_active: 1,
      enable_thinking: 0,
      wire_protocol: '',
      web_search_mode: '',
      reasoning_effort: '',
    }
    initial.api_endpoint = getDefaultEndpoint(initial.provider, initial.usage_type, initial.model_name)
    setFormData(initial)
    setTestResult(null)
    setShowModal(true)
  }

  const normalizeConfigForm = (row) => ({
    config_name: row.config_name || '',
    provider: row.provider || 'alibaba',
    model_name: row.model_name || '',
    api_type: row.api_type || 'chat',
    api_key: '',
    api_endpoint: row.api_endpoint != null ? String(row.api_endpoint) : '',
    temperature: row.temperature != null ? Number(row.temperature) : 0.7,
    max_tokens: row.max_tokens != null ? Number(row.max_tokens) : 2000,
    top_p: row.top_p != null ? Number(row.top_p) : 1,
    application_type: row.application_type || 'news_analysis',
    usage_type: row.usage_type || 'content_analysis',
    is_active: row.is_active === 0 || row.is_active === false ? 0 : 1,
    enable_thinking:
      row.enable_thinking === 1 || row.enable_thinking === true
        ? 1
        : row.enable_thinking === 0 || row.enable_thinking === false
          ? 0
          : null,
    wire_protocol: row.wire_protocol || '',
    web_search_mode: row.web_search_mode || '',
    reasoning_effort: row.reasoning_effort || '',
  })

  const syncGatewayFormFromModel = (form) => {
    if (form.provider !== 'gateway') return form
    const model = String(form.model_name || '').trim()
    const next = { ...form, api_type: 'chat_completion' }
    if (/claude/i.test(model)) {
      next.wire_protocol = 'anthropic_messages'
      next.web_search_mode = 'anthropic_web_search'
    } else if (/gemini/i.test(model)) {
      next.wire_protocol = 'gemini_generate_content'
      next.web_search_mode = 'gemini_google_search'
    } else if (
      /^gpt-|^o[1-9]|^chatgpt-/i.test(model) ||
      model.toLowerCase().includes('search-api')
    ) {
      next.wire_protocol = 'responses'
      next.web_search_mode = 'openai_web_search_tool'
    }
    // 仅在 api_endpoint 为空时才填充默认值，保留 DB 中已配置的自定义端点
    if (!next.api_endpoint) {
      next.api_endpoint = getDefaultEndpoint('gateway', next.usage_type, model)
    }
    return next
  }

  const applyDefaultEndpointForCreate = (prev, patch) => {
    const next = { ...prev, ...patch }
    next.api_endpoint = getDefaultEndpoint(next.provider, next.usage_type, next.model_name)
    if (next.provider === 'gateway') {
      if (patch.provider === 'gateway' || patch.model_name) {
        return syncGatewayFormFromModel(next)
      }
      next.api_type = 'chat_completion'
    }
    if (next.provider === 'volcengine') {
      next.api_type = 'chat_completion'
      const model = String(next.model_name || '').trim()
      if (model.toLowerCase().startsWith('bot-')) {
        if (!next.wire_protocol) next.wire_protocol = 'volcengine_bot'
        if (!next.web_search_mode) next.web_search_mode = 'volcengine_bot'
      } else {
        if (!next.wire_protocol) next.wire_protocol = 'responses'
        if (!next.web_search_mode) next.web_search_mode = 'volcengine_web_search_tool'
      }
    }
    if (next.provider === 'alibaba') {
      next.api_type = 'chat_completion'
    }
    return next
  }

  const handleEdit = async (config) => {
    try {
      const response = await axios.get(`/api/ai-config/${config.id}`)
      if (response.data.success) {
        setCurrentConfig(config)
        setFormData(syncGatewayFormFromModel(normalizeConfigForm(response.data.data)))
        setTestResult(null)
        setShowModal(true)
      }
    } catch (err) {
      Message.error(err.response?.data?.message || '获取配置详情失败')
    }
  }

  const handleDelete = async (id) => {
    Modal.confirm({
      title: '确认删除',
      content: '确定要删除这个配置吗？',
      onOk: async () => {
        try {
          const response = await axios.delete(`/api/ai-config/${id}`)
          if (response.data.success) {
            Message.success('删除成功')
            fetchConfigs()
          }
        } catch (err) {
          Message.error(err.response?.data?.message || '删除失败')
        }
      }
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)

    try {
      let response
      if (currentConfig) {
        response = await axios.put(`/api/ai-config/${currentConfig.id}`, formData)
      } else {
        response = await axios.post('/api/ai-config', formData)
      }

      if (response.data.success) {
        Message.success(currentConfig ? '更新成功' : '创建成功')
        setShowModal(false)
        fetchConfigs()
      }
    } catch (err) {
      Message.error(err.response?.data?.message || '保存失败')
    } finally {
      setLoading(false)
    }
  }

  const handleTest = async (configId) => {
    setTestLoading(configId)
    setTestResult(null)

    try {
      const response = await axios.post(`/api/ai-config/${configId}/test`)
      
      if (response.data.success) {
        setTestResult({
          success: true,
          message: '测试成功',
          data: response.data.data
        })
        Message.success('测试成功')
      }
    } catch (err) {
      setTestResult({
        success: false,
        message: err.response?.data?.message || '测试失败'
      })
      Message.error('测试失败：' + (err.response?.data?.message || '未知错误'))
    } finally {
      setTestLoading(null)
    }
  }

  const handleChange = (name, value) => {
    setFormData(prev => ({
      ...prev,
      [name]: value
    }))
  }

  const getDefaultEndpoint = (provider, usageType = 'content_analysis', modelName = '') => {
    const isVisionModel = usageType === 'image_recognition' || 
                         (modelName && (modelName.toLowerCase().includes('vl') || modelName.toLowerCase().includes('vision')))
    
    const endpoints = {
      alibaba: isVisionModel
        ? 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
        : 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      gateway: 'https://direct-gateway.di-matrix.ai/v1',
      openai: 'https://api.openai.com/v1',
      baidu: 'https://aip.baidubce.com/rpc/2.0/ai_custom/v1/wenxinworkshop/chat/completions',
      tencent: 'https://hunyuan.tencentcloudapi.com/',
      volcengine: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    }
    return endpoints[provider] || ''
  }

  const columns = [
    {
      title: '配置名称',
      dataIndex: 'config_name',
      width: 100
    },
    {
      title: '提供商',
      dataIndex: 'provider',
      width: 150,
      render: (text) => providers.find(p => p.value === text)?.label || text
    },
    {
      title: '模型名称',
      dataIndex: 'model_name',
      width: 200
    },
    {
      title: 'API类型',
      dataIndex: 'api_type',
      width: 150,
      render: (text) => apiTypes.find(t => t.value === text)?.label || text
    },
    {
      title: '应用类型',
      dataIndex: 'application_type',
      width: 143,
      render: (text) => applicationTypes.find(t => t.value === text)?.label || text
    },
    {
      title: '使用类型',
      dataIndex: 'usage_type',
      width: 120,
      render: (text) => usageTypes.find(t => t.value === text)?.label || text
    },
    {
      title: '状态',
      dataIndex: 'is_active',
      width: 100,
      render: (isActive) => (
        <Tag color={isActive ? 'green' : 'red'}>
          {isActive ? '启用' : '禁用'}
        </Tag>
      )
    },
    {
      title: '操作',
      width: 209,
      className: 'admin-ops-col admin-ops-col-nowrap',
      render: (_, record) => (
        <AdminOps>
          <Button type="outline" size="small" onClick={() => handleEdit(record)}>编辑</Button>
          <Button
            type="outline"
            size="small"
            loading={testLoading === record.id}
            onClick={() => handleTest(record.id)}
          >
            测试
          </Button>
          <Button type="outline" size="small" status="danger" onClick={() => handleDelete(record.id)}>删除</Button>
        </AdminOps>
      )
    }
  ]

  return (
    <div className="ai-config">
      <Tabs activeTab={activeSubTab} onChange={setActiveSubTab} type="line">
        <TabPane key="model" title="AI模型配置">
          <div className="config-header">
            <h3>AI模型配置管理</h3>
            <Space>
              <Button
                type="outline"
                onClick={() => {
                  fetchConfigs()
                  fetchMetaOptions()
                  fetchAvailableModels()
                }}
                loading={loading}
              >
                刷新
              </Button>
              <Button
                type="primary"
                onClick={handleAdd}
              >
                新增配置
              </Button>
            </Space>
          </div>

          <div className="table-container">
            {loading && configs.length === 0 ? (
              <Skeleton
                loading={true}
                animation={true}
                text={{ rows: 8, width: ['100%'] }}
              />
            ) : (
              <AdminListTable
                columns={columns}
                data={configs}
                loading={loading}
                pagination={false}
                rowKey="id"
                page={pagination.page}
                pageSize={pagination.pageSize}
              />
            )}
          </div>

          {pagination.total > 0 && (
            <div className="pagination-wrapper">
              <Pagination
                current={pagination.page}
                total={pagination.total}
                pageSize={pagination.pageSize}
                onChange={(page) => setPagination(prev => ({ ...prev, page }))}
                showTotal
                showJumper
              />
            </div>
          )}

          <SheetModal
            visible={showModal}
            title={currentConfig ? '编辑AI模型配置' : '新增AI模型配置'}
            onClose={() => {
              setShowModal(false)
              setCurrentConfig(null)
              setTestResult(null)
            }}
          >
            <form className="enterprise-form enterprise-form--sheet" onSubmit={handleSubmit}>
              <div className="modal-body enterprise-form-grid">
              <div className="form-group">
                <label>配置名称 *</label>
                <Input
                  value={formData.config_name}
                  onChange={(value) => handleChange('config_name', value)}
                  placeholder="请输入配置名称"
                />
              </div>

              <div className="form-group">
                <label>提供商 *</label>
                <Select
                  value={formData.provider}
                  onChange={(value) => {
                    if (currentConfig) {
                      if (value === formData.provider) return
                      handleChange('provider', value)
                      return
                    }
                    setFormData((prev) =>
                      applyDefaultEndpointForCreate(prev, { provider: value, model_name: '' })
                    )
                  }}
                >
                  {providers.map(p => (
                    <Option key={p.value} value={p.value}>{p.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>模型名称 *</label>
                <Select
                  value={formData.model_name}
                  onChange={(value) => {
                    if (value === formData.model_name) return
                    if (currentConfig) {
                      handleChange('model_name', value)
                      return
                    }
                    setFormData((prev) => applyDefaultEndpointForCreate(prev, { model_name: value }))
                  }}
                  placeholder="请选择模型"
                >
                  {(availableModels[formData.provider] || []).map((model) => {
                    const value = typeof model === 'string' ? model : model.value
                    const label = typeof model === 'string' ? model : (model.label || model.value)
                    return (
                      <Option key={value} value={value}>{label}</Option>
                    )
                  })}
                </Select>
              </div>

              <div className="form-group">
                <label>API类型 *</label>
                <Select
                  value={formData.api_type}
                  onChange={(value) => handleChange('api_type', value)}
                >
                  {apiTypes.map(t => (
                    <Option key={t.value} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>API Key *</label>
                <Input.Password
                  value={formData.api_key}
                  onChange={(value) => handleChange('api_key', value)}
                  placeholder={currentConfig && (currentConfig.api_key_configured || currentConfig.api_key) ? '已配置，留空则不修改' : '请输入API Key'}
                />
              </div>

              <div className="form-group form-span-2">
                <label>API端点</label>
                <Input
                  value={formData.api_endpoint}
                  onChange={(value) => handleChange('api_endpoint', value)}
                  placeholder="网关填 https://direct-gateway.di-matrix.ai/v1；阿里填 compatible-mode 地址"
                />
              </div>

              <div className="form-group">
                <label>API 协议</label>
                <Select
                  value={formData.wire_protocol || ''}
                  onChange={(value) => handleChange('wire_protocol', value)}
                  placeholder="自动推断"
                  allowClear
                >
                  {wireProtocols.map((t) => (
                    <Option key={t.value || 'auto'} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>联网模式</label>
                <Select
                  value={formData.web_search_mode || ''}
                  onChange={(value) => handleChange('web_search_mode', value)}
                  placeholder="自动推断"
                  allowClear
                >
                  {webSearchModes.map((t) => (
                    <Option key={t.value || 'auto'} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>Reasoning Effort（Responses）</label>
                <Select
                  value={formData.reasoning_effort || ''}
                  onChange={(value) => handleChange('reasoning_effort', value)}
                  placeholder="默认"
                  allowClear
                >
                  {reasoningEfforts.map((t) => (
                    <Option key={t.value || 'default'} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>Temperature</label>
                <InputNumber
                  value={formData.temperature}
                  onChange={(value) => handleChange('temperature', value)}
                  min={0}
                  max={2}
                  step={0.1}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group">
                <label>Max Tokens</label>
                <InputNumber
                  value={formData.max_tokens}
                  onChange={(value) => handleChange('max_tokens', value)}
                  min={1}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group">
                <label>Top P</label>
                <InputNumber
                  value={formData.top_p}
                  onChange={(value) => handleChange('top_p', value)}
                  min={0}
                  max={1}
                  step={0.1}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group">
                <label>应用类型 *</label>
                <Select
                  value={formData.application_type}
                  onChange={(value) => handleChange('application_type', value)}
                >
                  {applicationTypes.map(t => (
                    <Option key={t.value} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              {formData.provider === 'alibaba' && (
                <div className="form-group form-span-2">
                  <label>
                    <Switch
                      checked={formData.enable_thinking === 1}
                      onChange={(checked) => handleChange('enable_thinking', checked ? 1 : 0)}
                      style={{ marginRight: 8 }}
                    />
                    深度思考（仅联网 AI 补齐）
                  </label>
                  <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-text-3)' }}>
                    被投企业、投前、IPO、融资事件等「AI 补齐」会读取本配置；竞品匹配跑批不走此开关。
                    请在「模型提示词」中确认「融资联网 AI 增强」绑定的模型行。
                  </div>
                </div>
              )}

              <div className="form-group">
                <label>使用类型 *</label>
                <Select
                  value={formData.usage_type}
                  onChange={(value) => {
                    if (value === formData.usage_type) return
                    if (currentConfig) {
                      handleChange('usage_type', value)
                      return
                    }
                    setFormData((prev) => applyDefaultEndpointForCreate(prev, { usage_type: value }))
                  }}
                >
                  {usageTypes.map(t => (
                    <Option key={t.value} value={t.value}>{t.label}</Option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label>
                  <Switch
                    checked={formData.is_active === 1}
                    onChange={(checked) => handleChange('is_active', checked ? 1 : 0)}
                    style={{ marginRight: 8 }}
                  />
                  启用配置
                </label>
              </div>

              {testResult ? (
                <div className={`test-result ${testResult.success ? 'success' : 'error'}`}>
                  {testResult.success ? '✓ ' : '✗ '}
                  {testResult.message}
                </div>
              ) : null}
              </div>
              <SheetActions
                onCancel={() => {
                  setShowModal(false)
                  setCurrentConfig(null)
                  setTestResult(null)
                }}
                submitLabel={currentConfig ? '更新' : '创建'}
                submitLoading={loading}
              />
            </form>
          </SheetModal>
        </TabPane>

        <TabPane key="prompt" title="模型提示词设置">
          <PromptConfig />
        </TabPane>
      </Tabs>
    </div>
  )
}

export default AIConfig

