// 类型作品的页面上用的（docs/m3-contract.md §2、§7）：顶栏的类型名、“更多 → 类型说明”（SKILL.md 用 WASM 版 oad-markdown 的
// toHtml 渲染：原始 HTML 一律转义，和服务器 ?format=html 一样）、类型不可用时代替 iframe 的提示。
import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n'
import { Popover } from '../artifact/Popover'
import { t } from '../strings'
import { localized, typeDetail, type ArtifactTypeRef, type TypeDetail } from './api'
import { TypeIcon } from './TypeIcon'
import './types.css'
import './types-page.css'

type MdModule = { default?: unknown; toHtml?: (md: string) => string; available?: boolean }
let md: Promise<MdModule | null> | null = null

/** Markdown → HTML；WASM 不可用（占位模块）时 null，调用方显示原文 */
export async function markdownToHtml(text: string): Promise<string | null> {
  md ??= import('@open-agent-artifacts/markdown').then(
    async (m: MdModule) => {
      if (m.available === false || typeof m.toHtml !== 'function') return null
      // wasm-bindgen 打的包要先 init（已经 init 过的再调一次直接返回）
      if (typeof m.default === 'function') await (m.default as () => Promise<unknown>)()
      return m
    },
    () => null,
  )
  const m = await md
  try {
    return m?.toHtml ? m.toHtml(text) : null
  } catch {
    return null
  }
}

/** 顶栏的类型名：图标 + 名字，点开类型说明 */
export function TypeBadge({ type, name, on, onClick }: { type: ArtifactTypeRef; name: string; on: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void }) {
  return (
    <button className={'type-badge' + (on ? ' is-on' : '')} onClick={onClick} aria-expanded={on} data-tool="type" data-type={type.id} title={t('typeBadgeTitle', { name })}>
      <TypeIcon icon={type.icon} name={name} />
      <span className="type-badge-name">{name}</span>
    </button>
  )
}

/** 名字：ArtifactView.type 里有就用，没有（老服务器只给 type_id）就等详情 */
export function useTypeName(ws: string, type: ArtifactTypeRef | null): string {
  const own = localized(type?.name)
  const [name, setName] = useState(own)
  useEffect(() => {
    setName(own)
    if (own || !type) return
    let alive = true
    typeDetail(ws, type.id, type.version).then(
      (d) => alive && setName(localized(d.manifest.name) || type.id),
      () => alive && setName(type.id),
    )
    return () => {
      alive = false
    }
  }, [ws, type?.id, type?.version, own]) // eslint-disable-line react-hooks/exhaustive-deps
  return name || type?.id || ''
}

/** 更多 → 类型说明：名字、版本、一句话，下面是渲染好的 SKILL.md */
export function TypeInfoPop({ anchor, ws, type, onClose }: { anchor: DOMRect; ws: string; type: ArtifactTypeRef; onClose: () => void }) {
  useLocale()
  const [detail, setDetail] = useState<TypeDetail | null>(null)
  const [html, setHtml] = useState<string | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const doc = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    typeDetail(ws, type.id, type.version).then(
      async (d) => {
        if (!alive) return
        setDetail(d)
        const h = d.skill.trim() ? await markdownToHtml(d.skill) : ''
        if (alive) setHtml(h)
      },
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [ws, type.id, type.version])
  // 说明里的链接在新标签页打开（别把作品页换掉）
  useEffect(() => {
    doc.current?.querySelectorAll('a[href]').forEach((a) => {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    })
  }, [html])

  const name = localized(detail?.manifest.name) || localized(type.name) || type.id
  const desc = localized(detail?.manifest.description)
  const version = detail?.version || type.version || ''
  return (
    <Popover anchor={anchor} onClose={onClose} label={t('typeInfo')} className="type-info" align="right">
      <div className="art-pop-head type-info-head">
        <TypeIcon icon={detail?.manifest.icon ?? type.icon} name={name} className="type-info-icon" />
        <div className="type-info-title">
          <b>{name}</b>
          <span className="muted">
            <code>{type.id}</code>
            {version && ' · ' + t('typeVersion', { v: version })}
          </span>
        </div>
      </div>
      {desc && <p className="type-info-desc">{desc}</p>}
      <div className="type-info-body">
        {error ? (
          <div className="art-pop-empty muted" role="alert">
            {t('typeInfoFailed', { msg: error })}
          </div>
        ) : html === undefined ? (
          <div className="sk" style={{ margin: '8px 0' }} />
        ) : html === '' ? (
          <div className="art-pop-empty muted">{t('typeInfoEmpty')}</div>
        ) : html === null ? (
          <pre className="type-doc-raw">{detail?.skill}</pre>
        ) : (
          <div ref={doc} className="type-doc" data-testid="type-doc" dangerouslySetInnerHTML={{ __html: html }} />
        )}
      </div>
    </Popover>
  )
}

/** 类型被卸载了、缺了大版本：代替 iframe。文件还在，能下载 */
export function TypeUnavailable({ type, name, onDownload }: { type: ArtifactTypeRef; name: string; onDownload: () => void }) {
  return (
    <div className="type-unavailable" role="alert" data-type={type.id}>
      <TypeIcon icon={type.icon} name={name} className="type-unavailable-icon" />
      <h2>{t('typeUnavailableTitle')}</h2>
      <p className="muted">{t('typeUnavailableText', { name: name || type.id })}</p>
      <button className="btn btn-sm" onClick={onDownload}>
        {t('artDownloadZip')}
      </button>
    </div>
  )
}
