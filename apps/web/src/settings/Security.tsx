// 设置 · 安全与集成（docs/m5-contract.md §5，只有管理员看得到）：
//   - 作品能加载的外部来源（内容 CSP 白名单）：用服务器的默认，或者自定义一张表；每项先在本机检查格式；
//   - 模型（sample 能力）：启用、接口地址、模型名、API key（只能写：显示“已设置”和“清除”）；
//   - 谁能安装和卸载类型。
// 三块各自保存。
import { useEffect, useId, useState } from 'react'
import { getSettings, patchSettings, type WsSettings } from '../access/api'
import { cspProblem, normalizeCspSource, type CspProblem } from '../access/model'
import type { PageStore } from '../store'
import { t, type AppStrings } from '../strings'
import { errText, Flash, useFlash } from './flash'

const CSP_ERR: Record<CspProblem, keyof AppStrings> = {
  empty: 'secCspErrEmpty',
  keyword: 'secCspErrKeyword',
  scheme: 'secCspErrScheme',
  format: 'secCspErrFormat',
  dup: 'secCspErrDup',
}

export default function SecuritySettings({ store }: { store: PageStore }) {
  const [s, setS] = useState<WsSettings | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    getSettings(store.ws).then(setS, (e) => {
      setS(null)
      setError(t('secLoadFailed', { msg: errText(e) }))
    })
  }, [store.ws])
  if (s === undefined)
    return (
      <div className="set-sections" aria-busy="true">
        <div className="sk" style={{ height: 160, borderRadius: 12 }} />
        <div className="sk" style={{ height: 200, borderRadius: 12 }} />
      </div>
    )
  if (!s)
    return (
      <div className="set-sections">
        <div className="form-error" role="alert">
          {error}
        </div>
      </div>
    )
  return (
    <div className="set-sections sec">
      <CspCard ws={store.ws} s={s} onSaved={setS} />
      <ModelCard ws={store.ws} s={s} onSaved={setS} />
      <TypesCard ws={store.ws} s={s} onSaved={setS} />
    </div>
  )
}

type CardProps = { ws: string; s: WsSettings; onSaved: (s: WsSettings) => void }

function CspCard({ ws, s, onSaved }: CardProps) {
  // null = 用服务器的默认
  const [draft, setDraft] = useState<string[] | null>(s.content_csp_sources)
  const [input, setInput] = useState('')
  const [problem, setProblem] = useState<CspProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, flash] = useFlash()
  const errId = useId()
  const dirty = JSON.stringify(draft) !== JSON.stringify(s.content_csp_sources)

  const add = () => {
    const p = cspProblem(input, draft ?? [])
    setProblem(p)
    if (p) return
    setDraft([...(draft ?? []), normalizeCspSource(input)])
    setInput('')
  }
  const save = async () => {
    setBusy(true)
    try {
      const r = await patchSettings(ws, { content_csp_sources: draft })
      onSaved(r)
      setDraft(r.content_csp_sources)
      flash(true, t('saved'))
    } catch (e) {
      flash(false, errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="set-card sec-csp" aria-labelledby="sec-csp-title">
      <h2 className="set-h2" id="sec-csp-title">
        {t('secCspTitle')}
      </h2>
      <p className="muted set-p">{t('secCspHint')}</p>
      <div className="seg sec-seg" role="radiogroup" aria-label={t('secCspTitle')}>
        <button role="radio" aria-checked={draft === null} aria-selected={draft === null} onClick={() => setDraft(null)}>
          {t('secCspUseDefault')}
        </button>
        <button
          role="radio"
          aria-checked={draft !== null}
          aria-selected={draft !== null}
          // 从默认换成自定义：先把服务器的默认抄过来，在它上面改
          onClick={() => draft === null && setDraft(s.content_csp_sources ?? [...s.content_csp_default])}
        >
          {t('secCspCustom')}
        </button>
      </div>
      {draft === null ? (
        <div className="sec-default">
          {s.content_csp_default.length ? (
            <ul className="sec-sources is-readonly" aria-label={t('secCspDefaultLabel')}>
              {s.content_csp_default.map((x) => (
                <li key={x} className="sec-source">
                  <code>{x}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted set-p">{t('secCspDefaultEmpty')}</p>
          )}
        </div>
      ) : (
        <>
          {draft.length ? (
            <ul className="sec-sources" aria-label={t('secCspCustom')}>
              {draft.map((x) => (
                <li key={x} className="sec-source">
                  <code>{x}</code>
                  <button className="icon-btn" aria-label={t('secCspRemove', { src: x })} title={t('secCspRemove', { src: x })} onClick={() => setDraft(draft.filter((y) => y !== x))}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted set-p">{t('secCspListEmpty')}</p>
          )}
          <div className="sec-add">
            <input
              className={'set-input sec-mono' + (problem ? ' is-invalid' : '')}
              value={input}
              placeholder={t('secCspPlaceholder')}
              aria-label={t('secCspAdd')}
              aria-invalid={!!problem}
              aria-describedby={errId}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => {
                setInput(e.target.value)
                if (problem) setProblem(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  add()
                }
              }}
            />
            <button className="btn" onClick={add}>
              {t('secCspAdd')}
            </button>
          </div>
          <p id={errId} className={'sec-rule' + (problem ? ' is-bad' : '')} role={problem ? 'alert' : undefined}>
            {problem ? t(CSP_ERR[problem]) : t('secCspRule')}
          </p>
          {s.content_csp_default.length > 0 && (
            <p className="muted sec-ref">
              {t('secCspDefaultLabel')}{t('colon')}<code>{s.content_csp_default.join('  ')}</code>
            </p>
          )}
        </>
      )}
      <div className="set-foot">
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {t('secSave')}
        </button>
        {dirty && !msg && <span className="muted sec-dirty">{t('secUnsaved')}</span>}
        <Flash msg={msg} />
      </div>
    </section>
  )
}

function ModelCard({ ws, s, onSaved }: CardProps) {
  const [form, setForm] = useState({ enabled: s.sample.enabled, base_url: s.sample.base_url, model: s.sample.model })
  // 新的 key：只写，存完就清掉，界面上从来不显示
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, flash] = useFlash()
  const dirty = form.enabled !== s.sample.enabled || form.base_url.trim() !== s.sample.base_url || form.model.trim() !== s.sample.model || key !== ''

  const send = async (b: Parameters<typeof patchSettings>[1]) => {
    setBusy(true)
    try {
      const r = await patchSettings(ws, b)
      onSaved(r)
      setForm({ enabled: r.sample.enabled, base_url: r.sample.base_url, model: r.sample.model })
      setKey('')
      flash(true, t('saved'))
    } catch (e) {
      flash(false, errText(e))
    } finally {
      setBusy(false)
    }
  }
  const save = () => send({ sample: { enabled: form.enabled, base_url: form.base_url.trim(), model: form.model.trim(), ...(key ? { api_key: key } : {}) } })
  const clear = () => window.confirm(t('secApiKeyClearConfirm')) && send({ sample: { api_key: '' } })

  return (
    <section className="set-card sec-model" aria-labelledby="sec-model-title">
      <h2 className="set-h2" id="sec-model-title">
        {t('secModelTitle')}
        <code className="sec-cap">sample</code>
      </h2>
      <p className="muted set-p">{t('secModelHint')}</p>
      <label className="set-row">
        <span className="set-label">{t('secModelEnabled')}</span>
        <input type="checkbox" className="set-switch" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
      </label>
      <label className="set-row">
        <span className="set-label">{t('secBaseUrl')}</span>
        <input className="set-input sec-mono" value={form.base_url} placeholder={t('secServerValue')} spellCheck={false} onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
      </label>
      <label className="set-row">
        <span className="set-label">{t('secModel')}</span>
        <input className="set-input sec-mono" value={form.model} placeholder={t('secServerValue')} spellCheck={false} onChange={(e) => setForm({ ...form, model: e.target.value })} />
      </label>
      <div className="set-row sec-key-row">
        <span className="set-label">{t('secApiKey')}</span>
        <div className="sec-key">
          <span className={'sec-key-state' + (s.sample.api_key_set ? ' is-set' : '')} data-testid="api-key-state">
            {s.sample.api_key_set ? t('secApiKeySet') : t('secApiKeyNotSet')}
          </span>
          {s.sample.api_key_set && (
            <button className="btn btn-sm" disabled={busy} onClick={clear}>
              {t('secApiKeyClear')}
            </button>
          )}
          <input
            className="set-input sec-mono"
            type="password"
            value={key}
            placeholder={t('secApiKeyPlaceholder')}
            aria-label={t('secApiKey')}
            autoComplete="new-password"
            spellCheck={false}
            onChange={(e) => setKey(e.target.value)}
          />
        </div>
      </div>
      <p className="muted set-p sec-note">
        {t('secApiKeyNote')}
        {s.sample.rate && <span className="sec-rate"> · {t('secRate', { rate: s.sample.rate })}</span>}
      </p>
      <div className="set-foot">
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {t('secSave')}
        </button>
        {dirty && !msg && <span className="muted sec-dirty">{t('secUnsaved')}</span>}
        <Flash msg={msg} />
      </div>
    </section>
  )
}

function TypesCard({ ws, s, onSaved }: CardProps) {
  const [v, setV] = useState(s.types_install)
  const [msg, flash] = useFlash()
  const pick = async (x: WsSettings['types_install']) => {
    if (x === v) return
    const prev = v
    setV(x)
    try {
      onSaved(await patchSettings(ws, { types_install: x }))
      flash(true, t('saved'))
    } catch (e) {
      setV(prev)
      flash(false, errText(e))
    }
  }
  return (
    <section className="set-card sec-types" aria-labelledby="sec-types-title">
      <h2 className="set-h2" id="sec-types-title">
        {t('secTypesTitle')}
      </h2>
      <div className="set-foot sec-types-row">
        <div className="seg" role="radiogroup" aria-label={t('secTypesTitle')}>
          {(
            [
              ['admins', t('secTypesAdmins')],
              ['editors', t('secTypesEditors')],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="radio" aria-checked={v === k} aria-selected={v === k} onClick={() => pick(k)}>
              {label}
            </button>
          ))}
        </div>
        <Flash msg={msg} />
      </div>
    </section>
  )
}
