import { useEffect, useRef, useState } from 'react'
import { Download, Flower2, Image } from 'lucide-react'
import type { Repository } from './repository'

const photoExtensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export function OrderPhoto({ objectKey, repository, compact = false, downloadNumber, alt = 'Фотография букета из заказа' }: {
  objectKey: string | null; repository: Repository; compact?: boolean; downloadNumber?: number; alt?: string
}) {
  const element = useRef<HTMLDivElement>(null)
  const [canLoad, setCanLoad] = useState(!compact)
  const [photo, setPhoto] = useState<{ key: string; url: string; extension?: string }>()
  const [failed, setFailed] = useState('')

  useEffect(() => {
    if (!compact || canLoad || !objectKey || !element.current) return
    if (typeof IntersectionObserver !== 'function') { setCanLoad(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); setCanLoad(true) }
    }, { rootMargin: '96px' })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [compact, canLoad, objectKey])

  useEffect(() => {
    if (!canLoad || !objectKey) return
    let active = true
    let objectUrl: string | undefined
    repository.photo(objectKey).then(blob => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setPhoto({ key: objectKey, url: objectUrl, extension: photoExtensions[blob.type] })
    }).catch(() => { if (active) setFailed(objectKey) })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [objectKey, repository, canLoad])

  const src = objectKey && photo?.key === objectKey ? photo.url : undefined
  if (compact) return <div ref={element} className="order-thumbnail">{src ? <img src={src} alt="Фото букета" /> : <Flower2 size={20} aria-hidden="true" />}</div>
  if (src) return <><img className="bouquet-photo" src={src} alt={alt} />
    {downloadNumber !== undefined && <div className="upload-controls">
      <a className="button secondary" href={src} download={`bouquet-${downloadNumber}${photo?.extension ? `.${photo.extension}` : ''}`}><Download size={17} />Скачать фото</a>
    </div>}
  </>
  return <div className="photo-placeholder"><Image size={24} />{failed === objectKey ? 'Фотография недоступна' : 'Загружаем фотографию…'}</div>
}
