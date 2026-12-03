import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Slider, Button, Radio, Space, Message } from '@arco-design/web-react'
import './LogoCropModal.css'

const PREVIEW_SIZE = 320
const EXPORT_SIZE = 170
const FAVICON_PREVIEW = 32

/**
 * 系统 Logo 在线调整：正方形画布 + 缩放（控制填充空白）+ 拖拽定位
 */
function LogoCropModal({ visible, file, onCancel, onConfirm }) {
  const canvasRef = useRef(null)
  const faviconRef = useRef(null)
  const imageRef = useRef(null)
  const dragRef = useRef({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 })

  const [naturalSize, setNaturalSize] = useState({ w: 0, h: 0 })
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [bgMode, setBgMode] = useState('transparent')
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (!visible || !file) {
      return undefined
    }

    const url = URL.createObjectURL(file)
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setBgMode('transparent')
    setNaturalSize({ w: 0, h: 0 })

    const img = new Image()
    img.onload = () => {
      imageRef.current = img
      setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight })
    }
    img.onerror = () => {
      Message.error('无法读取图片，请换一张再试')
    }
    img.src = url

    return () => {
      URL.revokeObjectURL(url)
      imageRef.current = null
    }
  }, [visible, file])

  const getFitSize = useCallback(() => {
    const { w, h } = naturalSize
    if (!w || !h) return { fitW: 0, fitH: 0 }
    const ratio = Math.min(PREVIEW_SIZE / w, PREVIEW_SIZE / h)
    return { fitW: w * ratio, fitH: h * ratio }
  }, [naturalSize])

  const paintSquare = useCallback((ctx, size, bg, img, fitW, fitH, scaleValue, offsetValue) => {
    if (bg === 'black') {
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, size, size)
    } else if (bg === 'white') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, size, size)
    } else {
      ctx.clearRect(0, 0, size, size)
    }

    if (!img || !fitW) return

    const ratio = size / PREVIEW_SIZE
    const drawW = fitW * scaleValue * ratio
    const drawH = fitH * scaleValue * ratio
    const dx = (size - drawW) / 2 + offsetValue.x * ratio
    const dy = (size - drawH) / 2 + offsetValue.y * ratio
    ctx.drawImage(img, dx, dy, drawW, drawH)
  }, [])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const favicon = faviconRef.current
    const img = imageRef.current
    if (!canvas || !naturalSize.w) return

    const ctx = canvas.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    canvas.width = PREVIEW_SIZE * dpr
    canvas.height = PREVIEW_SIZE * dpr
    canvas.style.width = `${PREVIEW_SIZE}px`
    canvas.style.height = `${PREVIEW_SIZE}px`
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const cell = 10
    for (let y = 0; y < PREVIEW_SIZE; y += cell) {
      for (let x = 0; x < PREVIEW_SIZE; x += cell) {
        ctx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? '#f2f3f5' : '#ffffff'
        ctx.fillRect(x, y, cell, cell)
      }
    }

    const { fitW, fitH } = getFitSize()
    paintSquare(ctx, PREVIEW_SIZE, bgMode, img, fitW, fitH, scale, offset)

    ctx.strokeStyle = '#165dff'
    ctx.lineWidth = 1
    ctx.strokeRect(0.5, 0.5, PREVIEW_SIZE - 1, PREVIEW_SIZE - 1)

    if (favicon) {
      const fctx = favicon.getContext('2d')
      favicon.width = FAVICON_PREVIEW
      favicon.height = FAVICON_PREVIEW
      if (bgMode === 'transparent') {
        const cell2 = 4
        for (let y = 0; y < FAVICON_PREVIEW; y += cell2) {
          for (let x = 0; x < FAVICON_PREVIEW; x += cell2) {
            fctx.fillStyle = ((x / cell2 + y / cell2) % 2 === 0) ? '#f2f3f5' : '#ffffff'
            fctx.fillRect(x, y, cell2, cell2)
          }
        }
      }
      paintSquare(fctx, FAVICON_PREVIEW, bgMode, img, fitW, fitH, scale, offset)
    }
  }, [naturalSize, scale, offset, bgMode, getFitSize, paintSquare])

  useEffect(() => {
    draw()
  }, [draw])

  const onPointerDown = (e) => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.setPointerCapture?.(e.pointerId)
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y
    }
  }

  const onPointerMove = (e) => {
    if (!dragRef.current.active) return
    setOffset({
      x: dragRef.current.originX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.originY + (e.clientY - dragRef.current.startY)
    })
  }

  const onPointerUp = (e) => {
    dragRef.current.active = false
    canvasRef.current?.releasePointerCapture?.(e.pointerId)
  }

  const exportBlob = () =>
    new Promise((resolve, reject) => {
      const img = imageRef.current
      if (!img || !naturalSize.w) {
        reject(new Error('图片未就绪'))
        return
      }

      const out = document.createElement('canvas')
      out.width = EXPORT_SIZE
      out.height = EXPORT_SIZE
      const ctx = out.getContext('2d')
      const { fitW, fitH } = getFitSize()
      paintSquare(ctx, EXPORT_SIZE, bgMode, img, fitW, fitH, scale, offset)

      out.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('导出失败'))
            return
          }
          resolve(blob)
        },
        'image/png',
        0.92
      )
    })

  const handleConfirm = async () => {
    try {
      setConfirming(true)
      const blob = await exportBlob()
      const base = (file?.name || 'logo').replace(/\.[^.]+$/, '')
      const cropped = new File([blob], `${base}-logo.png`, { type: 'image/png' })
      onConfirm?.(cropped)
    } catch (err) {
      Message.error(err.message || '导出失败')
    } finally {
      setConfirming(false)
    }
  }

  const fillPercent = Math.round(scale * 100)

  return (
    <Modal
      title="调整系统 Logo"
      visible={visible}
      onCancel={onCancel}
      autoFocus={false}
      focusLock
      style={{ width: 520 }}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" loading={confirming} onClick={handleConfirm}>
            确认并上传
          </Button>
        </Space>
      }
    >
      <div className="logo-crop-modal">
        <div className="logo-crop-preview-wrap">
          <canvas
            ref={canvasRef}
            className="logo-crop-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
          />
          <div className="logo-crop-favicon-hint">
            <span>标签页预览</span>
            <canvas ref={faviconRef} className="logo-crop-favicon-preview" width={32} height={32} />
          </div>
        </div>

        <div className="logo-crop-controls">
          <div className="logo-crop-control-row">
            <div className="logo-crop-label">内容缩放（填充空白）</div>
            <Slider
              min={0.4}
              max={2.5}
              step={0.05}
              value={scale}
              onChange={setScale}
              style={{ flex: 1 }}
            />
            <span className="logo-crop-value">{fillPercent}%</span>
          </div>
          <div className="form-hint">
            调大：图形占满正方形、留白减少；调小：四周填充空白增多。可拖拽画布移动位置。
          </div>

          <div className="logo-crop-control-row">
            <div className="logo-crop-label">留白底色</div>
            <Radio.Group
              type="button"
              size="small"
              value={bgMode}
              onChange={setBgMode}
            >
              <Radio value="transparent">透明</Radio>
              <Radio value="black">黑色</Radio>
              <Radio value="white">白色</Radio>
            </Radio.Group>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default LogoCropModal
