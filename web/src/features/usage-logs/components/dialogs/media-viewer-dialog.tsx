/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'

import { logMediaDownloadUrl, type LogMediaEntry } from '../../lib/log-media'

const MIN_ZOOM = 0.5
const MAX_ZOOM = 4
const ZOOM_STEP = 0.25

function MediaViewerBody(props: { entry: LogMediaEntry }) {
  const { t } = useTranslation()
  const [zoom, setZoom] = useState(1)
  const [hasError, setHasError] = useState(false)
  const isImage = props.entry.type === 'image'
  const zoomPercent = Math.round(zoom * 100)

  const zoomIn = () => {
    setZoom((current) =>
      Math.min(MAX_ZOOM, Math.round((current + ZOOM_STEP) * 100) / 100)
    )
  }
  const zoomOut = () => {
    setZoom((current) =>
      Math.max(MIN_ZOOM, Math.round((current - ZOOM_STEP) * 100) / 100)
    )
  }

  let media: ReactNode = (
    <p className='text-muted-foreground py-8 text-sm'>
      {t('Preview unavailable')}
    </p>
  )
  if (!hasError) {
    if (props.entry.type === 'image') {
      media = (
        <img
          src={props.entry.url}
          alt={props.entry.key}
          style={{ zoom }}
          className='max-h-[68dvh] max-w-full rounded-md object-contain'
          onError={() => setHasError(true)}
        />
      )
    } else if (props.entry.type === 'video') {
      media = (
        <video
          src={props.entry.url}
          controls
          preload='metadata'
          className='max-h-[68dvh] w-full rounded-md bg-black'
          onError={() => setHasError(true)}
        />
      )
    } else if (props.entry.type === 'audio') {
      media = (
        <audio
          src={props.entry.url}
          controls
          preload='metadata'
          className='w-full'
          onError={() => setHasError(true)}
        />
      )
    }
  }
  if (hasError) {
    media = (
      <p className='text-muted-foreground py-8 text-sm'>
        {t('Media preview failed. Please try again.')}
      </p>
    )
  }

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-1'>
          {isImage ? (
            <>
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                disabled={zoom <= MIN_ZOOM}
                aria-label={t('Zoom out')}
                title={t('Zoom out')}
                onClick={zoomOut}
              >
                <ZoomOut className='size-3.5' aria-hidden='true' />
              </Button>
              <span
                aria-live='polite'
                className='min-w-12 text-center text-xs tabular-nums'
              >
                {zoomPercent}%
              </span>
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                disabled={zoom >= MAX_ZOOM}
                aria-label={t('Zoom in')}
                title={t('Zoom in')}
                onClick={zoomIn}
              >
                <ZoomIn className='size-3.5' aria-hidden='true' />
              </Button>
              <Button
                type='button'
                variant='outline'
                size='icon-sm'
                disabled={zoom === 1}
                aria-label={t('Reset zoom')}
                title={t('Reset zoom')}
                onClick={() => setZoom(1)}
              >
                <RotateCcw className='size-3.5' aria-hidden='true' />
              </Button>
            </>
          ) : null}
        </div>
        <Button
          variant='outline'
          size='sm'
          nativeButton={false}
          render={<a href={logMediaDownloadUrl(props.entry.url)} download />}
        >
          <Download className='size-3.5' aria-hidden='true' />
          {t('Download')}
        </Button>
      </div>
      <div className='bg-muted/40 relative flex max-h-[72dvh] min-h-48 items-center justify-center overflow-auto rounded-lg border p-2'>
        {media}
      </div>
    </div>
  )
}

export function MediaViewerDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  entry: LogMediaEntry | null
}) {
  const { t } = useTranslation()
  let title = t('Media Preview')
  if (props.entry?.type === 'image') {
    title = t('Image Preview')
  } else if (props.entry?.type === 'video') {
    title = t('Video Preview')
  } else if (props.entry?.type === 'audio') {
    title = t('Audio Preview')
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={title}
      contentClassName='sm:max-w-4xl'
      contentHeight='auto'
      bodyClassName='space-y-3'
    >
      {props.entry ? (
        <MediaViewerBody
          key={`${props.open}:${props.entry.url}`}
          entry={props.entry}
        />
      ) : null}
    </Dialog>
  )
}
