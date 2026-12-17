import React, { useState, useEffect } from 'react'
import { Table, Button, Pagination, Modal, Message, Skeleton, Tag, Select } from '@arco-design/web-react'
import axios from '../utils/axios'
import SheetModal, { SheetActions, sheetPopupContainer } from '../components/SheetModal'
import { ListOpButton, ListOps } from '../components/listTableOps'
import '../styles/listTable.css'
import './UserManagement.css'

const Option = Select.Option

const emptyCreateForm = {
  account: '',
  phone: '',
  email: '',
  password: '',
  confirmPassword: '',
  company_name: ''
}

function UserManagement() {
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [total, setTotal] = useState(0)
  const pageSize = 10
  const [applications, setApplications] = useState([])
  const [membershipLevels, setMembershipLevels] = useState({})
  const [showEditModal, setShowEditModal] = useState(false)
  const [editingUser, setEditingUser] = useState(null)
  const [userMembershipConfig, setUserMembershipConfig] = useState({})
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createForm, setCreateForm] = useState(emptyCreateForm)

  useEffect(() => {
    fetchUsers()
    fetchApplications()
  }, [currentPage])

  useEffect(() => {
    if (showEditModal && editingUser) {
      const config = {}
      if (editingUser.app_permissions && Array.isArray(editingUser.app_permissions)) {
        editingUser.app_permissions.forEach(perm => {
          config[perm.app_id] = perm.membership_level_id
        })
      }
      setUserMembershipConfig(config)
    }
  }, [showEditModal, editingUser])

  const fetchUsers = async () => {
    setLoading(true)
    try {
      const response = await axios.get('/api/auth/users', {
        params: {
          page: currentPage,
          pageSize: pageSize
        }
      })
      if (response.data.success) {
        setUsers(response.data.data || [])
        setTotal(response.data.total || 0)
      }
    } catch (error) {
      console.error('获取用户列表失败:', error)
      Message.error('获取用户列表失败：' + (error.response?.data?.message || '未知错误'))
    } finally {
      setLoading(false)
    }
  }

  const fetchApplications = async () => {
    try {
      const response = await axios.get('/api/auth/applications')
      if (response.data.success) {
        setApplications(response.data.data || [])
        const levelsMap = {}
        for (const app of response.data.data) {
          try {
            const levelsResponse = await axios.get(`/api/auth/membership-levels/${app.id}`)
            if (levelsResponse.data.success) {
              const rawLevels = levelsResponse.data.data || []
              const dedupMap = new Map()
              rawLevels
                .sort((a, b) => (a.validity_days || 0) - (b.validity_days || 0))
                .forEach((level) => {
                  if (!dedupMap.has(level.level_name)) dedupMap.set(level.level_name, level)
                })
              levelsMap[app.id] = Array.from(dedupMap.values())
            }
          } catch (error) {
            console.error(`获取应用 ${app.app_name} 的会员等级失败:`, error)
            levelsMap[app.id] = []
          }
        }
        setMembershipLevels(levelsMap)
      }
    } catch (error) {
      console.error('获取应用列表失败:', error)
    }
  }

  const closeCreate = () => {
    setShowCreateModal(false)
    setCreateForm(emptyCreateForm)
  }

  const updateCreateField = (field, value) => {
    setCreateForm((prev) => ({ ...prev, [field]: value }))
  }

  const handleCreate = async () => {
    const account = createForm.account.trim()
    const phone = createForm.phone.trim()
    const email = createForm.email.trim()
    const password = createForm.password
    const companyName = createForm.company_name.trim()
    if (!account) {
      Message.error('请输入账号')
      return
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      Message.error('请输入正确的手机号')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      Message.error('请输入正确的邮箱地址')
      return
    }
    if (password.length < 6) {
      Message.error('密码至少需要6位')
      return
    }
    if (password !== createForm.confirmPassword) {
      Message.error('两次输入的密码不一致')
      return
    }

    setCreating(true)
    try {
      const response = await axios.post('/api/auth/register', {
        account,
        phone,
        email,
        password,
        company_name: companyName
      })
      if (response.data?.success) {
        Message.success(response.data.message || '用户已创建')
        closeCreate()
        if (currentPage === 1) {
          fetchUsers()
        } else {
          setCurrentPage(1)
        }
      }
    } catch (error) {
      const data = error.response?.data
      Message.error(data?.message || data?.errors?.[0]?.msg || '创建用户失败')
    } finally {
      setCreating(false)
    }
  }

  const handleEdit = (user) => {
    setEditingUser(user)
    setShowEditModal(true)
  }

  const handleMembershipChange = (appId, membershipLevelId) => {
    setUserMembershipConfig(prev => ({
      ...prev,
      [appId]: membershipLevelId || null
    }))
  }

  const handleSave = async () => {
    if (!editingUser) return

    try {
      const memberships = []
      for (const app of applications) {
        const membershipLevelId = userMembershipConfig[app.id]
        if (membershipLevelId) {
          memberships.push({
            app_id: app.id,
            membership_level_id: membershipLevelId
          })
        }
      }

      await axios.put(`/api/auth/users/${editingUser.id}/memberships`, {
        memberships: memberships
      })

      Message.success('保存成功')
      setShowEditModal(false)
      setEditingUser(null)
      setUserMembershipConfig({})
      fetchUsers()
    } catch (error) {
      console.error('保存失败:', error)
      Message.error('保存失败：' + (error.response?.data?.message || '未知错误'))
    }
  }

  const handleResetPassword = async (user) => {
    Modal.confirm({
      title: '确认重置密码',
      content: `确定要重置用户「${user.account}」的密码吗？系统会生成一组临时密码，只显示一次。`,
      onOk: async () => {
        try {
          const response = await axios.put(`/api/auth/users/${user.id}/reset-password`)
          const temporaryPassword = response.data?.temporaryPassword
          if (!temporaryPassword) {
            Message.error('重置成功，但没有拿到临时密码，请再重置一次')
            return
          }
          Modal.info({
            title: '临时密码',
            content: `用户「${user.account}」的临时密码是 ${temporaryPassword}。请立即复制并告知用户，关闭后无法再查看。`
          })
          fetchUsers()
        } catch (error) {
          console.error('重置密码失败:', error)
          Message.error('重置密码失败：' + (error.response?.data?.message || '未知错误'))
        }
      }
    })
  }

  const formatDate = (dateString) => {
    if (!dateString) return '-'
    try {
      const date = new Date(dateString)
      return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
    } catch (e) {
      return dateString
    }
  }

  const columns = [
    {
      title: '账号',
      dataIndex: 'account',
      width: 150
    },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 150,
      render: (text) => text || '-'
    },
    {
      title: '邮箱',
      dataIndex: 'email',
      width: 200,
      render: (text) => text || '-'
    },
    {
      title: '公司名称',
      dataIndex: 'company_name',
      width: 200,
      render: (text) => text || '-'
    },
    {
      title: '应用会员等级',
      width: 250,
      render: (_, record) => {
        if (record.app_permissions && record.app_permissions.length > 0) {
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {record.app_permissions.map((perm, index) => {
                const app = applications.find(a => a.id === perm.app_id)
                const levels = membershipLevels[perm.app_id] || []
                const level = levels.find(l => l.id === perm.membership_level_id)
                return (
                  <span key={index} style={{ fontSize: '12px' }}>
                    {app?.app_name || perm.app_id}: {level?.level_name || perm.membership_level_id || '-'}
                  </span>
                )
              })}
            </div>
          )
        }
        return '-'
      }
    },
    {
      title: '状态',
      dataIndex: 'account_status',
      width: 100,
      render: (status) => (
        <Tag color={status === 'active' ? 'green' : 'red'}>
          {status === 'active' ? '启用' : '禁用'}
        </Tag>
      )
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      width: 180,
      render: (text) => formatDate(text)
    },
    {
      title: '操作',
      width: 168,
      fixed: 'right',
      className: 'list-ops-col',
      align: 'left',
      render: (_, record) => (
        <ListOps>
          <ListOpButton name="编辑" onClick={() => handleEdit(record)} />
          <ListOpButton name="重置密码" onClick={() => handleResetPassword(record)} />
        </ListOps>
      )
    }
  ]

  return (
    <div className="user-management list-table-page" style={{ '--list-ops-col-width': '168px' }}>
      <div className="management-header">
        <h2>用户管理</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button type="primary" onClick={() => setShowCreateModal(true)}>
            新建用户
          </Button>
          <Button onClick={fetchUsers} loading={loading}>
            刷新
          </Button>
        </div>
      </div>

      <div className="table-container">
        {loading && users.length === 0 ? (
          <Skeleton
            loading={true}
            animation={true}
            text={{ rows: 8, width: ['100%'] }}
          />
        ) : (
          <Table
            className="list-table"
            columns={columns}
            data={users}
            loading={loading}
            pagination={false}
            rowKey="id"
            border={{
              wrapper: true,
              cell: true
            }}
            stripe
            scroll={{ x: 'max-content' }}
          />
        )}
      </div>

      {total > 0 && (
        <div className="pagination-wrapper">
          <Pagination
            current={currentPage}
            total={total}
            pageSize={pageSize}
            onChange={(page) => setCurrentPage(page)}
            showTotal
            showJumper
          />
        </div>
      )}

      <SheetModal visible={showCreateModal} title="新建用户" onClose={closeCreate}>
        <div className="enterprise-form enterprise-form--sheet">
          <div className="modal-body enterprise-form-grid">
            <div className="form-group">
              <label>账号</label>
              <input
                type="text"
                value={createForm.account}
                autoComplete="off"
                placeholder="请输入账号"
                onChange={(e) => updateCreateField('account', e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>手机号</label>
              <input
                type="text"
                value={createForm.phone}
                autoComplete="off"
                placeholder="请输入手机号"
                onChange={(e) => updateCreateField('phone', e.target.value)}
              />
            </div>
            <div className="form-group form-span-2">
              <label>邮箱</label>
              <input
                type="text"
                value={createForm.email}
                autoComplete="off"
                placeholder="请输入邮箱地址"
                onChange={(e) => updateCreateField('email', e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>密码</label>
              <input
                type="password"
                value={createForm.password}
                autoComplete="new-password"
                placeholder="至少6位"
                onChange={(e) => updateCreateField('password', e.target.value)}
              />
            </div>
            <div className="form-group">
              <label>确认密码</label>
              <input
                type="password"
                value={createForm.confirmPassword}
                autoComplete="new-password"
                placeholder="请再次输入密码"
                onChange={(e) => updateCreateField('confirmPassword', e.target.value)}
              />
            </div>
            <div className="form-group form-span-2">
              <label>公司名称</label>
              <input
                type="text"
                value={createForm.company_name}
                autoComplete="off"
                placeholder="可选"
                onChange={(e) => updateCreateField('company_name', e.target.value)}
              />
            </div>
          </div>
          <SheetActions
            onCancel={closeCreate}
            submitLabel="创建"
            submitType="button"
            submitLoading={creating}
            onSubmitClick={handleCreate}
          />
        </div>
      </SheetModal>

      <SheetModal
        visible={showEditModal}
        title={`编辑用户会员等级配置 - ${editingUser?.account || ''}`}
        onClose={() => {
          setShowEditModal(false)
          setEditingUser(null)
          setUserMembershipConfig({})
        }}
      >
        {editingUser ? (
          <div className="enterprise-form enterprise-form--sheet">
            <div className="modal-body enterprise-form-grid">
              <div className="form-group form-span-2">
                <label>账号</label>
                <input type="text" readOnly className="readonly-input" value={editingUser.account || ''} />
              </div>
              <div className="form-group form-span-2">
                <label>邮箱</label>
                <input type="text" readOnly className="readonly-input" value={editingUser.email || '-'} />
              </div>
              {applications.map((app) => {
                const levels = membershipLevels[app.id] || []
                const currentLevelId = userMembershipConfig[app.id] || null
                const displayAppName =
                  app.app_name === '业绩看板应用'
                    ? '业绩看板'
                    : app.app_name === '上市进展'
                      ? '上市进展'
                      : app.app_name
                return (
                  <div key={app.id} className="form-group">
                    <label>{displayAppName}</label>
                    <Select
                      value={currentLevelId || ''}
                      onChange={(value) => handleMembershipChange(app.id, value || null)}
                      placeholder="无"
                      allowClear
                      getPopupContainer={sheetPopupContainer}
                    >
                      {levels.map((level) => (
                        <Option key={level.id} value={level.id}>
                          {level.level_name} (有效期: {level.validity_days}天)
                        </Option>
                      ))}
                    </Select>
                  </div>
                )
              })}
            </div>
            <SheetActions
              onCancel={() => {
                setShowEditModal(false)
                setEditingUser(null)
                setUserMembershipConfig({})
              }}
              submitLabel="保存"
              submitType="button"
              onSubmitClick={handleSave}
            />
          </div>
        ) : null}
      </SheetModal>
    </div>
  )
}

export default UserManagement

