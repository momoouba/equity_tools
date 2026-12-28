import React, { useState, useEffect } from 'react'
import { Form, Input, Button, Message, Upload, Switch } from '@arco-design/web-react'
import axios from '../utils/axios'
import LogoCropModal from '../components/LogoCropModal'
import { applySystemBranding } from '../utils/systemBranding'
import './BasicSystemConfig.css'

const FormItem = Form.Item

function BasicSystemConfig() {
  const [form] = Form.useForm()
  const [loading, setLoading] = useState(false)
  const [systemName, setSystemName] = useState('')
  const [logoPreview, setLogoPreview] = useState('')
  const [backgroundPreview, setBackgroundPreview] = useState('')
  const [cropVisible, setCropVisible] = useState(false)
  const [cropFile, setCropFile] = useState(null)
  const [appSwitches, setAppSwitches] = useState([])
  const [switchSaving, setSwitchSaving] = useState(false)

  useEffect(() => {
    fetchConfig()
    fetchAppSwitches()
  }, [])

  const fetchConfig = async () => {
    try {
      const response = await axios.get('/api/system/basic-config', {
        params: { _t: Date.now() }
      })
      if (response.data.success) {
        const config = response.data.data || {}
        form.setFieldsValue({
          system_name: config.system_name || '',
          login_background: config.login_background || '',
          logo: config.logo || ''
        })
        setSystemName(config.system_name || '')
        setLogoPreview(config.logo ? `/api/uploads/${config.logo}` : '')
        setBackgroundPreview(config.login_background ? `/api/uploads/${config.login_background}` : '')
      }
    } catch (error) {
      console.error('获取系统配置失败:', error)
    }
  }

  const fetchAppSwitches = async () => {
    try {
      const response = await axios.get('/api/system/app-switches')
      if (response.data?.success) {
        setAppSwitches(Array.isArray(response.data.data) ? response.data.data : [])
      }
    } catch (error) {
      console.error('获取应用开关失败:', error)
    }
  }

  const handleSwitchChange = async (key, enabled) => {
    const next = appSwitches.map((item) => (item.key === key ? { ...item, enabled } : item))
    setAppSwitches(next)
    setSwitchSaving(true)
    try {
      const response = await axios.put('/api/system/app-switches', { apps: next })
      if (response.data?.success) {
        setAppSwitches(Array.isArray(response.data.data) ? response.data.data : next)
        Message.success(enabled ? '应用已开启' : '应用已关闭')
        window.dispatchEvent(new CustomEvent('systemAppSwitchesUpdated'))
      } else {
        throw new Error(response.data?.message || '保存失败')
      }
    } catch (error) {
      Message.error(error.response?.data?.message || error.message || '保存应用开关失败')
      fetchAppSwitches()
    } finally {
      setSwitchSaving(false)
    }
  }

  const uploadLogoFile = async (file) => {
    const formDataToSend = new FormData()
    formDataToSend.append('file', file)
    formDataToSend.append('type', 'logo')

    setLoading(true)
    try {
      const response = await axios.post('/api/system/upload', formDataToSend, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      })
      if (response.data.success) {
        const updatedData = {
          system_name: systemName,
          login_background: form.getFieldValue('login_background'),
          logo: response.data.filename
        }
        form.setFieldsValue({ logo: response.data.filename })
        setLogoPreview(`/api/uploads/${response.data.filename}`)
        await submitConfig(updatedData, 'Logo上传并保存成功', 'Logo保存失败')
      }
    } catch (error) {
      console.error('上传Logo失败:', error)
      Message.error('上传Logo失败：' + (error.response?.data?.message || '未知错误'))
    } finally {
      setLoading(false)
    }
  }

  const handleLogoSelect = (file) => {
    if (!file.type.startsWith('image/')) {
      Message.error('请上传图片文件')
      return false
    }

    if (file.size > 5 * 1024 * 1024) {
      Message.error('图片大小不能超过5MB')
      return false
    }

    setCropFile(file)
    setCropVisible(true)
    return false
  }

  const handleCropConfirm = async (croppedFile) => {
    setCropVisible(false)
    setCropFile(null)
    await uploadLogoFile(croppedFile)
  }

  const handleCropCancel = () => {
    setCropVisible(false)
    setCropFile(null)
  }

  const handleBackgroundUpload = async (file) => {
    if (!file.type.startsWith('image/')) {
      Message.error('请上传图片文件')
      return false
    }

    if (file.size > 10 * 1024 * 1024) {
      Message.error('图片大小不能超过10MB')
      return false
    }

    const formDataToSend = new FormData()
    formDataToSend.append('file', file)
    formDataToSend.append('type', 'background')

    try {
      setLoading(true)
      const response = await axios.post('/api/system/upload', formDataToSend, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      })
      if (response.data.success) {
        const updatedData = {
          system_name: systemName,
          login_background: response.data.filename,
          logo: form.getFieldValue('logo')
        }
        form.setFieldsValue({ login_background: response.data.filename })
        setBackgroundPreview(`/api/uploads/${response.data.filename}`)
        await submitConfig(updatedData, '登录页底图上传并保存成功', '登录页底图保存失败')
      }
    } catch (error) {
      console.error('上传底图失败:', error)
      Message.error('上传底图失败：' + (error.response?.data?.message || '未知错误'))
    } finally {
      setLoading(false)
    }
    return false
  }

  const handleDeleteLogo = async () => {
    try {
      setLoading(true)
      const updatedData = {
        system_name: systemName,
        login_background: form.getFieldValue('login_background'),
        logo: ''
      }
      form.setFieldsValue({ logo: '' })
      setLogoPreview('')
      await submitConfig(updatedData, 'Logo删除成功', 'Logo删除失败')
    } catch (error) {
      console.error('删除Logo失败:', error)
      Message.error('删除Logo失败：' + (error.response?.data?.message || '未知错误'))
    } finally {
      setLoading(false)
    }
  }

  const handleDeleteBackground = async () => {
    try {
      setLoading(true)
      const updatedData = {
        system_name: systemName,
        login_background: '',
        logo: form.getFieldValue('logo')
      }
      form.setFieldsValue({ login_background: '' })
      setBackgroundPreview('')
      await submitConfig(updatedData, '登录页底图删除成功', '登录页底图删除失败')
    } catch (error) {
      console.error('删除底图失败:', error)
      Message.error('删除底图失败：' + (error.response?.data?.message || '未知错误'))
    } finally {
      setLoading(false)
    }
  }

  const submitConfig = async (data, successText, errorText) => {
    try {
      const response = await axios.put('/api/system/basic-config', data)
      if (response.data.success) {
        const latestConfig = response.data.data || data
        form.setFieldsValue({
          system_name: latestConfig.system_name || '',
          login_background: latestConfig.login_background || '',
          logo: latestConfig.logo || ''
        })
        setSystemName(latestConfig.system_name || '')
        setLogoPreview(latestConfig.logo ? `/api/uploads/${latestConfig.logo}` : '')
        setBackgroundPreview(latestConfig.login_background ? `/api/uploads/${latestConfig.login_background}` : '')
        applySystemBranding(latestConfig)
        if (successText) {
          Message.success(successText)
        }
        window.dispatchEvent(new CustomEvent('systemConfigUpdated', { detail: latestConfig }))
        return true
      }
      throw new Error(response.data.message || '保存失败')
    } catch (error) {
      console.error('保存系统配置失败:', error)
      if (errorText) {
        Message.error(`${errorText}：${error.response?.data?.message || error.message}`)
      }
      return false
    }
  }

  const handleSubmit = async (values) => {
    setLoading(true)
    try {
      await submitConfig(values, '系统配置保存成功', '保存失败')
    } finally {
      setLoading(false)
    }
  }

  const handleSaveClick = async () => {
    try {
      const values = {
        system_name: systemName || '',
        logo: form.getFieldValue('logo') || '',
        login_background: form.getFieldValue('login_background') || ''
      }
      await handleSubmit(values)
    } catch (error) {
      // 表单校验失败时，Arco 会自动展示错误信息
    }
  }

  return (
    <div className="basic-system-config">
      <div className="basic-system-config-columns">
      <Form
        form={form}
        layout="vertical"
        autoComplete="off"
      >
        <div className="config-section">
          <h3>系统基本信息</h3>
          
          <FormItem
            label="系统名称"
            field="system_name"
          >
            <Input
              placeholder="请输入系统名称"
              value={systemName}
              onChange={setSystemName}
            />
            <div className="form-hint">此名称将显示在页面顶部栏与浏览器标签标题</div>
          </FormItem>

          <FormItem
            label="系统Logo"
            field="logo"
          >
            <div className="upload-preview-container">
              {logoPreview && (
                <div className="preview-image">
                  <img 
                    src={logoPreview} 
                    alt="Logo预览" 
                  />
                  <Button
                    type="text"
                    size="mini"
                    className="delete-image-btn"
                    onClick={handleDeleteLogo}
                    disabled={loading}
                  >
                    ×
                  </Button>
                </div>
              )}
              <Upload
                accept="image/png,image/jpeg,image/jpg,image/webp"
                beforeUpload={handleLogoSelect}
                showUploadList={false}
                disabled={loading}
              >
                <Button type="outline" loading={loading}>
                  上传Logo
                </Button>
              </Upload>
            </div>
            <div className="form-hint">
              支持 JPG、PNG；建议正方形。上传后可在线调整内容缩放与留白，同步用于顶部栏与浏览器标签小图标。未上传时使用默认图标。
            </div>
          </FormItem>

          <FormItem
            label="登录页底图"
            field="login_background"
          >
            <div className="upload-preview-container">
              {backgroundPreview && (
                <div className="preview-image background-preview">
                  <img 
                    src={backgroundPreview} 
                    alt="底图预览" 
                  />
                  <Button
                    type="text"
                    size="mini"
                    className="delete-image-btn"
                    onClick={handleDeleteBackground}
                    disabled={loading}
                  >
                    ×
                  </Button>
                </div>
              )}
              <Upload
                accept="image/*"
                beforeUpload={handleBackgroundUpload}
                showUploadList={false}
                disabled={loading}
              >
                <Button type="outline" loading={loading}>
                  上传底图
                </Button>
              </Upload>
            </div>
            <div className="form-hint">支持JPG、PNG格式，建议尺寸：1920x1080px，最大10MB</div>
          </FormItem>
        </div>

        <div className="form-actions">
          <Button
            type="primary"
            htmlType="button"
            loading={loading}
            onClick={handleSaveClick}
          >
            保存配置
          </Button>
        </div>
      </Form>

      <div className="config-section app-switch-section">
        <h3>系统功能</h3>
        <div className="form-hint" style={{ marginBottom: 16 }}>
          关闭后，该应用不再出现在菜单中，所有相关接口都会拒绝访问。管理员设置不受影响。
        </div>
        {appSwitches.map((item) => (
          <div key={item.key} className="app-switch-row">
            <div>
              <div className="app-switch-title">{item.app_name}</div>
              <div className="form-hint">{item.enabled ? '已开启，接口正常运行' : '已关闭，菜单隐藏且接口拒绝访问'}</div>
            </div>
            <Switch
              checked={!!item.enabled}
              disabled={switchSaving}
              onChange={(checked) => handleSwitchChange(item.key, checked)}
            />
          </div>
        ))}
      </div>
      </div>

      <LogoCropModal
        visible={cropVisible}
        file={cropFile}
        onCancel={handleCropCancel}
        onConfirm={handleCropConfirm}
      />
    </div>
  )
}

export default BasicSystemConfig
