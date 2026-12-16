import { useState } from 'react'
import { Upload } from 'lucide-react'
import { conflict, newId, photoError, problem } from './repository'
import { ErrorNote } from './ui'

export function PhotoUpload({ hasPhoto, disabled, upload, reload }: {
  hasPhoto: boolean; disabled?: boolean; upload: (file: File, key: string) => Promise<void>; reload: () => void
}) {
  const [selected, setSelected] = useState<{ file: File; key: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (!selected || disabled || busy) return
    setBusy(true)
    setError('')
    try { await upload(selected.file, selected.key); setSelected(undefined) }
    catch (failure) { setError(problem(failure)) }
    finally { setBusy(false) }
  }

  return <div className="upload-controls">
    <label className="button secondary upload-pick"><Upload size={17} />{hasPhoto ? 'Выбрать новое фото' : 'Выбрать фото'}
      <input type="file" aria-label="Выбрать фотографию" accept="image/jpeg,image/png,image/webp" disabled={disabled || busy} onChange={event => {
        const file = event.target.files?.[0]
        if (!file) return
        const issue = photoError(file)
        setError(issue ?? '')
        setSelected(issue ? undefined : { file, key: newId() })
        event.target.value = ''
      }} />
    </label>
    {selected && <><span className="small muted">{selected.file.name}</span>
      <button className="button primary" disabled={disabled || busy} onClick={() => void submit()}>{busy ? 'Загружаем…' : 'Загрузить фото'}</button>
    </>}
    {error && <ErrorNote>{error}</ErrorNote>}
    {error === conflict && <button className="button secondary" onClick={() => { setError(''); reload() }}>Обновить карточку</button>}
  </div>
}
